import { describe, it, expect } from 'vitest';
import {
  Block, ElementType, paginate, extractScenes, parseSceneHeading, cueLabels, formatEighths, moveScene,
  wrapText, textColumns, LINES_PER_PAGE, docFromBlocks, blocksFromDoc, resolveAccess, toFountain, fromFountain,
  fromFdx, scheduleWarnings, formatDate, formatTime, formatDateTime, stripKind, patchOf, shotSchema,
} from './index';

let n = 0;
const b = (el: ElementType, text: string, extra: Partial<Block> = {}): Block => ({ id: `b${n++}`, el, text, ...extra });
const words = (count: number) => Array.from({ length: count }, () => 'word').join(' ');

describe('permissions', () => {
  const grant = (permission: 'VIEW' | 'EDIT', canExport = false) => ({ permission, canExport });
  it('gives the owner everything', () => {
    expect(resolveAccess({ isOwner: true, memberStatus: null })).toMatchObject({ canEdit: true, canManage: true });
  });
  it('denies non-members, invited and disabled members even with a share', () => {
    for (const memberStatus of [null, 'INVITED', 'DISABLED'] as const) {
      expect(resolveAccess({ isOwner: false, memberStatus, projectShare: grant('EDIT') })).toBeNull();
    }
  });
  it('denies an active member without a share', () => {
    expect(resolveAccess({ isOwner: false, memberStatus: 'ACTIVE' })).toBeNull();
  });
  it('view cannot edit and exports only when allowed', () => {
    expect(resolveAccess({ isOwner: false, memberStatus: 'ACTIVE', projectShare: grant('VIEW') })).toMatchObject({ canEdit: false, canExport: false, canManage: false });
    expect(resolveAccess({ isOwner: false, memberStatus: 'ACTIVE', projectShare: grant('VIEW', true) })).toMatchObject({ canEdit: false, canExport: true });
  });
  it('lets a document share override the project share both ways', () => {
    const base = { isOwner: false, memberStatus: 'ACTIVE' as const };
    expect(resolveAccess({ ...base, projectShare: grant('VIEW'), documentShare: grant('EDIT') })!.canEdit).toBe(true);
    expect(resolveAccess({ ...base, projectShare: grant('EDIT'), documentShare: grant('VIEW') })!.canEdit).toBe(false);
  });
});

describe('screenplay formatter', () => {
  it('parses scene headings', () => {
    expect(parseSceneHeading("INT. RAVI'S HOUSE - NIGHT")).toEqual({ intExt: 'INT', location: "RAVI'S HOUSE", timeOfDay: 'NIGHT' });
    expect(parseSceneHeading('int./ext. car - moments later')).toEqual({ intExt: 'INT_EXT', location: 'CAR', timeOfDay: 'MOMENTS LATER' });
    expect(parseSceneHeading('I/E AUTO - DAY').intExt).toBe('INT_EXT');
    expect(parseSceneHeading('EXT. ROAD - NEAR BRIDGE - DAY')).toMatchObject({ location: 'ROAD - NEAR BRIDGE', timeOfDay: 'DAY' });
    expect(parseSceneHeading('EST. HYDERABAD')).toEqual({ intExt: 'EST', location: 'HYDERABAD', timeOfDay: '' });
  });

  it('places elements at industry indents', () => {
    const { pages } = paginate([b('scene', 'int. a - day'), b('action', 'Hello.'), b('character', 'ravi'), b('parenthetical', 'quietly'), b('dialogue', 'Hi.'), b('transition', 'cut to:')]);
    const line = (el: string) => pages[0].lines.find((l) => l.el === el)!;
    expect(line('scene').text).toBe('INT. A - DAY');
    // page-edge position = 1.5in left margin + indent
    expect(1.5 + line('character').indent).toBeCloseTo(3.7);
    expect(1.5 + line('parenthetical').indent).toBeCloseTo(3.1);
    expect(1.5 + line('dialogue').indent).toBeCloseTo(2.5);
    expect(line('parenthetical').text).toBe('(quietly)');
    expect(line('transition')).toMatchObject({ align: 'right', text: 'CUT TO:' });
  });

  it('wraps dialogue at 35 characters and action at 60 (Letter) / 57 (A4)', () => {
    const speech = paginate([b('character', 'A'), b('dialogue', words(60))]).pages[0].lines.filter((l) => l.el === 'dialogue');
    expect(Math.max(...speech.map((l) => l.text.length))).toBeLessThanOrEqual(35);
    expect(Math.max(...paginate([b('action', words(60))], 'LETTER').pages[0].lines.map((l) => l.text.length))).toBeLessThanOrEqual(60);
    expect(Math.max(...paginate([b('action', words(60))], 'A4').pages[0].lines.map((l) => l.text.length))).toBeLessThanOrEqual(57);
    expect(wrapText('x'.repeat(50), 20)).toEqual(['x'.repeat(20), 'x'.repeat(20), 'x'.repeat(10)]);
  });

  it('never exceeds 55 lines a page and keeps headings with their content', () => {
    const blocks = Array.from({ length: 60 }, (_, i) => [b('scene', `INT. ROOM ${i} - DAY`), b('action', words(25)), b('character', 'RAVI'), b('dialogue', words(20))]).flat();
    const { pages } = paginate(blocks);
    expect(pages.length).toBeGreaterThan(5);
    for (const p of pages) {
      expect(p.lines.length).toBeLessThanOrEqual(LINES_PER_PAGE);
      const last = [...p.lines].reverse().find((l) => l.el !== 'blank');
      expect(['scene', 'character']).not.toContain(last?.el);
    }
  });

  it("splits long speeches with (MORE) and (CONT'D)", () => {
    const { pages } = paginate([b('action', words(500)), b('character', 'RAVI'), b('dialogue', words(150))]);
    expect(pages.length).toBe(2);
    expect(pages[0].lines.at(-1)!.text).toBe('(MORE)');
    expect(pages[1].lines[0].text).toBe("RAVI (CONT'D)");
  });

  it("adds (CONT'D) only after interrupting action in the same scene", () => {
    const first = b('character', 'Meera');
    const again = b('character', 'MEERA');
    const nextScene = b('character', 'MEERA');
    const labels = cueLabels([b('scene', 'INT. A - DAY'), first, b('dialogue', 'x'), b('action', 'She turns.'), again, b('dialogue', 'y'), b('scene', 'INT. B - DAY'), nextScene]);
    expect(labels.get(first.id)).toBe('MEERA');
    expect(labels.get(again.id)).toBe("MEERA (CONT'D)");
    expect(labels.get(nextScene.id)).toBe('MEERA');
  });

  it('renders dual dialogue as side-by-side rows', () => {
    const { pages } = paginate([b('character', 'A'), b('dialogue', 'One'), b('character', 'B', { dual: true }), b('dialogue', 'Two')]);
    const row = pages[0].lines.find((l) => l.el === 'dual')!;
    expect(row.left!.text).toBe('A');
    expect(row.right!.text).toBe('B');
  });

  it('extracts structured scene data', () => {
    const scenes = extractScenes([b('scene', 'INT. HOUSE - NIGHT'), b('action', 'Rain.'), b('character', 'RAVI (V.O.)'), b('dialogue', 'నేను వస్తున్నాను'), b('scene', 'EXT. ROAD - DAY'), b('action', words(900))]);
    expect(scenes).toHaveLength(2);
    expect(scenes[0]).toMatchObject({ number: 1, intExt: 'INT', location: 'HOUSE', timeOfDay: 'NIGHT', characters: ['RAVI'], synopsis: 'Rain.', eighths: 1 });
    expect(scenes[1].eighths).toBeGreaterThan(8);
    expect(formatEighths(11)).toBe('1 3/8');
  });

  it('counts Telugu wider than Latin', () => {
    expect(textColumns('నేను')).toBeGreaterThan(2);
    expect(textColumns('abcd')).toBe(4);
  });

  it('reorders whole scenes', () => {
    const list = ['x', '#1', 'a', '#2', 'b', '#3'];
    expect(moveScene(list, (s) => s.startsWith('#'), 1, 0)).toEqual(['x', '#2', 'b', '#1', 'a', '#3']);
  });

  it('round-trips editor JSON', () => {
    const blocks = [b('scene', 'INT. A - DAY'), b('action', 'line one\nline two')];
    expect(blocksFromDoc(docFromBlocks(blocks)).map((x) => [x.id, x.el, x.text])).toEqual(blocks.map((x) => [x.id, x.el, x.text]));
  });

  it('round-trips Fountain', () => {
    const blocks = [b('scene', 'INT. HOUSE - DAY'), b('action', 'He waits.'), b('character', 'RAVI'), b('parenthetical', '(softly)'), b('dialogue', 'Amma?'), b('character', 'రవి'), b('dialogue', 'సరే'), b('transition', 'CUT TO:'), b('centered', 'THE END')];
    const parsed = fromFountain(toFountain(blocks, { title: 'Test', writtenBy: 'Me' }));
    expect(parsed.titlePage).toMatchObject({ title: 'Test', writtenBy: 'Me' });
    expect(parsed.blocks.map((x) => [x.el, x.text])).toEqual(blocks.map((x) => [x.el, x.text]));
  });

  it('imports Final Draft XML', () => {
    const fdx = '<FinalDraft><Content><Paragraph Type="Scene Heading"><Text>INT. A - DAY</Text></Paragraph><Paragraph Type="Character"><Text>RAVI</Text></Paragraph><Paragraph Type="Dialogue"><Text>Tom &amp; </Text><Text Style="Bold">Jerry</Text></Paragraph></Content></FinalDraft>';
    expect(fromFdx(fdx).map((x) => [x.el, x.text])).toEqual([['scene', 'INT. A - DAY'], ['character', 'RAVI'], ['dialogue', 'Tom & Jerry']]);
  });
});

describe('schedule and formats', () => {
  it('formats Indian dates in IST', () => {
    expect(formatDate('2026-12-07')).toBe('Mon, 7 Dec 2026');
    expect(formatTime('06:30')).toBe('6:30 AM');
    expect(formatDateTime('2026-12-07T01:00:00Z')).toBe('Mon, 7 Dec 2026, 6:30 AM');
  });
  it('colours strips', () => {
    expect(stripKind('EXT', 'NIGHT')).toBe('ext-night');
    expect(stripKind('INT_EXT', 'DAY')).toBe('int-day');
  });
  it('warns on double-booked actors and unavailable locations', () => {
    const cast = [{ key: 'u1', label: 'Asha' }];
    const warnings = scheduleWarnings([
      { id: 'd1', dayNumber: 1, date: '2026-12-10', location: { id: 'l', name: 'House', availability: [{ from: '2026-12-11', to: '' }] }, scenes: [{ id: 's1', sceneNumber: 1, startTime: '09:00', endTime: '11:00', cast }] },
      { id: 'd2', dayNumber: 2, date: '2026-12-10', location: null, scenes: [{ id: 's2', sceneNumber: 2, startTime: '10:00', endTime: '12:00', cast }] },
    ]);
    expect(warnings.map((w) => w.type).sort()).toEqual(['actor', 'location']);
  });
  it('patch schemas do not inject defaults', () => {
    expect(patchOf(shotSchema).parse({ lens: '35mm' })).toEqual({ lens: '35mm' });
  });
});

describe('acts and text styling', () => {
  const blocks: Block[] = [
    { id: 'x', el: 'act', text: 'ACT ONE' },
    { id: 's', el: 'scene', text: 'INT. ROOM - DAY' },
    { id: 'a', el: 'action', text: 'One bold and one slanted word.', styles: [{ type: 'b', from: 4, to: 8 }, { type: 'i', from: 17, to: 24 }] },
  ];

  it('keeps styling through the editor format and Fountain', () => {
    expect(blocksFromDoc(docFromBlocks(blocks))[2].styles).toEqual(blocks[2].styles);
    const back = fromFountain(toFountain(blocks)).blocks;
    expect(back.map((b) => b.el)).toEqual(['act', 'scene', 'action']);
    expect(back[2].text).toBe(blocks[2].text);
    expect(back[2].styles).toEqual(expect.arrayContaining(blocks[2].styles!));
  });

  it('places styled ranges on the wrapped line they belong to', () => {
    const long: Block = { id: 'l', el: 'action', text: `${'word '.repeat(20)}loud`, styles: [{ type: 'u', from: 100, to: 104 }] };
    const lines = paginate([long]).pages[0].lines;
    const marked = lines.filter((l) => l.styles);
    expect(marked).toHaveLength(1);
    expect(marked[0].text.slice(marked[0].styles![0].from, marked[0].styles![0].to)).toBe('loud');
  });

  it('does not count an act heading as part of a scene, or move it with one', () => {
    const script: Block[] = [
      { id: '1', el: 'act', text: 'ACT ONE' },
      { id: '2', el: 'scene', text: 'INT. A - DAY' },
      { id: '3', el: 'act', text: 'ACT TWO' },
      { id: '4', el: 'scene', text: 'INT. B - DAY' },
    ];
    expect(extractScenes(script).map((s) => s.number)).toEqual([1, 2]);
    const moved = moveScene(script, (b) => b.el === 'scene', 1, 0, (b) => b.el === 'act');
    expect(moved.map((b) => b.id)).toEqual(['1', '4', '3', '2']);
  });
});
