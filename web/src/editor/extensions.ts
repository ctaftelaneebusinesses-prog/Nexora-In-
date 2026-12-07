import { Extension, Mark, Node, mergeAttributes, Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view';
import type { Node as PMNodeType } from '@tiptap/pm/model';
import {
  ELEMENTS, ElementType, ELEMENT_LABELS, NEXT_ON_ENTER, NEXT_ON_TAB, newBlockId, PAGE_DIMENSIONS, PageSize, SCENE_PLACEHOLDER,
} from '@nexora/shared';

// ---------------------------------------------------------------------------
// Comments and page breaks
// ---------------------------------------------------------------------------

export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  addAttributes() {
    return {
      id: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-comment'),
        renderHTML: (attrs) => ({ 'data-comment': attrs.id }),
      },
    };
  },
  parseHTML: () => [{ tag: 'span[data-comment]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { class: 'comment-mark' }), 0],
});

export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  parseHTML: () => [{ tag: 'div[data-page-break]' }],
  renderHTML: () => ['div', { 'data-page-break': '', class: 'page-break-node' }, 'Page break'],
});

// ---------------------------------------------------------------------------
// Find and replace
// ---------------------------------------------------------------------------

interface SearchState { term: string; index: number; matches: { from: number; to: number }[] }
export const searchKey = new PluginKey<SearchState>('search');

function findMatches(doc: PMNodeType, term: string) {
  const matches: { from: number; to: number }[] = [];
  if (!term) return matches;
  const needle = term.toLowerCase();
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const text = node.textBetween(0, node.content.size, undefined, '\n').toLowerCase();
    for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) {
      matches.push({ from: pos + 1 + i, to: pos + 1 + i + needle.length });
    }
    return false;
  });
  return matches;
}

export const SearchReplace = Extension.create({
  name: 'searchReplace',
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchKey,
        state: {
          init: () => ({ term: '', index: 0, matches: [] }),
          apply(tr, prev) {
            const meta = tr.getMeta(searchKey) as Partial<SearchState> | undefined;
            if (!meta && !tr.docChanged) return prev;
            const next = { ...prev, ...meta };
            next.matches = findMatches(tr.doc, next.term);
            next.index = next.matches.length ? ((next.index % next.matches.length) + next.matches.length) % next.matches.length : 0;
            return next;
          },
        },
        props: {
          decorations(state) {
            const s = searchKey.getState(state)!;
            return DecorationSet.create(
              state.doc,
              s.matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === s.index ? 'find-hit current' : 'find-hit' })),
            );
          },
        },
      }),
    ];
  },
});

export function search(editor: Editor, change: { term?: string; index?: number }) {
  editor.view.dispatch(editor.state.tr.setMeta(searchKey, change));
  const s = searchKey.getState(editor.state)!;
  const match = s.matches[s.index];
  if (match) {
    const dom = editor.view.domAtPos(match.from).node;
    (dom instanceof HTMLElement ? dom : dom.parentElement)?.scrollIntoView({ block: 'center' });
  }
  return s;
}

export function replace(editor: Editor, replacement: string, all: boolean) {
  const s = searchKey.getState(editor.state)!;
  if (!s.matches.length || !editor.isEditable) return;
  const tr = editor.state.tr;
  // Back to front so earlier positions stay valid.
  for (const m of all ? [...s.matches].reverse() : [s.matches[s.index]]) tr.insertText(replacement, m.from, m.to);
  editor.view.dispatch(tr);
}

// ---------------------------------------------------------------------------
// Story editor: lay the document out as real pages
// ---------------------------------------------------------------------------

const paginationKey = new PluginKey<DecorationSet>('storyPages');
const PX = 96;
const GAP = 24;

function pageGap(fill: number, nextPage: number) {
  const el = document.createElement('div');
  el.className = 'page-gap';
  el.contentEditable = 'false';
  el.style.height = `${fill + PX * 2 + GAP}px`;
  el.innerHTML = `<div class="rule" style="top:${fill + PX}px"></div><div class="num" style="top:${fill + PX + GAP + PX / 2}px">${nextPage}.</div>`;
  return el;
}

export const StoryPagination = Extension.create<{ pageSize: () => PageSize; onPages: (n: number) => void }>({
  name: 'storyPagination',
  addOptions: () => ({ pageSize: () => 'A4' as PageSize, onPages: () => {} }),
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin<DecorationSet>({
        key: paginationKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set) => tr.getMeta(paginationKey) ?? set.map(tr.mapping, tr.doc),
        },
        props: { decorations: (state) => paginationKey.getState(state) },
        view(view) {
          let frame = 0;
          let signature = '';
          const measure = (v: EditorView) => {
            const content = (PAGE_DIMENSIONS[options.pageSize()].height - 2) * PX;
            const breaks: { pos: number; fill: number }[] = [];
            let used = 0;
            let margin = 0;
            let forced = false;
            v.state.doc.forEach((node, pos) => {
              const dom = v.nodeDOM(pos) as HTMLElement | null;
              if (!dom?.getBoundingClientRect) return;
              const style = getComputedStyle(dom);
              const height = dom.offsetHeight;
              const space = Math.max(margin, parseFloat(style.marginTop));
              if (used && (forced || used + space + height > content)) {
                breaks.push({ pos, fill: Math.max(0, content - used) });
                used = height;
              } else {
                used += (used ? space : 0) + height;
              }
              margin = parseFloat(style.marginBottom);
              forced = node.type.name === 'pageBreak';
            });
            const next = breaks.map((b) => `${b.pos}:${Math.round(b.fill)}`).join('|');
            options.onPages(breaks.length + 1);
            if (next === signature) return;
            signature = next;
            const set = DecorationSet.create(
              v.state.doc,
              breaks.map((b, i) => Decoration.widget(b.pos, () => pageGap(b.fill, i + 2), { side: -1, key: `gap-${b.pos}-${Math.round(b.fill)}-${i}` })),
            );
            v.dispatch(v.state.tr.setMeta(paginationKey, set).setMeta('addToHistory', false));
          };
          const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => measure(view));
          };
          schedule();
          void document.fonts?.ready.then(schedule);
          return { update: schedule, destroy: () => cancelAnimationFrame(frame) };
        },
      }),
    ];
  },
});

// ---------------------------------------------------------------------------
// Screenplay
// ---------------------------------------------------------------------------

export const ScreenplayDocument = Node.create({ name: 'doc', topNode: true, content: 'sp+' });

const dataAttr = (name: string, fallback: unknown) => ({
  default: fallback,
  keepOnSplit: false,
  parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? fallback,
  renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { [`data-${name}`]: String(attrs[name]) } : {}),
});

export function currentBlock(editor: Editor) {
  const { $from } = editor.state.selection;
  const node = $from.node(1) ?? editor.state.doc.firstChild!;
  const pos = $from.depth ? $from.before(1) : 0;
  return { node, pos, el: node.attrs.el as ElementType, $from };
}

export function setElement(editor: Editor, el: ElementType) {
  if (!editor.isEditable) return true;
  const { node, pos } = currentBlock(editor);
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, el, dual: el === 'character' ? node.attrs.dual : false }));
  editor.view.focus();
  return true;
}

function insertBlock(editor: Editor, at: number, el: ElementType, text = '', cursor = 0) {
  const { schema, tr } = editor.state;
  const node = schema.nodes.sp.create({ el, id: newBlockId() }, text ? schema.text(text) : undefined);
  tr.insert(at, node).setSelection(TextSelection.create(tr.doc, at + 1 + cursor));
  editor.view.dispatch(tr.scrollIntoView());
}

function onEnter(editor: Editor) {
  const { node, pos, el, $from } = currentBlock(editor);
  if (!editor.state.selection.empty) editor.commands.deleteSelection();
  if (!node.content.size) {
    // Enter on an empty line drops back to Action.
    if (el !== 'action') return setElement(editor, 'action');
    insertBlock(editor, pos + node.nodeSize, 'action');
  } else if ($from.parentOffset === $from.parent.content.size) {
    insertBlock(editor, pos + node.nodeSize, NEXT_ON_ENTER[el]);
  } else if ($from.parentOffset === 0) {
    editor.view.dispatch(editor.state.tr.insert(pos, editor.schema.nodes.sp.create({ el, id: newBlockId() })));
  } else {
    const tr = editor.state.tr.split($from.pos, 1, [{ type: node.type, attrs: { el, id: newBlockId() } }]);
    editor.view.dispatch(tr.scrollIntoView());
  }
  return true;
}

const TAB_REVERSE = Object.fromEntries(
  (['action', 'character', 'transition', 'scene'] as ElementType[]).map((el) => [NEXT_ON_TAB[el], el]),
) as Partial<Record<ElementType, ElementType>>;

/** Gives every block a unique id (scene identity depends on it) and marks edited lines in revision mode. */
const blockPlugin = (revision: () => string | null) =>
  new Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((t) => t.docChanged)) return null;
      const tr = state.tr;
      const seen = new Set<string>();
      const colour = transactions.some((t) => t.getMeta('noRevision')) ? null : revision();
      const changed: [number, number][] = [];
      if (colour) {
        transactions.forEach((t, i) => {
          t.mapping.maps.forEach((map, step) => {
            map.forEach((_a, _b, from, to) => {
              let range: [number, number] = [t.mapping.slice(step + 1).map(from, -1), t.mapping.slice(step + 1).map(to, 1)];
              for (const later of transactions.slice(i + 1)) range = [later.mapping.map(range[0], -1), later.mapping.map(range[1], 1)];
              changed.push(range);
            });
          });
        });
      }
      state.doc.forEach((node, pos) => {
        let { id } = node.attrs;
        const attrs = { ...node.attrs };
        if (!id || seen.has(id)) attrs.id = id = newBlockId();
        seen.add(id);
        if (colour && node.content.size && changed.some(([from, to]) => to > pos && from < pos + node.nodeSize)) attrs.rev = colour;
        if (attrs.id !== node.attrs.id || attrs.rev !== node.attrs.rev) tr.setNodeMarkup(pos, undefined, attrs);
      });
      return tr.docChanged ? tr : null;
    },
  });

export const ScreenplayBlock = Node.create<{ revision: () => string | null }>({
  name: 'sp',
  group: 'block',
  content: '(text | hardBreak)*',
  marks: 'comment bold italic underline',
  addOptions: () => ({ revision: () => null }),
  addAttributes() {
    return {
      id: dataAttr('id', ''),
      el: {
        default: 'action',
        parseHTML: (el: HTMLElement) => ((ELEMENTS as readonly string[]).includes(el.dataset.el ?? '') ? el.dataset.el : 'action'),
        renderHTML: (attrs) => ({ 'data-el': attrs.el }),
      },
      dual: {
        default: false,
        keepOnSplit: false,
        parseHTML: (el: HTMLElement) => el.dataset.dual === 'true',
        renderHTML: (attrs) => (attrs.dual ? { 'data-dual': 'true' } : {}),
      },
      rev: dataAttr('rev', null),
    };
  },
  parseHTML: () => [{ tag: 'div[data-el]' }, { tag: 'p' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { class: 'sp' }), 0],
  addKeyboardShortcuts() {
    const numbered = Object.fromEntries(
      ELEMENTS.flatMap((el, i) => [`Mod-${i}`, `Alt-${i}`].map((key) => [key, () => setElement(this.editor, el)])),
    );
    return {
      ...numbered,
      Enter: () => (this.editor.isEditable ? onEnter(this.editor) : false),
      'Shift-Enter': () => this.editor.commands.setHardBreak(),
      Tab: () => setElement(this.editor, NEXT_ON_TAB[currentBlock(this.editor).el]),
      'Shift-Tab': () => {
        const { el } = currentBlock(this.editor);
        return setElement(this.editor, TAB_REVERSE[el] ?? NEXT_ON_TAB[el]);
      },
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      blockPlugin(this.options.revision),
      new Plugin({
        props: {
          // "(" inside dialogue opens a parenthetical.
          handleTextInput(_view, _from, _to, text) {
            if (text !== '(' || !editor.state.selection.empty) return false;
            const { node, pos, el, $from } = currentBlock(editor);
            if (el !== 'dialogue') return false;
            if (!node.content.size) {
              const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, el: 'parenthetical' }).insertText('()', pos + 1);
              editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 2)));
              return true;
            }
            if ($from.parentOffset !== node.content.size) return false;
            insertBlock(editor, pos + node.nodeSize, 'parenthetical', '()', 1);
            return true;
          },
        },
      }),
    ];
  },
});

export interface LayoutInfo {
  sceneNumbers: Map<string, number> | null;
  contd: Set<string>;
  /** block id -> page number that starts just before it */
  pageStarts: Map<string, number>;
  /** the line being read aloud */
  reading?: string;
}
export const layoutKey = new PluginKey<LayoutInfo>('screenplayLayout');

const span = (className: string, text: string) => () => {
  const el = document.createElement('span');
  el.className = className;
  el.contentEditable = 'false';
  el.textContent = text;
  return el;
};

/** Scene numbers, (CONT'D), page breaks and empty-line hints, drawn without touching the document. */
export const ScreenplayLayout = Extension.create({
  name: 'screenplayLayout',
  addProseMirrorPlugins() {
    return [
      new Plugin<LayoutInfo>({
        key: layoutKey,
        state: {
          init: () => ({ sceneNumbers: null, contd: new Set(), pageStarts: new Map() }),
          apply: (tr, prev) => tr.getMeta(layoutKey) ?? prev,
        },
        props: {
          decorations(state) {
            const info = layoutKey.getState(state)!;
            const out: Decoration[] = [];
            state.doc.forEach((node, pos) => {
              const { id, el } = node.attrs as { id: string; el: ElementType };
              const end = pos + node.nodeSize - 1;
              const page = info.pageStarts.get(id);
              if (page) {
                out.push(
                  Decoration.widget(
                    pos,
                    () => {
                      const gap = document.createElement('div');
                      gap.className = 'page-gap';
                      gap.contentEditable = 'false';
                      gap.innerHTML = `<div class="rule" style="top:34px"></div><div class="num" style="top:68px">${page}.</div>`;
                      return gap;
                    },
                    { side: -1, key: `page-${page}-${id}` },
                  ),
                );
              }
              const number = el === 'scene' ? info.sceneNumbers?.get(id) : undefined;
              if (number) {
                out.push(Decoration.widget(pos + 1, span('scene-no l', String(number)), { side: -1, key: `nl-${id}-${number}` }));
                out.push(Decoration.widget(pos + 1, span('scene-no r', String(number)), { side: -1, key: `nr-${id}-${number}` }));
              }
              if (el === 'character' && info.contd.has(id)) out.push(Decoration.widget(end, span('contd', " (CONT'D)"), { side: 1, key: `c-${id}` }));
              if (!node.content.size) out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'empty', 'data-hint': el === 'scene' ? SCENE_PLACEHOLDER : ELEMENT_LABELS[el] }));
              if (id === info.reading) out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'reading' }));
            });
            return DecorationSet.create(state.doc, out);
          },
        },
      }),
    ];
  },
});
