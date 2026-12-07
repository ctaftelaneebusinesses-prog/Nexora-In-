import type { Document as DocRow } from '@prisma/client';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Header,
  LevelFormat,
  PageBreak,
  PageNumber,
  Packer,
  Paragraph,
  TextRun,
  IParagraphOptions,
} from 'docx';
import { PMNode, PageSize, PAGE_DIMENSIONS } from '@nexora/shared';

const ALIGN = {
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
} as const;

function runs(node: PMNode): TextRun[] {
  return (node.content ?? []).map((child) => {
    if (child.type === 'hardBreak') return new TextRun({ break: 1 });
    const marks = new Set((child.marks ?? []).map((m) => m.type));
    return new TextRun({
      text: child.text ?? '',
      bold: marks.has('bold'),
      italics: marks.has('italic'),
      underline: marks.has('underline') ? {} : undefined,
      strike: marks.has('strike'),
    });
  });
}

function blocks(node: PMNode, extra: IParagraphOptions = {}, listLevel = 0): Paragraph[] {
  const alignment = ALIGN[node.attrs?.textAlign as keyof typeof ALIGN];
  switch (node.type) {
    case 'paragraph':
      return [new Paragraph({ children: runs(node), alignment, ...extra })];
    case 'heading': {
      const heading = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][Number(node.attrs?.level ?? 1) - 1];
      return [new Paragraph({ children: runs(node), alignment, heading })];
    }
    case 'bulletList':
    case 'orderedList':
      return (node.content ?? []).flatMap((item) =>
        (item.content ?? []).flatMap((child) => {
          if (child.type === 'bulletList' || child.type === 'orderedList') return blocks(child, {}, listLevel + 1);
          const level = Math.min(listLevel, 2);
          return blocks(
            child,
            node.type === 'bulletList' ? { bullet: { level } } : { numbering: { reference: 'ordered', level } },
          );
        }),
      );
    case 'blockquote':
      return (node.content ?? []).flatMap((c) => blocks(c, { indent: { left: 720 } }));
    case 'pageBreak':
      return [new Paragraph({ children: [new PageBreak()] })];
    default:
      return (node.content ?? []).flatMap((c) => blocks(c, extra, listLevel));
  }
}

export async function documentDocx(doc: DocRow, pageSize: PageSize): Promise<Buffer> {
  const size = PAGE_DIMENSIONS[pageSize];
  const file = new Document({
    styles: {
      default: {
        document: { run: { font: 'Courier New', size: 24 }, paragraph: { spacing: { line: 240 } } },
      },
    },
    numbering: {
      config: [
        {
          reference: 'ordered',
          levels: [0, 1, 2].map((level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: Math.round(size.width * 1440), height: Math.round(size.height * 1440) },
            margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 },
          },
        },
        headers: {
          default: new Header({
            children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: [PageNumber.CURRENT, '.'] })] })],
          }),
        },
        children: blocks(doc.contentJson as unknown as PMNode),
      },
    ],
  });
  return Packer.toBuffer(file);
}
