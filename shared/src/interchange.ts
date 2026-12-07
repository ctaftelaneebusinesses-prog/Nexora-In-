/** Fountain export/import and Final Draft (.fdx) import. */
import { Block, ElementType, Style, newBlockId, characterName } from './screenplay';

export interface TitlePage {
  title?: string;
  /** The credit line above the author, "Written by" when empty. */
  byLine?: string;
  writtenBy?: string;
  basedOn?: string;
  contact?: string;
  draftDate?: string;
}

const HEADING = /^(INT\.?\/EXT|INT|EXT|EST|I\/E)[. ]/i;

const EMPHASIS: Record<Style['type'], string> = { b: '**', i: '*', u: '_' };

/** Writes styled ranges as Fountain emphasis. */
function emphasise(b: Block): string {
  if (!b.styles?.length) return b.text;
  let out = '';
  for (let i = 0; i <= b.text.length; i++) {
    for (const s of [...b.styles].reverse()) if (s.to === i) out += EMPHASIS[s.type];
    for (const s of b.styles) if (s.from === i && s.to > i) out += EMPHASIS[s.type];
    out += b.text[i] ?? '';
  }
  return out;
}

/** Turns Fountain emphasis back into styled ranges. */
function readEmphasis(source: string): { text: string; styles: Style[] } {
  let text = source;
  const styles: Style[] = [];
  const rules: [RegExp, number, Style['type'][]][] = [
    [/\*\*\*(?=\S)([^\n]*?\S)\*\*\*/, 3, ['b', 'i']],
    [/\*\*(?=\S)([^\n]*?\S)\*\*/, 2, ['b']],
    [/\*(?=[^\s*])([^*\n]*?[^\s*])\*/, 1, ['i']],
    [/(?<![\w])_(?=\S)([^_\n]*?\S)_(?![\w])/, 1, ['u']],
  ];
  for (const [pattern, size, types] of rules) {
    for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
      const from = m.index;
      const inner = m[1];
      const end = from + m[0].length;
      // Ranges found earlier move left by whatever markers were removed before them.
      for (const s of styles) {
        s.from -= (s.from >= end ? 2 * size : s.from > from ? size : 0);
        s.to -= (s.to >= end ? 2 * size : s.to > from ? size : 0);
      }
      text = text.slice(0, from) + inner + text.slice(end);
      for (const type of types) styles.push({ type, from, to: from + inner.length });
    }
  }
  return { text, styles };
}

export function toFountain(blocks: Block[], title: TitlePage = {}): string {
  const out: string[] = [];
  const meta: [string, string | undefined][] = [
    ['Title', title.title],
    ['Credit', title.writtenBy ? title.byLine || 'Written by' : undefined],
    ['Author', title.writtenBy],
    ['Source', title.basedOn],
    ['Draft date', title.draftDate],
    ['Contact', title.contact],
  ];
  for (const [k, v] of meta) if (v) out.push(`${k}: ${v.replace(/\n/g, '\n    ')}`);
  if (out.length) out.push('');

  blocks.forEach((b, i) => {
    const text = emphasise(b).trim();
    if (!text) return;
    const gap = () => {
      if (i > 0 && out[out.length - 1] !== '') out.push('');
    };
    switch (b.el) {
      case 'scene': {
        gap();
        const up = text.toUpperCase();
        out.push(HEADING.test(up) ? up : `.${up}`);
        break;
      }
      case 'character': {
        gap();
        const up = text.toUpperCase();
        // Names without Latin capitals (e.g. Telugu) need the forced-character marker.
        out.push(`${/[A-Z]/.test(characterName(up)) ? up : `@${up}`}${b.dual ? ' ^' : ''}`);
        break;
      }
      case 'parenthetical':
        out.push(text.startsWith('(') ? text : `(${text})`);
        break;
      case 'dialogue':
        out.push(text);
        break;
      case 'transition': {
        gap();
        const up = text.toUpperCase();
        out.push(up.endsWith('TO:') ? up : `> ${up}`);
        break;
      }
      case 'act':
        gap();
        out.push(`> **${text.toUpperCase()}** <`);
        break;
      case 'centered':
        gap();
        out.push(`> ${text} <`);
        break;
      case 'shot':
        gap();
        out.push(`!${text.toUpperCase()}`);
        break;
      default:
        gap();
        out.push(/^[A-Z0-9 .'()-]+$/.test(text) ? `!${text}` : text);
    }
  });
  return out.join('\n') + '\n';
}

export function fromFountain(source: string): { blocks: Block[]; titlePage: TitlePage } {
  const lines = source.replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '').split('\n');
  const titlePage: TitlePage = {};
  const blocks: Block[] = [];
  let i = 0;

  const keys: Record<string, keyof TitlePage> = {
    title: 'title',
    credit: 'byLine',
    author: 'writtenBy',
    authors: 'writtenBy',
    source: 'basedOn',
    contact: 'contact',
    'draft date': 'draftDate',
  };
  if (/^(title|credit|author|authors|source|contact|draft date)\s*:/i.test(lines[0] ?? '')) {
    let key: keyof TitlePage | undefined;
    for (; i < lines.length && lines[i].trim() !== ''; i++) {
      const m = lines[i].match(/^([A-Za-z ]+):\s*(.*)$/);
      if (m) {
        key = keys[m[1].trim().toLowerCase()];
        if (key) titlePage[key] = m[2].trim();
      } else if (key) {
        titlePage[key] = `${titlePage[key] ? titlePage[key] + '\n' : ''}${lines[i].trim()}`;
      }
    }
  }

  const add = (el: ElementType, source: string, dual = false) => {
    const { text, styles } = readEmphasis(source);
    // A centred "ACT ..." line is how acts are written out.
    const act = el === 'centered' && /^ACT\b/.test(text);
    blocks.push({ id: newBlockId(), el: act ? 'act' : el, text, dual, ...(!act && styles.length ? { styles } : {}) });
  };
  const isBlank = (n: number) => (lines[n] ?? '').trim() === '';

  for (; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || /^(={3,}|#|=)/.test(t) || /^\[\[.*\]\]$/.test(t)) continue;

    if (t.startsWith('.') && !t.startsWith('..')) add('scene', t.slice(1).trim().toUpperCase());
    else if (HEADING.test(t) && isBlank(i - 1)) add('scene', t.toUpperCase().replace(/\s*#[^#]+#\s*$/, ''));
    else if (t.startsWith('!')) add('action', t.slice(1));
    else if (t.startsWith('>') && t.endsWith('<')) add('centered', t.slice(1, -1).trim());
    else if (t.startsWith('>')) add('transition', t.slice(1).trim().toUpperCase());
    else if (/^[A-Z0-9 .'’]+TO:$/.test(t) && isBlank(i - 1) && isBlank(i + 1)) add('transition', t);
    else if (
      isBlank(i - 1) &&
      !isBlank(i + 1) &&
      (t.startsWith('@') || (characterName(t) !== '' && characterName(t) === characterName(t.replace(/\([^)]*\)/g, '')) && /[A-Z]/.test(t) && t.replace(/\([^)]*\)/g, '') === t.replace(/\([^)]*\)/g, '').toUpperCase()))
    ) {
      const dual = /\^$/.test(t);
      add('character', t.replace(/^@/, '').replace(/\s*\^$/, ''), dual);
      while (i + 1 < lines.length && !isBlank(i + 1)) {
        const d = lines[++i].trim();
        add(/^\(.*\)$/.test(d) ? 'parenthetical' : 'dialogue', d);
      }
    } else {
      const text = [lines[i].trimEnd()];
      while (i + 1 < lines.length && !isBlank(i + 1)) text.push(lines[++i].trimEnd());
      add('action', text.join('\n'));
    }
  }
  return { blocks, titlePage };
}

const FDX_TYPES: Record<string, ElementType> = {
  'Scene Heading': 'scene',
  Action: 'action',
  Character: 'character',
  Parenthetical: 'parenthetical',
  Dialogue: 'dialogue',
  Transition: 'transition',
  Shot: 'shot',
  'New Act': 'act',
  General: 'text',
};

const decodeXml = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

export function fromFdx(xml: string): Block[] {
  const body = xml.split(/<TitlePage[\s>]/)[0].replace(/<DualDialogue[^>]*>|<\/DualDialogue>/g, '');
  const blocks: Block[] = [];
  // Split on opening tags so nested wrapper paragraphs do not swallow their children.
  for (const chunk of body.split(/(?=<Paragraph[\s>])/).slice(1)) {
    const type = chunk.match(/^<Paragraph[^>]*\sType="([^"]+)"/)?.[1];
    if (!type) continue;
    const content = chunk.split('</Paragraph>')[0];
    const text = [...content.matchAll(/<Text(?:\s[^>]*)?>([\s\S]*?)<\/Text>/g)].map((m) => decodeXml(m[1])).join('');
    if (!text.trim()) continue;
    const centered = /Alignment="Center"/.test(chunk.slice(0, chunk.indexOf('>')));
    blocks.push({ id: newBlockId(), el: FDX_TYPES[type] ?? (centered ? 'centered' : 'action'), text: text.trim() });
  }
  return blocks;
}
