import type { Document } from '@prisma/client';
import { blocksFromDoc, paginate, PAGE_DIMENSIONS, MARGINS, PageLine, PageSize, PMNode, TitlePage } from '@nexora/shared';
import { escapeHtml as esc } from '../lib/mail';
import { htmlToPdf, fonts } from './render';

interface Settings {
  pageSize: PageSize;
  sceneNumbers: boolean;
  titlePage: TitlePage;
}

const REVISION_COLORS: Record<string, string> = {
  white: '#111111',
  blue: '#1d4ed8',
  pink: '#be185d',
  yellow: '#a16207',
  green: '#15803d',
};

// Courier New where the server has it; Courier Prime (embedded) elsewhere. Both are 10 characters per inch.
const FONT = "'Courier New','Courier Prime','Noto Sans Telugu',monospace";

function span(line: PageLine) {
  const position =
    line.align === 'right' ? 'right:0' : line.align === 'center' ? 'left:0;right:0;text-align:center' : `left:${line.indent}in`;
  const bold = line.el === 'scene' || line.el === 'act' ? 'font-weight:700;' : '';
  const underline = line.el === 'act' ? 'text-decoration:underline;' : '';
  return `<span style="${position};${bold}${underline}">${styled(line)}</span>`;
}

/** The line's text with its bold, italic and underlined ranges. */
function styled(line: PageLine): string {
  if (!line.styles?.length) return esc(line.text);
  const cuts = [...new Set([0, line.text.length, ...line.styles.flatMap((s) => [s.from, s.to])])].sort((a, b) => a - b);
  return cuts
    .slice(1)
    .map((to, i) => {
      const from = cuts[i];
      return line.styles!.filter((s) => s.from <= from && s.to >= to).reduce((html, s) => `<${s.type}>${html}</${s.type}>`, esc(line.text.slice(from, to)));
    })
    .join('');
}

function screenplayLine(line: PageLine, settings: Settings): string {
  if (line.el === 'dual') {
    const column = (l: PageLine | undefined, offset: number) => (l ? span({ ...l, indent: l.indent + offset }) : '');
    return `<div class="l">${column(line.left, 0)}${column(line.right, 3.1)}</div>`;
  }
  const number =
    settings.sceneNumbers && line.sceneNo
      ? `<span style="left:-0.8in">${line.sceneNo}</span><span style="right:-0.55in">${line.sceneNo}</span>`
      : '';
  const star = line.rev
    ? `<span style="right:-0.75in;color:${REVISION_COLORS[line.rev] ?? '#111'}">*</span>`
    : '';
  const colour = line.rev ? ` style="color:${REVISION_COLORS[line.rev] ?? '#111'}"` : '';
  return `<div class="l"${colour}>${number}${line.text ? span(line) : ''}${star}</div>`;
}

function titlePage(t: TitlePage) {
  if (!t.title) return '';
  const block = (v: string | undefined, label = '') =>
    v ? `<p>${label ? `${label}<br>` : ''}${esc(v).replace(/\n/g, '<br>')}</p>` : '';
  return `<section class="page title">
<div class="centre"><h1>${esc(t.title.toUpperCase())}</h1>${block(t.writtenBy, esc(t.byLine || 'Written by'))}${block(t.basedOn, 'Based on')}</div>
<div class="contact">${block(t.contact)}</div><div class="draft">${block(t.draftDate)}</div></section>`;
}

export async function screenplayPdf(contentJson: unknown, settings: Settings): Promise<Buffer> {
  const { width, height } = PAGE_DIMENSIONS[settings.pageSize];
  const { pages } = paginate(blocksFromDoc(contentJson), settings.pageSize);
  const css = `@page{size:${width}in ${height}in;margin:0}
*{margin:0;padding:0;box-sizing:border-box}
body{font:12pt/1 ${FONT};color:#111}
.page{width:${width}in;height:${height - 0.01}in;position:relative;overflow:hidden;break-after:page}
.page:last-child{break-after:auto}
.body{position:absolute;left:${MARGINS.left}in;right:${MARGINS.right}in;top:${MARGINS.top}in}
.l{position:relative;height:11.78pt;line-height:11.78pt}
.l span{position:absolute;top:0;white-space:pre}
.num{position:absolute;top:0.5in;right:${MARGINS.right}in}
.title .centre{position:absolute;top:3.3in;left:1.5in;right:1in;text-align:center;line-height:1.5}
.title h1{font-size:12pt;text-decoration:underline;margin-bottom:24pt}
.title p{margin-bottom:24pt}
.title .contact{position:absolute;left:1.5in;bottom:1in;line-height:1.3}
.title .draft{position:absolute;right:1in;bottom:1in}`;
  const body =
    titlePage(settings.titlePage) +
    pages
      .map(
        (p) =>
          `<section class="page">${p.number > 1 ? `<div class="num">${p.number}.</div>` : ''}<div class="body">${p.lines
            .map((l) => screenplayLine(l, settings))
            .join('')}</div></section>`,
      )
      .join('');
  return htmlToPdf(body, css);
}

/** TipTap JSON to HTML. Every text value is escaped and only known nodes are emitted. */
export function richTextHtml(node: PMNode): string {
  if (node.type === 'text') {
    let out = esc(node.text ?? '');
    for (const mark of node.marks ?? []) {
      const tag = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', code: 'code' }[mark.type];
      if (tag) out = `<${tag}>${out}</${tag}>`;
    }
    return out;
  }
  const inner = (node.content ?? []).map(richTextHtml).join('');
  const align = String(node.attrs?.textAlign ?? '');
  const style = ['center', 'right', 'justify'].includes(align) ? ` style="text-align:${align}"` : '';
  switch (node.type) {
    case 'paragraph':
      return `<p${style}>${inner || '<br>'}</p>`;
    case 'heading': {
      const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 1));
      return `<h${level}${style}>${inner}</h${level}>`;
    }
    case 'bulletList':
      return `<ul>${inner}</ul>`;
    case 'orderedList':
      return `<ol>${inner}</ol>`;
    case 'listItem':
      return `<li>${inner}</li>`;
    case 'blockquote':
      return `<blockquote>${inner}</blockquote>`;
    case 'hardBreak':
      return '<br>';
    case 'horizontalRule':
      return '<hr>';
    case 'pageBreak':
      return '<div class="break"></div>';
    default:
      return inner;
  }
}

export async function documentPdf(doc: Document, settings: Settings): Promise<Buffer> {
  if (doc.kind === 'SCREENPLAY') return screenplayPdf(doc.contentJson, settings);
  const css = `body{font:12pt/1 ${FONT};color:#111;margin:0}
p{margin:0;white-space:pre-wrap;overflow-wrap:break-word}
h1{font-size:16pt;margin:12pt 0}h2{font-size:14pt;margin:12pt 0}h3{font-size:12pt;margin:12pt 0}
ul,ol{margin:0;padding-left:0.4in}
blockquote{margin:0 0 0 0.5in;border-left:2px solid #999;padding-left:0.15in}
.break{break-after:page}`;
  return htmlToPdf(richTextHtml(doc.contentJson as unknown as PMNode), css, {
    format: settings.pageSize === 'A4' ? 'a4' : 'letter',
    margin: { top: '1in', bottom: '1in', left: '1in', right: '1in' },
    displayHeaderFooter: true,
    headerTemplate: `<style>${fonts()}</style><div style="width:100%;font:12pt 'Courier New','Courier Prime',monospace;text-align:right;padding-right:1in"><span class="pageNumber"></span>.</div>`,
    footerTemplate: '<span></span>',
  });
}
