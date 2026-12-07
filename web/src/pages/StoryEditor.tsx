import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import Placeholder from '@tiptap/extension-placeholder';
import {
  Bold, Italic, Underline as UnderlineIcon, Strikethrough, List, ListOrdered, Quote, AlignLeft, AlignCenter, AlignRight,
  AlignJustify, Undo2, Redo2, Search, SeparatorHorizontal,
} from 'lucide-react';
import { PAGE_DIMENSIONS, PageSize } from '@nexora/shared';
import type { DocumentData } from '../lib/types';
import { CommentMark, PageBreak, SearchReplace, StoryPagination } from '../editor/extensions';
import { useDocumentSession } from '../editor/session';
import { ConflictBanner, DocHeader, FindBar, useSidePanel } from '../editor/panels';
import { usePageZoom } from '../editor/zoom';

function Tool({ title, on, disabled, onClick, children }: { title: string; on?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`tool ${on ? 'on' : ''}`} title={title} aria-label={title} aria-pressed={on} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {children}
    </button>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const run = () => editor.chain().focus();
  const level = [1, 2, 3].find((l) => editor.isActive('heading', { level: l })) ?? 0;
  return (
    <>
      <Tool title="Undo (Ctrl+Z)" disabled={!editor.can().undo()} onClick={() => run().undo().run()}><Undo2 className="h-4 w-4" /></Tool>
      <Tool title="Redo (Ctrl+Y)" disabled={!editor.can().redo()} onClick={() => run().redo().run()}><Redo2 className="h-4 w-4" /></Tool>
      <select
        className="input w-32 py-1"
        value={level}
        aria-label="Text style"
        onChange={(e) => {
          const l = Number(e.target.value) as 0 | 1 | 2 | 3;
          if (l) run().setHeading({ level: l }).run();
          else run().setParagraph().run();
        }}
      >
        <option value={0}>Normal</option>
        <option value={1}>Heading 1</option>
        <option value={2}>Heading 2</option>
        <option value={3}>Heading 3</option>
      </select>
      <Tool title="Bold (Ctrl+B)" on={editor.isActive('bold')} onClick={() => run().toggleBold().run()}><Bold className="h-4 w-4" /></Tool>
      <Tool title="Italic (Ctrl+I)" on={editor.isActive('italic')} onClick={() => run().toggleItalic().run()}><Italic className="h-4 w-4" /></Tool>
      <Tool title="Underline (Ctrl+U)" on={editor.isActive('underline')} onClick={() => run().toggleUnderline().run()}><UnderlineIcon className="h-4 w-4" /></Tool>
      <Tool title="Strikethrough" on={editor.isActive('strike')} onClick={() => run().toggleStrike().run()}><Strikethrough className="h-4 w-4" /></Tool>
      <Tool title="Bullet list" on={editor.isActive('bulletList')} onClick={() => run().toggleBulletList().run()}><List className="h-4 w-4" /></Tool>
      <Tool title="Numbered list" on={editor.isActive('orderedList')} onClick={() => run().toggleOrderedList().run()}><ListOrdered className="h-4 w-4" /></Tool>
      <Tool title="Quote" on={editor.isActive('blockquote')} onClick={() => run().toggleBlockquote().run()}><Quote className="h-4 w-4" /></Tool>
      {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight], ['justify', AlignJustify]] as const).map(([align, Icon]) => (
        <Tool key={align} title={`Align ${align}`} on={editor.isActive({ textAlign: align })} onClick={() => run().setTextAlign(align).run()}><Icon className="h-4 w-4" /></Tool>
      ))}
      <Tool title="Page break" onClick={() => run().insertContent([{ type: 'pageBreak' }, { type: 'paragraph' }]).run()}><SeparatorHorizontal className="h-4 w-4" /></Tool>
    </>
  );
}

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

export function StoryEditor({ doc, backTo }: { doc: DocumentData; backTo: string }) {
  const editorRef = useRef<Editor | null>(null);
  const pageSize = useRef<PageSize>(doc.settings.pageSize);
  const [pages, setPages] = useState(1);
  const [words, setWords] = useState(0);
  const [finding, setFinding] = useState(false);

  const applyRemote = useCallback((fresh: DocumentData) => {
    const editor = editorRef.current;
    if (!editor) return;
    const { from } = editor.state.selection;
    editor.commands.setContent(fresh.contentJson, false);
    editor.commands.setTextSelection(Math.min(from, editor.state.doc.content.size - 1));
    setWords(countWords(editor.state.doc.textBetween(0, editor.state.doc.content.size, ' ')));
  }, []);

  const session = useDocumentSession(doc, () => editorRef.current?.getJSON(), applyRemote);

  const editor = useEditor({
    editable: doc.access.canEdit,
    content: doc.contentJson,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, codeBlock: false }),
      Underline,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Placeholder.configure({ placeholder: 'Start writing…' }),
      CommentMark,
      PageBreak,
      SearchReplace,
      StoryPagination.configure({ pageSize: () => pageSize.current, onPages: (n) => setPages(n) }),
    ],
    onCreate: ({ editor }) => setWords(countWords(editor.state.doc.textBetween(0, editor.state.doc.content.size, ' '))),
    onUpdate: ({ editor }) => {
      setWords(countWords(editor.state.doc.textBetween(0, editor.state.doc.content.size, ' ')));
      session.touch();
    },
  });
  editorRef.current = editor;
  pageSize.current = session.settings.pageSize;
  // Re-measure the page layout after the paper size changes.
  useEffect(() => void (editor && !editor.isDestroyed && editor.view.dispatch(editor.state.tr.setMeta('relayout', true))), [editor, session.settings.pageSize]);

  const side = useSidePanel(editor, doc, session);
  const size = PAGE_DIMENSIONS[session.settings.pageSize];
  const { ref, zoom } = usePageZoom(size.width);

  if (!editor) return null;
  return (
    <div
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); setFinding(true); }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void session.save(); }
      }}
    >
      <DocHeader
        doc={doc}
        session={session}
        backTo={backTo}
        accept=".docx,.txt"
        exports={['pdf', 'docx']}
        onSaveBeforeExport={session.save}
        onImport={(r) => { editor.commands.setContent(String(r.html), true); }}
      />
      <ConflictBanner session={session} />
      <div className="card sticky top-12 z-10 mb-3 flex flex-wrap items-center gap-0.5 p-1.5">
        {session.canEdit && <Toolbar editor={editor} />}
        <Tool title="Find and replace (Ctrl+F)" on={finding} onClick={() => setFinding(!finding)}><Search className="h-4 w-4" /></Tool>
        {side.buttons}
        <span className="ml-auto flex items-center gap-3 pr-1 text-xs text-muted">
          <span>{words.toLocaleString('en-IN')} words</span>
          <span>{pages} {pages === 1 ? 'page' : 'pages'}</span>
          <select className="input w-24 py-1" value={session.settings.pageSize} disabled={!session.canEdit} aria-label="Paper size" onChange={(e) => session.updateSettings({ pageSize: e.target.value as PageSize })}>
            <option value="A4">A4</option>
            <option value="LETTER">US Letter</option>
          </select>
        </span>
      </div>
      {finding && <FindBar editor={editor} onClose={() => setFinding(false)} />}
      <div className="flex items-start gap-4">
        <div ref={ref} className="min-w-0 flex-1 overflow-x-auto pb-10">
          <div className="paper story relative" style={{ width: `${size.width}in`, minHeight: `${size.height}in`, zoom }}>
            <div className="absolute right-[1in] top-[0.5in] font-script text-[12pt] text-gray-500">1.</div>
            <EditorContent editor={editor} />
          </div>
        </div>
        {side.panel}
      </div>
    </div>
  );
}
