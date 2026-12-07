import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, Editor } from '@tiptap/react';
import Text from '@tiptap/extension-text';
import HardBreak from '@tiptap/extension-hard-break';
import History from '@tiptap/extension-history';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import Underline from '@tiptap/extension-underline';
import { useSearchParams } from 'react-router-dom';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { DndContext, DragEndEvent, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQuery } from '@tanstack/react-query';
import { Undo2, Redo2, Search, PanelLeft, GripVertical, Columns2, X, ChevronDown, Bold as BoldIcon, Italic as ItalicIcon, Underline as UnderlineIcon } from 'lucide-react';
import {
  Block, blocksFromDoc, characterName, cueLabels, docFromBlocks, ELEMENTS, ELEMENT_LABELS, ElementType, extractScenes,
  formatEighths, moveScene, PageSize, paginate, parseSceneHeading, SCENE_PREFIXES, TIMES_OF_DAY, TRANSITIONS, PAGE_DIMENSIONS,
} from '@nexora/shared';
import { api } from '../lib/api';
import type { DocumentData, DocumentSettings, Location } from '../lib/types';
import {
  CommentMark, currentBlock, layoutKey, ScreenplayBlock, ScreenplayDocument, ScreenplayLayout, SearchReplace, setElement,
} from '../editor/extensions';
import { useDocumentSession } from '../editor/session';
import { ConflictBanner, DocHeader, FindBar, useSidePanel } from '../editor/panels';
import { usePageZoom } from '../editor/zoom';
import { ToolDrawer, ToolRail, type Tool } from '../editor/tools';
import { useProject } from './Project';

const REVISION_COLORS = ['blue', 'pink', 'yellow', 'green'];

// ---- Autocomplete -----------------------------------------------------------

interface Suggestions { items: string[]; index: number; top: number; left: number }

function suggest(editor: Editor, blocks: Block[], locations: string[]): string[] {
  const { node, el, $from } = currentBlock(editor);
  if (!editor.state.selection.empty || $from.parentOffset !== node.content.size) return [];
  const text = node.textContent.toUpperCase();
  const id = node.attrs.id as string;
  const others = blocks.filter((b) => b.id !== id);
  const starting = (list: string[], typed: string) => list.filter((x) => x.startsWith(typed) && x !== typed);

  if (el === 'character') {
    if (!text) return [];
    return starting([...new Set(others.filter((b) => b.el === 'character').map((b) => characterName(b.text)))].filter(Boolean), text);
  }
  if (el === 'transition') return starting(TRANSITIONS, text);
  if (el !== 'scene') return [];

  const prefix = [...SCENE_PREFIXES].sort((a, b) => b.length - a.length).find((p) => text.startsWith(`${p} `));
  if (!prefix) return starting(text ? SCENE_PREFIXES : SCENE_PREFIXES.slice(0, 3), text).map((p) => `${p} `);
  const rest = text.slice(prefix.length + 1);
  const dash = rest.lastIndexOf(' - ');
  if (dash >= 0) {
    const base = text.slice(0, text.length - (rest.length - dash - 3));
    return starting(TIMES_OF_DAY, rest.slice(dash + 3)).map((t) => base + t);
  }
  const used = others.filter((b) => b.el === 'scene').map((b) => parseSceneHeading(b.text).location);
  const all = [...new Set([...locations, ...used])].filter(Boolean);
  const matches = starting(all, rest).map((l) => `${prefix} ${l} - `);
  // A finished location name offers the separator.
  return rest && all.includes(rest) ? [`${prefix} ${rest} - `, ...matches] : matches;
}

// ---- Scene navigator ----------------------------------------------------------

function SceneRow({ id, number, heading, pages, disabled, onJump }: { id: string; number: number; heading: string; pages: string; disabled: boolean; onJump: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`flex items-start gap-1 rounded text-xs hover:bg-line/50 ${isDragging ? 'bg-panel shadow-lg' : ''}`}>
      {!disabled && <button className="cursor-grab touch-none py-1.5 text-muted" {...attributes} {...listeners} aria-label={`Reorder scene ${number}`}><GripVertical className="h-3.5 w-3.5" /></button>}
      <button className="flex min-w-0 flex-1 gap-1.5 py-1.5 pr-1 text-left" onClick={onJump}>
        <b className="w-5 shrink-0 text-right">{number}</b>
        <span className="min-w-0 flex-1 truncate">{heading}</span>
        <span className="shrink-0 text-muted">{pages}</span>
      </button>
    </li>
  );
}

/** The first page of the script, typed straight onto the paper. */
function TitleSheet({ value, disabled, width, height, zoom, onChange }: {
  value: DocumentSettings['titlePage']; disabled: boolean; width: number; height: number; zoom: number;
  onChange: (v: DocumentSettings['titlePage']) => void;
}) {
  const field = (key: keyof DocumentSettings['titlePage'], placeholder: string, className = '', rows = 1) => {
    const props = {
      value: value[key] ?? '',
      placeholder: disabled ? '' : placeholder,
      disabled,
      'aria-label': placeholder,
      className,
      onChange: (e: { target: { value: string } }) => onChange({ ...value, [key]: e.target.value }),
    };
    return rows > 1 ? <textarea rows={rows} {...props} /> : <input {...props} />;
  };
  return (
    <section id="title-page" aria-label="Title page" className="paper title-sheet mb-6" style={{ width: `${width}in`, height: `${height}in`, zoom }}>
      <div style={{ position: 'absolute', top: '3.4in', left: '1.5in', right: '1in' }} className="space-y-5 text-center">
        {field('title', 'Title', 'text-center font-bold uppercase placeholder:normal-case placeholder:font-normal')}
        {field('byLine', 'By Line', 'text-center')}
        {field('writtenBy', 'Author', 'text-center')}
        {field('basedOn', 'Based on (optional)', 'text-center')}
      </div>
      <div style={{ position: 'absolute', left: '1.5in', bottom: '1in', width: '3in' }}>{field('contact', 'Contact', '', 3)}</div>
      <div style={{ position: 'absolute', right: '1in', bottom: '1in', width: '2in' }}>{field('draftDate', 'Draft date', 'text-right')}</div>
    </section>
  );
}

function ElementMenu({ element, onPick }: { element: ElementType; onPick: (el: ElementType) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" className="flex h-8 w-40 items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-medium hover:border-muted" aria-haspopup="listbox" aria-expanded={open} aria-label="Element type" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}>
        {ELEMENT_LABELS[element]} <ChevronDown className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="listbox" className="absolute left-0 top-10 z-40 w-52 overflow-hidden rounded-lg border border-line bg-[#1b1c20] py-1 shadow-2xl">
          <div className="py-2 text-center text-xs font-semibold tracking-wide text-muted">TAB to Switch</div>
          {ELEMENTS.map((el, i) => (
            <button key={el} type="button" role="option" aria-selected={el === element} className={`flex w-full justify-between px-4 py-1.5 text-sm ${el === element ? 'bg-accent/20 text-accent' : 'text-ink hover:bg-line/70'}`} onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpen(false); onPick(el); }}>
              <span>{ELEMENT_LABELS[el]}</span>
              <span className="text-muted">Ctrl+{i}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const clock = (seconds: number) => [seconds / 3600, (seconds / 60) % 60, seconds % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');

/** Time spent typing, and time spent on the script without typing, since it was opened. */
function useWritingClock(lastKey: { current: number }, root: { current: HTMLElement | null }) {
  const [time, setTime] = useState({ writing: 0, thinking: 0 });
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || !root.current?.contains(document.activeElement)) return;
      const typing = Date.now() - lastKey.current < 3000;
      setTime((t) => (typing ? { ...t, writing: t.writing + 1 } : { ...t, thinking: t.thinking + 1 }));
    }, 1000);
    return () => clearInterval(timer);
  }, [lastKey, root]);
  return time;
}

// ---- Editor -------------------------------------------------------------------

export function ScreenplayEditor({ doc, backTo }: { doc: DocumentData; backTo: string }) {
  const editorRef = useRef<Editor | null>(null);
  const revisionRef = useRef<string | null>(null);
  const [blocks, setBlocks] = useState<Block[]>(() => blocksFromDoc(doc.contentJson));
  const [element, setElementState] = useState<ElementType>('scene');
  const [currentId, setCurrentId] = useState('');
  const [menu, setMenu] = useState<Suggestions | null>(null);
  const menuRef = useRef<Suggestions | null>(null);
  const dismissed = useRef('');
  const [finding, setFinding] = useState(false);
  const [navOpen, setNavOpen] = useState(() => window.innerWidth >= 1536);
  const [tool, setTool] = useState<Tool | null>(null);
  const [magnify, setMagnify] = useState(100);
  const lastKey = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const time = useWritingClock(lastKey, rootRef);
  const [params] = useSearchParams();
  const { project, canEdit: canEditProject } = useProject();

  const locations = useQuery({
    queryKey: ['p', doc.projectId, 'locations'],
    queryFn: () => api.get<Location[]>(`/projects/${doc.projectId}/locations`),
    retry: false, // someone with only this document shared cannot list project locations
  });
  const locationNames = useRef<string[]>([]);
  locationNames.current = (locations.data ?? []).map((l) => l.name.toUpperCase());

  const showMenu = (m: Suggestions | null) => {
    menuRef.current = m;
    setMenu(m);
  };

  const accept = (value: string) => {
    const editor = editorRef.current!;
    const { node, pos } = currentBlock(editor);
    const tr = editor.state.tr.insertText(value, pos + 1, pos + 1 + node.content.size);
    editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1 + value.length)));
    editor.view.focus();
  };

  const refreshCursor = (editor: Editor) => {
    const { node, el } = currentBlock(editor);
    setElementState(el);
    setCurrentId(node.attrs.id);
    if (!editor.isEditable || !editor.isFocused) return showMenu(null);
    const items = suggest(editor, blocksFromDoc(editor.getJSON()), locationNames.current).slice(0, 8);
    if (!items.length || dismissed.current === node.attrs.id + node.textContent) return showMenu(null);
    const at = editor.view.coordsAtPos(editor.state.selection.from);
    showMenu({ items, index: 0, top: at.bottom + 4, left: Math.min(at.left, window.innerWidth - 260) });
  };

  const applyRemote = useCallback((fresh: DocumentData) => {
    const editor = editorRef.current;
    if (!editor) return;
    const { from } = editor.state.selection;
    editor.chain().setMeta('noRevision', true).setContent(fresh.contentJson, false).run();
    editor.commands.setTextSelection(Math.min(from, editor.state.doc.content.size - 1));
    setBlocks(blocksFromDoc(fresh.contentJson));
  }, []);

  const session = useDocumentSession(doc, () => editorRef.current?.getJSON(), applyRemote);
  const { settings } = session;
  revisionRef.current = settings.revisionMode ? settings.revisionColor : null;

  const editor = useEditor({
    editable: doc.access.canEdit,
    content: doc.contentJson,
    extensions: [
      ScreenplayDocument,
      ScreenplayBlock.configure({ revision: () => revisionRef.current }),
      Text,
      HardBreak,
      History,
      Bold,
      Italic,
      Underline,
      CommentMark,
      SearchReplace,
      ScreenplayLayout,
    ],
    editorProps: {
      handleKeyDown: (_view, e) => {
        const m = menuRef.current;
        if (!m) return false;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          showMenu({ ...m, index: (m.index + (e.key === 'ArrowDown' ? 1 : -1) + m.items.length) % m.items.length });
          return true;
        }
        const emptyLine = !currentBlock(editorRef.current!).node.content.size;
        if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey && !emptyLine)) {
          accept(m.items[m.index]);
          return true;
        }
        if (e.key === 'Escape') {
          const { node } = currentBlock(editorRef.current!);
          dismissed.current = node.attrs.id + node.textContent;
          showMenu(null);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      lastKey.current = Date.now();
      session.touch();
      refreshCursor(editor);
    },
    onSelectionUpdate: ({ editor }) => refreshCursor(editor),
    onBlur: () => showMenu(null),
  });
  editorRef.current = editor;

  // Recompute the layout shortly after typing pauses.
  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setBlocks(blocksFromDoc(editor.getJSON())), 300);
    };
    editor.on('update', update);
    return () => {
      clearTimeout(timer);
      editor.off('update', update);
    };
  }, [editor]);

  const layout = useMemo(() => paginate(blocks, settings.pageSize), [blocks, settings.pageSize]);
  const scenes = useMemo(() => extractScenes(blocks, settings.pageSize), [blocks, settings.pageSize]);
  const characters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of blocks) if (b.el === 'character' && characterName(b.text)) counts.set(characterName(b.text), (counts.get(characterName(b.text)) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [blocks]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const labels = cueLabels(blocks);
    const contd = new Set(blocks.filter((b) => b.el === 'character' && labels.get(b.id) !== b.text.trim().toUpperCase()).map((b) => b.id));
    const pageStarts = new Map<string, number>();
    const seen = new Set<string>();
    for (const page of layout.pages) {
      // A page break is drawn before the first block that begins on that page.
      const first = page.lines.map((l) => l.blockId ?? l.left?.blockId).find((id) => id && !seen.has(id));
      if (page.number > 1 && first) pageStarts.set(first, page.number);
      for (const l of page.lines) for (const id of [l.blockId, l.left?.blockId, l.right?.blockId]) if (id) seen.add(id);
    }
    editor.view.dispatch(
      editor.state.tr
        .setMeta(layoutKey, { sceneNumbers: settings.sceneNumbers ? new Map(scenes.map((s) => [s.blockId, s.number])) : null, contd, pageStarts })
        .setMeta('addToHistory', false),
    );
  }, [editor, blocks, layout, scenes, settings.sceneNumbers]);

  const highlight = (blockId: string) => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(layoutKey, { ...layoutKey.getState(editor.state)!, reading: blockId }).setMeta('addToHistory', false));
    if (blockId) editor.view.dom.querySelector('.reading')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const jumpTo = (blockId: string) => {
    if (!editor) return;
    editor.state.doc.forEach((node, pos) => {
      if (node.attrs.id !== blockId) return;
      editor.commands.setTextSelection(pos + 1);
      (editor.view.nodeDOM(pos) as HTMLElement | null)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    if (window.innerWidth < 1024) setNavOpen(false);
  };

  // Links from the beat sheet, cast list and elsewhere open the script at a scene.
  const target = params.get('block');
  useEffect(() => {
    if (!editor || !target) return;
    const timer = setTimeout(() => jumpTo(target), 350);
    return () => clearTimeout(timer);
  }, [editor, target]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!editor || !over || active.id === over.id) return;
    const nodes = Array.from({ length: editor.state.doc.childCount }, (_, i) => editor.state.doc.child(i));
    const headings = nodes.filter((n) => n.attrs.el === 'scene').map((n) => n.attrs.id);
    const moved = moveScene(nodes, (n) => n.attrs.el === 'scene', headings.indexOf(active.id), headings.indexOf(over.id), (n) => n.attrs.el === 'act');
    editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, Fragment.from(moved)).setMeta('noRevision', true));
  };

  const toggleDual = () => {
    if (!editor) return;
    const { node, pos, el } = currentBlock(editor);
    if (el === 'character') editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, dual: !node.attrs.dual }));
    editor.view.focus();
  };

  const side = useSidePanel(editor, doc, session);
  const size = PAGE_DIMENSIONS[settings.pageSize];
  const { ref, zoom: fit } = usePageZoom(size.width);
  const zoom = fit * (magnify / 100);
  const pageCount = layout.pages.length;
  const words = blocks.reduce((n, b) => n + (b.text.trim() ? b.text.trim().split(/\s+/).length : 0), 0);
  if (!editor) return null;

  const format = (mark: 'bold' | 'italic' | 'underline', Icon: typeof BoldIcon, label: string) => (
    <button
      type="button"
      className={`tool ${editor.isActive(mark) ? 'on' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={editor.isActive(mark)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => editor.chain().focus().toggleMark(mark).run()}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
  const divider = <span className="mx-1 h-5 w-px bg-line" aria-hidden />;

  return (
    <div
      ref={rootRef}
      className="studio -m-4 flex min-h-[calc(100vh-3.5rem)] flex-col bg-[#4b4d52] text-ink sm:-m-7"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); setFinding(true); }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void session.save(); }
      }}
    >
      <div className="sticky top-14 z-20 border-b border-black/40 bg-panel">
        <div className="border-b border-line px-3 pt-2">
          <DocHeader
            doc={doc}
            session={session}
            backTo={backTo}
            accept=".fountain,.txt,.fdx"
            exports={['pdf', 'fountain']}
            onSaveBeforeExport={session.save}
            onImport={(r) => {
              const imported = r as unknown as { blocks: Block[]; titlePage: DocumentSettings['titlePage'] };
              editor.chain().setMeta('noRevision', true).setContent(docFromBlocks(imported.blocks), true).run();
              setBlocks(blocksFromDoc(editor.getJSON()));
              if (Object.keys(imported.titlePage).length) session.updateSettings({ titlePage: { ...settings.titlePage, ...imported.titlePage } });
            }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-center gap-0.5 px-2 py-1.5">
          <button className={`tool ${navOpen ? 'on' : ''}`} title="Scenes and characters" aria-label="Scenes and characters" onClick={() => setNavOpen(!navOpen)}><PanelLeft className="h-4 w-4" /></button>
          {session.canEdit && (
            <>
              <ElementMenu element={element} onPick={(el) => setElement(editor, el)} />
              {divider}
              {format('bold', BoldIcon, 'Bold (Ctrl+B)')}
              {format('italic', ItalicIcon, 'Italic (Ctrl+I)')}
              {format('underline', UnderlineIcon, 'Underline (Ctrl+U)')}
              <button className="tool" aria-label="Dual dialogue" title="Dual dialogue: put this character beside the previous speaker" disabled={element !== 'character'} onClick={toggleDual}><Columns2 className="h-4 w-4" /></button>
            </>
          )}
          {side.buttons}
          <button className={`tool ${finding ? 'on' : ''}`} title="Find and replace (Ctrl+F)" aria-label="Find and replace" onClick={() => setFinding(!finding)}><Search className="h-4 w-4" /></button>
          {divider}
          <button className="tool px-2 text-xs font-semibold" onClick={() => document.getElementById('title-page')?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>Title page</button>
          <label className="flex items-center gap-1 px-1 text-xs">
            <input type="checkbox" checked={settings.sceneNumbers} disabled={!session.canEdit} onChange={(e) => session.updateSettings({ sceneNumbers: e.target.checked })} /> Scene nos.
          </label>
          {session.canEdit && (
            <label className="flex items-center gap-1 px-1 text-xs">
              <input type="checkbox" checked={settings.revisionMode} onChange={(e) => session.updateSettings({ revisionMode: e.target.checked })} /> Revision
            </label>
          )}
          {settings.revisionMode && (
            <select className="input h-8 w-24 py-0" value={settings.revisionColor} disabled={!session.canEdit} aria-label="Revision colour" onChange={(e) => session.updateSettings({ revisionColor: e.target.value })}>
              {REVISION_COLORS.map((c) => <option key={c}>{c}</option>)}
            </select>
          )}
          <select className="input h-8 w-28 py-0" value={settings.pageSize} disabled={!session.canEdit} aria-label="Paper size" onChange={(e) => session.updateSettings({ pageSize: e.target.value as PageSize })}>
            <option value="LETTER">US Letter</option>
            <option value="A4">A4</option>
          </select>
          <select className="input h-8 w-24 py-0" value={magnify} aria-label="Zoom" onChange={(e) => setMagnify(Number(e.target.value))}>
            {[75, 90, 100, 125, 150].map((z) => <option key={z} value={z}>{z}%</option>)}
          </select>
          {session.canEdit && (
            <>
              {divider}
              <button className="tool" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}><Undo2 className="h-4 w-4" /></button>
              <button className="tool" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}><Redo2 className="h-4 w-4" /></button>
            </>
          )}
        </div>
        {(finding || session.conflict) && (
          <div className="px-3">
            <ConflictBanner session={session} />
            {finding && <FindBar editor={editor} onClose={() => setFinding(false)} />}
          </div>
        )}
      </div>

      <div className="flex flex-1 items-start gap-4 px-3 pt-4">
        {navOpen && (
          <aside className="card scroll-thin fixed inset-y-14 left-0 z-30 w-64 overflow-y-auto p-2 lg:sticky lg:inset-auto lg:top-40 lg:z-0 lg:max-h-[calc(100vh-13rem)] lg:shrink-0">
            <div className="mb-1 flex items-center justify-between px-1">
              <h2 className="eyebrow">Scenes ({scenes.length})</h2>
              <button className="tool lg:hidden" aria-label="Close" onClick={() => setNavOpen(false)}><X className="h-4 w-4" /></button>
            </div>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={scenes.map((s) => s.blockId)} strategy={verticalListSortingStrategy}>
                <ul>
                  {scenes.map((s) => (
                    <SceneRow key={s.blockId} id={s.blockId} number={s.number} heading={s.heading} pages={formatEighths(s.eighths)} disabled={!session.canEdit} onJump={() => jumpTo(s.blockId)} />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
            {!scenes.length && <p className="px-1 text-xs text-muted">Pick INT. or EXT. on a Scene Heading line.</p>}
            <h2 className="eyebrow mb-1 mt-4 px-1">Characters ({characters.length})</h2>
            <ul className="px-1 text-xs">
              {characters.map(([name, n]) => <li key={name} className="flex justify-between py-0.5"><span>{name}</span><span className="text-muted">{n}</span></li>)}
            </ul>
          </aside>
        )}
        <div ref={ref} className="scroll-thin min-w-0 flex-1 overflow-x-auto pb-32 lg:pb-8">
          <TitleSheet value={settings.titlePage} disabled={!session.canEdit} width={size.width} height={size.height} zoom={zoom} onChange={(titlePage) => session.updateSettings({ titlePage })} />
          <div className="paper screenplay" data-current={currentId} style={{ width: `${size.width}in`, zoom }}>
            <EditorContent editor={editor} />
          </div>
        </div>
        {side.panel}
        {tool && (
          <ToolDrawer
            tool={tool}
            editor={editor}
            blocks={blocks}
            currentId={currentId}
            documentId={doc.id}
            projectId={doc.projectId}
            canEditProject={canEditProject}
            session={session}
            jumpTo={jumpTo}
            highlight={highlight}
            onClose={() => setTool(null)}
          />
        )}
        <ToolRail projectAccess={!!project.access} open={tool} onOpen={(t) => setTool(tool === t ? null : t)} />
      </div>

      <footer className="sticky bottom-0 z-20 flex h-9 items-center gap-5 overflow-x-auto whitespace-nowrap border-t border-black/40 bg-panel px-4 text-xs text-muted">
        <span className="font-semibold text-ink">{scenes.length} {scenes.length === 1 ? 'Scene' : 'Scenes'}</span>
        <span>{pageCount} {pageCount === 1 ? 'Page' : 'Pages'}</span>
        <span>{words} Words</span>
        <span title="One page is about one minute of screen time">~{pageCount} min</span>
        <span>Writing: {clock(time.writing)}</span>
        <span>Thinking: {clock(time.thinking)}</span>
        {session.canEdit && <span className="ml-auto hidden xl:inline">Enter: next element · Tab: change element · Ctrl+0–9: pick element</span>}
      </footer>

      {menu && (
        <ul className="fixed z-40 max-h-64 min-w-24 overflow-y-auto rounded border border-gray-300 bg-white p-1 text-sm text-gray-900 shadow-xl" style={{ top: menu.top, left: menu.left }} role="listbox">
          {menu.items.map((item, i) => (
            <li key={item} role="option" aria-selected={i === menu.index}>
              <button className={`block w-full whitespace-nowrap rounded-sm px-2 py-0.5 text-left ${i === menu.index ? 'bg-[#5b8def] text-white' : 'hover:bg-gray-100'}`} onMouseDown={(e) => { e.preventDefault(); accept(item); }}>{item}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
