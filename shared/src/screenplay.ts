/** Screenplay model, scene extraction and industry-format pagination. Used by the editor, the API and the PDF export. */

/** Order matters: the position of an element is its Ctrl+number shortcut. */
export const ELEMENTS = [
  'act',
  'scene',
  'action',
  'character',
  'dialogue',
  'parenthetical',
  'transition',
  'shot',
  'text',
  'centered',
] as const;
export type ElementType = (typeof ELEMENTS)[number];

export const ELEMENT_LABELS: Record<ElementType, string> = {
  act: 'Act',
  scene: 'Scene Heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
  shot: 'Shot',
  text: 'Text',
  centered: 'Centered Text',
};

export const UPPERCASE_ELEMENTS: ElementType[] = ['act', 'scene', 'character', 'transition', 'shot'];

export const SCENE_PREFIXES = ['INT.', 'EXT.', 'I/E.', 'INT./EXT.', 'EST.'];
export const SCENE_PLACEHOLDER = 'INT./EXT. PLACE - TIME OF DAY';
export const TIMES_OF_DAY = [
  'DAY',
  'NIGHT',
  'MORNING',
  'AFTERNOON',
  'EVENING',
  'CONTINUOUS',
  'LATER',
  'MOMENTS LATER',
];
export const TRANSITIONS = ['CUT TO:', 'FADE IN:', 'FADE OUT.', 'DISSOLVE TO:', 'SMASH CUT TO:', 'MATCH CUT TO:'];

/** What Enter creates after each element. */
export const NEXT_ON_ENTER: Record<ElementType, ElementType> = {
  scene: 'action',
  action: 'action',
  character: 'dialogue',
  parenthetical: 'dialogue',
  dialogue: 'character',
  transition: 'scene',
  shot: 'action',
  act: 'scene',
  text: 'text',
  centered: 'action',
};

/** What Tab turns the current element into. */
export const NEXT_ON_TAB: Record<ElementType, ElementType> = {
  action: 'character',
  character: 'transition',
  transition: 'scene',
  scene: 'action',
  dialogue: 'parenthetical',
  parenthetical: 'dialogue',
  shot: 'action',
  act: 'scene',
  text: 'action',
  centered: 'action',
};

/** Bold, italic or underline over a range of a block's text. */
export interface Style {
  from: number;
  to: number;
  type: 'b' | 'i' | 'u';
}

export interface Block {
  id: string;
  el: ElementType;
  text: string;
  /** On a character cue: this speech sits beside the previous one. */
  dual?: boolean;
  /** Revision colour name when the line was changed in revision mode. */
  rev?: string | null;
  styles?: Style[];
}

export type IntExt = 'INT' | 'EXT' | 'INT_EXT' | 'EST';

export interface ParsedHeading {
  intExt: IntExt;
  location: string;
  timeOfDay: string;
}

export function parseSceneHeading(text: string): ParsedHeading {
  const raw = text.trim().toUpperCase();
  const m = raw.match(/^(INT\.?\s*\/\s*EXT\.?|EXT\.?\s*\/\s*INT\.?|I\s*\/\s*E\.?|INT\.|EXT\.|EST\.|INT\b|EXT\b|EST\b)\s*(.*)$/);
  let intExt: IntExt = 'INT';
  let rest = raw;
  if (m) {
    const p = m[1].replace(/[\s.]/g, '');
    intExt = p.includes('/') ? 'INT_EXT' : (p as IntExt);
    rest = m[2];
  }
  const parts = rest.split(/\s+[-–—]\s+/);
  const timeOfDay = parts.length > 1 ? parts.pop()!.trim() : '';
  return { intExt, location: parts.join(' - ').trim(), timeOfDay };
}

/** "RAVI (V.O.) (CONT'D)" -> "RAVI" */
export function characterName(cue: string): string {
  return cue.replace(/\([^)]*\)/g, '').replace(/\^$/, '').trim().toUpperCase();
}

/** Adds (CONT'D) when the same character speaks again after action in the same scene. */
export function cueLabels(blocks: Block[]): Map<string, string> {
  const labels = new Map<string, string>();
  let last = '';
  let interrupted = false;
  for (const b of blocks) {
    if (b.el === 'scene' || b.el === 'act') {
      last = '';
      interrupted = false;
    } else if (b.el === 'action' || b.el === 'shot') {
      if (b.text.trim()) interrupted = true;
    } else if (b.el === 'character') {
      const name = characterName(b.text);
      let label = b.text.trim().toUpperCase();
      if (name && name === last && interrupted && !b.dual && !/\(CONT['’]D\)/.test(label)) label += " (CONT'D)";
      labels.set(b.id, label);
      last = name;
      interrupted = false;
    }
  }
  return labels;
}

// ---------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------

export type PageSize = 'LETTER' | 'A4';
export const PAGE_DIMENSIONS: Record<PageSize, { width: number; height: number }> = {
  LETTER: { width: 8.5, height: 11 },
  A4: { width: 8.27, height: 11.69 },
};
export const MARGINS = { left: 1.5, right: 1, top: 1, bottom: 1 };
export const LINES_PER_PAGE = 55;
const CPI = 10; // Courier 12pt = 10 characters per inch

/** Left indent from the text margin (inches) and wrap width (characters; 0 = full width). */
const LAYOUT: Record<ElementType, { indent: number; cols: number }> = {
  act: { indent: 0, cols: 0 },
  text: { indent: 0, cols: 0 },
  scene: { indent: 0, cols: 0 },
  action: { indent: 0, cols: 0 },
  shot: { indent: 0, cols: 0 },
  character: { indent: 2.2, cols: 0 },
  parenthetical: { indent: 1.6, cols: 20 },
  dialogue: { indent: 1.0, cols: 35 },
  transition: { indent: 0, cols: 0 },
  centered: { indent: 0, cols: 0 },
};
const DUAL_LAYOUT: Partial<Record<ElementType, { indent: number; cols: number }>> = {
  character: { indent: 0.7, cols: 20 },
  parenthetical: { indent: 0.3, cols: 22 },
  dialogue: { indent: 0, cols: 28 },
};

const TELUGU = /[ఀ-౿]/;
const segmenter = new Intl.Segmenter('te', { granularity: 'grapheme' });

/** Width of a string in Courier columns. Telugu clusters fall back to a wider proportional font. */
export function textColumns(s: string): number {
  if (!TELUGU.test(s)) return s.length;
  let w = 0;
  for (const { segment } of segmenter.segment(s)) w += TELUGU.test(segment) ? 1.7 : 1;
  return w;
}

export function wrapText(text: string, cols: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/(?<= )/)) {
      if (textColumns((line + word).trimEnd()) <= cols) {
        line += word;
        continue;
      }
      if (line.trim()) out.push(line.trimEnd());
      line = word;
      while (textColumns(line.trimEnd()) > cols) {
        const graphemes = [...segmenter.segment(line)].map((g) => g.segment);
        let n = graphemes.length;
        while (n > 1 && textColumns(graphemes.slice(0, n).join('')) > cols) n--;
        out.push(graphemes.slice(0, n).join(''));
        line = graphemes.slice(n).join('');
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export interface PageLine {
  text: string;
  el: ElementType | 'blank' | 'more' | 'dual';
  /** inches from the text margin */
  indent: number;
  align: 'left' | 'right' | 'center';
  blockId?: string;
  sceneNo?: number;
  rev?: string | null;
  /** Ranges relative to this line's text. */
  styles?: Style[];
  /** Set when el === 'dual'. */
  left?: PageLine;
  right?: PageLine;
}

export interface Page {
  number: number;
  lines: PageLine[];
}

export interface Pagination {
  pages: Page[];
  /** Lines used by each scene (keyed by heading block id). */
  sceneLines: Map<string, number>;
}

interface Unit {
  kind: 'scene' | 'speech' | 'dual' | 'action' | 'solid';
  space: number;
  lines: PageLine[];
  sceneId?: string;
  cue?: PageLine;
}

const blank = (): PageLine => ({ text: '', el: 'blank', indent: 0, align: 'left' });

/** `offset` is how many characters were added in front of the block's own text before wrapping. */
function blockLines(b: Block, text: string, fullCols: number, dual = false, offset = 0): PageLine[] {
  const layout = (dual && DUAL_LAYOUT[b.el]) || LAYOUT[b.el];
  let cols = layout.cols || Math.floor(fullCols - layout.indent * CPI);
  const centred = b.el === 'centered' || b.el === 'act';
  if (b.el === 'transition' || centred) cols = fullCols;
  const align = b.el === 'transition' ? 'right' : centred ? 'center' : 'left';
  let cursor = 0;
  return wrapText(text, cols).map((t) => {
    const at = Math.max(cursor, text.indexOf(t, cursor));
    cursor = at + t.length;
    const styles = b.styles
      ?.map((s) => ({ type: s.type, from: Math.max(0, s.from + offset - at), to: Math.min(t.length, s.to + offset - at) }))
      .filter((s) => s.to > s.from);
    return { text: t, el: b.el, indent: layout.indent, align, blockId: b.id, rev: b.rev, ...(styles?.length ? { styles } : {}) };
  });
}

function buildUnits(blocks: Block[], fullCols: number): Unit[] {
  const labels = cueLabels(blocks);
  const units: Unit[] = [];
  let sceneId: string | undefined;
  let sceneNo = 0;
  let i = 0;

  const readSpeech = (dual: boolean): PageLine[] => {
    const cue = blocks[i++];
    const lines = blockLines(cue, labels.get(cue.id) ?? cue.text.toUpperCase(), fullCols, dual);
    while (i < blocks.length && (blocks[i].el === 'dialogue' || blocks[i].el === 'parenthetical')) {
      const b = blocks[i++];
      const wrap = b.el === 'parenthetical' && b.text && !b.text.startsWith('(');
      lines.push(...blockLines(b, wrap ? `(${b.text})` : b.text, fullCols, dual, wrap ? 1 : 0));
    }
    return lines;
  };

  while (i < blocks.length) {
    const b = blocks[i];
    if (b.el === 'character') {
      const isDualPair = (() => {
        let j = i + 1;
        while (j < blocks.length && (blocks[j].el === 'dialogue' || blocks[j].el === 'parenthetical')) j++;
        return j < blocks.length && blocks[j].el === 'character' && blocks[j].dual === true;
      })();
      if (isDualPair) {
        const left = readSpeech(true);
        const right = readSpeech(true);
        const rows: PageLine[] = [];
        for (let k = 0; k < Math.max(left.length, right.length); k++) {
          rows.push({ text: '', el: 'dual', indent: 0, align: 'left', left: left[k], right: right[k] });
        }
        units.push({ kind: 'dual', space: 1, lines: rows, sceneId });
      } else {
        const lines = readSpeech(false);
        units.push({ kind: 'speech', space: 1, lines, cue: lines[0], sceneId });
      }
      continue;
    }
    i++;
    const upper = UPPERCASE_ELEMENTS.includes(b.el);
    const lines = blockLines(b, upper ? b.text.toUpperCase() : b.text, fullCols);
    if (b.el === 'act') {
      sceneId = undefined;
      units.push({ kind: 'scene', space: 2, lines });
    } else if (b.el === 'scene') {
      sceneId = b.id;
      if (b.text.trim()) lines[0].sceneNo = ++sceneNo;
      units.push({ kind: 'scene', space: 2, lines, sceneId });
    } else {
      const kind = b.el === 'action' ? 'action' : 'solid';
      const space = b.el === 'dialogue' || b.el === 'parenthetical' ? 0 : 1;
      units.push({ kind, space, lines, sceneId });
    }
  }
  return units;
}

export function paginate(blocks: Block[], pageSize: PageSize = 'LETTER'): Pagination {
  const fullCols = Math.floor((PAGE_DIMENSIONS[pageSize].width - MARGINS.left - MARGINS.right) * CPI);
  const units = buildUnits(blocks, fullCols);
  const pages: Page[] = [{ number: 1, lines: [] }];
  const sceneLines = new Map<string, number>();
  let page = pages[0];

  const newPage = () => {
    page = { number: pages.length + 1, lines: [] };
    pages.push(page);
  };
  const push = (unit: Unit, ...lines: PageLine[]) => {
    page.lines.push(...lines);
    if (unit.sceneId) sceneLines.set(unit.sceneId, (sceneLines.get(unit.sceneId) ?? 0) + lines.length);
  };

  for (let u = 0; u < units.length; u++) {
    const unit = units[u];
    let lines = unit.lines;
    const spaceNow = () => (page.lines.length ? unit.space : 0);
    const room = () => LINES_PER_PAGE - page.lines.length - spaceNow();

    if (unit.kind === 'scene') {
      // Never leave a heading stranded at the foot of a page.
      const next = units[u + 1];
      const follow = next ? next.space + Math.min(next.lines.length, next.kind === 'speech' ? 3 : 2) : 0;
      if (page.lines.length && lines.length + follow > room()) newPage();
    } else if (unit.kind === 'speech') {
      while (lines.length > room()) {
        // Cue + at least two lines here + (MORE), and at least two lines carried over.
        let take = Math.min(room() - 1, lines.length - 2);
        while (take > 2 && (lines[take - 1].el !== 'dialogue' || lines[take].el !== 'dialogue')) take--;
        if (take >= 3 && lines[take - 1].el === 'dialogue') {
          const cue = unit.cue!;
          for (let s = spaceNow(); s > 0; s--) push(unit, blank());
          push(unit, ...lines.slice(0, take));
          push(unit, { text: '(MORE)', el: 'more', indent: cue.indent, align: 'left' });
          newPage();
          const contd = /\(CONT['’]D\)/.test(cue.text) ? cue.text : `${cue.text} (CONT'D)`;
          lines = [{ ...cue, text: contd }, ...lines.slice(take)];
        } else if (page.lines.length) {
          newPage();
        } else {
          break;
        }
      }
    } else if (unit.kind === 'action') {
      while (lines.length > room()) {
        const take = Math.min(room(), lines.length - 2);
        if (take >= 2) {
          for (let s = spaceNow(); s > 0; s--) push(unit, blank());
          push(unit, ...lines.slice(0, take));
          lines = lines.slice(take);
          newPage();
        } else if (page.lines.length) {
          newPage();
        } else {
          break;
        }
      }
    } else if (page.lines.length && lines.length > room()) {
      newPage();
    }

    for (let s = spaceNow(); s > 0; s--) push(unit, blank());
    for (const line of lines) {
      if (page.lines.length >= LINES_PER_PAGE) newPage();
      push(unit, line);
    }
  }
  return { pages, sceneLines };
}

// ---------------------------------------------------------------------------
// Scene extraction
// ---------------------------------------------------------------------------

export interface ExtractedScene extends ParsedHeading {
  blockId: string;
  number: number;
  heading: string;
  synopsis: string;
  /** Page length in eighths of a page. */
  eighths: number;
  characters: string[];
}

export function extractScenes(blocks: Block[], pageSize: PageSize = 'LETTER'): ExtractedScene[] {
  const { sceneLines } = paginate(blocks, pageSize);
  const scenes: ExtractedScene[] = [];
  let current: ExtractedScene | null = null;
  for (const b of blocks) {
    if (b.el === 'act') {
      current = null;
    } else if (b.el === 'scene') {
      if (!b.text.trim()) {
        current = null;
        continue;
      }
      current = {
        ...parseSceneHeading(b.text),
        blockId: b.id,
        number: scenes.length + 1,
        heading: b.text.trim().toUpperCase(),
        synopsis: '',
        eighths: Math.max(1, Math.round(((sceneLines.get(b.id) ?? 1) / LINES_PER_PAGE) * 8)),
        characters: [],
      };
      scenes.push(current);
    } else if (current && b.el === 'character') {
      const name = characterName(b.text);
      if (name && !current.characters.includes(name)) current.characters.push(name);
    } else if (current && b.el === 'action' && !current.synopsis) {
      current.synopsis = b.text.trim().slice(0, 200);
    }
  }
  return scenes;
}

export function formatEighths(eighths: number): string {
  const whole = Math.floor(eighths / 8);
  const rest = eighths % 8;
  if (!whole) return `${rest}/8`;
  return rest ? `${whole} ${rest}/8` : String(whole);
}

/** Move a whole scene (heading and everything under it) to a new position among the scenes. */
export function moveScene<T>(blocks: T[], isHeading: (b: T) => boolean, from: number, to: number, isAct: (b: T) => boolean = () => false): T[] {
  const preamble: T[] = [];
  const chunks: T[][] = [];
  // Act headings belong to their place in the script, not to the scene next to them.
  const acts: T[][] = [];
  let pending: T[] = [];
  for (const b of blocks) {
    if (isAct(b)) pending.push(b);
    else if (isHeading(b)) {
      acts.push(pending);
      pending = [];
      chunks.push([b]);
    } else if (pending.length) pending.push(b);
    else if (chunks.length) chunks[chunks.length - 1].push(b);
    else preamble.push(b);
  }
  if (from < 0 || from >= chunks.length || to < 0 || to >= chunks.length) return blocks;
  const [moved] = chunks.splice(from, 1);
  chunks.splice(to, 0, moved);
  return [...preamble, ...chunks.flatMap((chunk, i) => [...acts[i], ...chunk]), ...pending];
}

// ---------------------------------------------------------------------------
// TipTap JSON <-> Block[]
// ---------------------------------------------------------------------------

export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

export function nodeText(node: PMNode): string {
  if (node.type === 'hardBreak') return '\n';
  return node.text ?? (node.content ?? []).map(nodeText).join('');
}

const MARK_TYPES: Record<string, Style['type']> = { bold: 'b', italic: 'i', underline: 'u' };
export const STYLE_MARKS: Record<Style['type'], string> = { b: 'bold', i: 'italic', u: 'underline' };

function nodeStyles(node: PMNode): Style[] {
  const styles: Style[] = [];
  let at = 0;
  for (const child of node.content ?? []) {
    const length = nodeText(child).length;
    for (const mark of child.marks ?? []) {
      const type = MARK_TYPES[mark.type];
      if (!type) continue;
      const previous = styles.find((s) => s.type === type && s.to === at);
      if (previous) previous.to += length;
      else styles.push({ type, from: at, to: at + length });
    }
    at += length;
  }
  return styles;
}

export function blocksFromDoc(doc: unknown): Block[] {
  const content = (doc as PMNode | null)?.content ?? [];
  return content
    .filter((n) => n.type === 'sp')
    .map((n, i) => {
      const styles = nodeStyles(n);
      return {
        id: String(n.attrs?.id ?? `b${i}`),
        el: (ELEMENTS as readonly string[]).includes(String(n.attrs?.el)) ? (n.attrs!.el as ElementType) : 'action',
        text: nodeText(n),
        dual: Boolean(n.attrs?.dual),
        rev: (n.attrs?.rev as string | null) ?? null,
        ...(styles.length ? { styles } : {}),
      };
    });
}

/** A block's text as TipTap nodes, split wherever the styling changes. */
function textNodes(text: string, styles: Style[] = []): PMNode[] {
  const cuts = new Set([0, text.length]);
  for (const s of styles) cuts.add(Math.min(s.from, text.length)).add(Math.min(s.to, text.length));
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) cuts.add(i).add(i + 1);
  const points = [...cuts].sort((a, b) => a - b);
  return points.slice(1).map((to, i) => {
    const from = points[i];
    const piece = text.slice(from, to);
    if (piece === '\n') return { type: 'hardBreak' };
    const marks = styles.filter((s) => s.from <= from && s.to >= to).map((s) => ({ type: STYLE_MARKS[s.type] }));
    return { type: 'text', text: piece, ...(marks.length ? { marks } : {}) };
  });
}

export const newBlockId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function docFromBlocks(blocks: Block[]): PMNode {
  const list = blocks.length ? blocks : [{ id: newBlockId(), el: 'scene' as const, text: '' }];
  return {
    type: 'doc',
    content: list.map((b) => ({
      type: 'sp',
      attrs: { id: b.id, el: b.el, dual: !!b.dual, rev: b.rev ?? null },
      ...(b.text ? { content: textNodes(b.text, b.styles) } : {}),
    })),
  };
}
