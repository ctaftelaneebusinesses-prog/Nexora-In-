/** The Tools panel beside a screenplay: everything the current scene is connected to. */
import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { Camera, Columns3, Link2, MapPin, Pause, Play, Plus, Square, Volume2, X, FileInput, CornerDownRight } from 'lucide-react';
import { Block, formatDate, newBlockId, SHOT_SIZES } from '@nexora/shared';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { BeatSheetData, SceneLink } from '../lib/types';
import { Badge, useUi } from '../components/ui';
import { BEAT_HEX } from '../pages/BeatSheet';
import type { DocumentSession } from './session';

export type Tool = 'scene' | 'beats' | 'shots' | 'read';

const TOOLS: { id: Tool; label: string; icon: typeof Camera; needsProject?: boolean }[] = [
  { id: 'scene', label: 'Scene Links', icon: Link2, needsProject: true },
  { id: 'beats', label: 'Beats', icon: Columns3, needsProject: true },
  { id: 'shots', label: 'Shot List', icon: Camera, needsProject: true },
  { id: 'read', label: 'Read Through', icon: Volume2 },
];

export function ToolRail({ projectAccess, open, onOpen }: { projectAccess: boolean; open: Tool | null; onOpen: (t: Tool) => void }) {
  return (
    <nav aria-label="Tools" className="fixed bottom-12 left-2 right-2 z-20 flex overflow-hidden rounded-xl border border-line bg-panel shadow-xl lg:sticky lg:bottom-auto lg:left-auto lg:right-auto lg:top-44 lg:w-40 lg:shrink-0 lg:flex-col lg:rounded-t-3xl">
      <div className="hidden bg-[#17181b] py-3 text-center text-xs font-bold tracking-[0.2em] text-white lg:block">TOOLS</div>
      {TOOLS.filter((t) => projectAccess || !t.needsProject).map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          className={`flex flex-1 items-center justify-center gap-2 border-line px-2 py-2.5 text-xs font-semibold lg:justify-start lg:border-t lg:px-3 ${open === id ? 'bg-accent text-accent-ink' : 'hover:bg-line/60'}`}
          aria-pressed={open === id}
          onClick={() => onOpen(id)}
        >
          <Icon className="h-4 w-4 shrink-0" /> <span className="truncate">{label}</span>
        </button>
      ))}
    </nav>
  );
}

interface Props {
  tool: Tool;
  editor: Editor;
  blocks: Block[];
  currentId: string;
  documentId: string;
  projectId: string;
  canEditProject: boolean;
  session: DocumentSession;
  jumpTo: (blockId: string) => void;
  highlight: (blockId: string) => void;
  onClose: () => void;
}

/** The scene the cursor is in: the nearest heading above it. */
export function sceneAt(blocks: Block[], id: string): Block | null {
  for (let i = blocks.findIndex((b) => b.id === id); i >= 0; i--) {
    if (blocks[i].el === 'scene') return blocks[i].text.trim() ? blocks[i] : null;
    if (blocks[i].el === 'act') return null;
  }
  return null;
}

export function ToolDrawer(props: Props) {
  const title = TOOLS.find((t) => t.id === props.tool)!.label;
  return (
    <aside className="card fixed inset-x-0 bottom-9 z-30 flex max-h-[65vh] flex-col rounded-b-none lg:sticky lg:inset-auto lg:top-44 lg:z-0 lg:max-h-[calc(100vh-14rem)] lg:w-80 lg:shrink-0 lg:rounded-2xl">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="font-semibold">{title}</h2>
        <button className="tool" aria-label="Close tool" onClick={props.onClose}><X className="h-4 w-4" /></button>
      </div>
      <div className="scroll-thin overflow-y-auto p-3">
        {props.tool === 'read' ? <ReadThrough {...props} /> : props.tool === 'beats' ? <BeatsTool {...props} /> : <SceneTool {...props} />}
      </div>
    </aside>
  );
}

function useLinks(projectId: string, status: string) {
  const qc = useQueryClient();
  // A save may have added or renamed scenes.
  useEffect(() => {
    if (status === 'saved') void qc.invalidateQueries({ queryKey: ['p', projectId, 'scene-links'] });
  }, [status, projectId, qc]);
  return useQuery({ queryKey: ['p', projectId, 'scene-links'], queryFn: () => api.get<SceneLink[]>(`/projects/${projectId}/scene-links`) });
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="border-t border-line py-3 first:border-t-0 first:pt-0">
    <div className="eyebrow mb-1.5">{label}</div>
    {children}
  </div>
);

/** "Scene Links" and "Shot List". */
function SceneTool({ tool, blocks, currentId, documentId, projectId, canEditProject, session }: Props) {
  const base = `/projects/${projectId}`;
  const links = useLinks(projectId, session.status);
  const heading = sceneAt(blocks, currentId);
  const link = heading && links.data?.find((s) => s.documentId === documentId && s.blockId === heading.id);
  const refresh = [['p', projectId]];
  const addLocation = useAction((name: string) => api.post(`${base}/locations`, { name }), refresh, 'Location added');
  const addShot = useAction(
    (v: { sceneId: string; size: string; description: string }) => api.post(`${base}/shots`, v),
    refresh,
    'Shot added',
  );

  // A heading typed moments ago has no scene record until it is saved.
  useEffect(() => {
    if (heading && links.data && !link && session.canEdit) void session.save();
  }, [heading?.id, !!link, !!links.data]);

  if (!heading) return <p className="text-sm text-muted">Click inside a scene to see what is linked to it.</p>;
  if (!link) return <p className="text-sm text-muted">Saving this scene…</p>;

  const shots = (
    <>
      {link.shots.length ? (
        <ul className="space-y-1.5">
          {link.shots.map((s) => (
            <li key={s.id} className="flex gap-2 rounded-lg bg-raised px-2.5 py-1.5 text-xs">
              <b className="w-7 shrink-0">{s.shotNumber}</b>
              <span className="w-10 shrink-0 text-accent">{s.size}</span>
              <span className="min-w-0 flex-1">{s.description || <span className="text-muted">No description</span>}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted">No shots for this scene yet.</p>}
    </>
  );

  if (tool === 'shots') {
    const submit = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget;
      const f = new FormData(form);
      addShot.mutate({ sceneId: link.sceneId, size: String(f.get('size')), description: String(f.get('description')) }, { onSuccess: () => form.reset() });
    };
    return (
      <div>
        <p className="mb-2 font-script text-xs font-bold">{link.number}. {link.heading}</p>
        {shots}
        {canEditProject && (
          <form onSubmit={submit} className="mt-3 space-y-2">
            <select name="size" className="input" aria-label="Shot size" defaultValue="WS">
              {SHOT_SIZES.map((s) => <option key={s}>{s}</option>)}
            </select>
            <textarea name="description" className="input" rows={2} placeholder="What the camera sees" aria-label="Shot description" />
            <button className="btn-primary w-full" disabled={addShot.isPending}><Plus className="h-4 w-4" /> Add shot</button>
          </form>
        )}
        <Link className="mt-2 block text-center text-xs font-semibold text-accent" to={`${base}/shots`}>Open the full shot list</Link>
      </div>
    );
  }

  return (
    <div>
      <p className="mb-3 font-script text-xs font-bold">{link.number}. {link.heading}</p>
      <Row label="Location">
        {link.location ? (
          <Link to={`${base}/locations/${link.location.id}`} className="flex items-center gap-1.5 text-sm font-medium text-accent"><MapPin className="h-3.5 w-3.5" /> {link.location.name}</Link>
        ) : link.locationText && canEditProject ? (
          <button className="btn-outline w-full justify-start py-1.5 text-xs" disabled={addLocation.isPending} onClick={() => addLocation.mutate(link.locationText)}><Plus className="h-3.5 w-3.5" /> Add “{link.locationText}” to Locations</button>
        ) : <p className="text-xs text-muted">No location linked.</p>}
      </Row>
      <Row label="Cast">
        {link.cast.length ? (
          <ul className="space-y-1 text-sm">
            {link.cast.map((c) => (
              <li key={c.character} className="flex justify-between gap-2">
                <span className="font-medium">{c.character}</span>
                <Link to={`${base}/cast-crew?category=CAST`} className={c.actor ? 'text-muted hover:text-accent' : 'text-amber-500'}>{c.actor || 'Not cast'}</Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-muted">Nobody speaks in this scene.</p>}
      </Row>
      <Row label="Shoot day">
        {link.days.length ? (
          link.days.map((d) => (
            <div key={d.id} className="mb-1 flex flex-wrap items-center gap-2 text-sm">
              <Link to={`${base}/schedule`} className="font-medium text-accent">Day {d.dayNumber}</Link>
              <span className="text-muted">{d.date && formatDate(d.date)}</span>
              {d.callSheets.map((c) => <Link key={c.id} to={`${base}/call-sheets/${c.id}`}><Badge color={c.status === 'SENT' ? 'green' : 'gray'}>Call sheet v{c.version}</Badge></Link>)}
            </div>
          ))
        ) : <Link to={`${base}/schedule`} className="text-xs text-amber-500">Not scheduled</Link>}
      </Row>
      <Row label={`Shots (${link.shots.length})`}>{shots}</Row>
      <Row label={`Storyboard (${link.frames.length})`}>
        {link.frames.length ? (
          <Link to={`${base}/storyboard`} className="grid grid-cols-3 gap-1.5">
            {link.frames.map((f) => <img key={f.id} src={f.thumbUrl} alt="Storyboard frame" className="aspect-video w-full rounded object-cover" />)}
          </Link>
        ) : <Link to={`${base}/storyboard`} className="text-xs text-muted hover:text-accent">Add frames in the Storyboard</Link>}
      </Row>
      {link.beats.length > 0 && <Row label="Beats">{link.beats.map((b) => <div key={b.id} className="text-sm">{b.title}</div>)}</Row>}
    </div>
  );
}

function BeatsTool({ editor, blocks, currentId, documentId, projectId, canEditProject, session, jumpTo }: Props) {
  const base = `/projects/${projectId}`;
  const qc = useQueryClient();
  const { toast } = useUi();
  const query = useQuery({ queryKey: ['p', projectId, 'beatsheet'], queryFn: () => api.get<BeatSheetData>(`${base}/beatsheet`) });
  useEffect(() => {
    if (session.status === 'saved') void qc.invalidateQueries({ queryKey: ['p', projectId, 'beatsheet'] });
  }, [session.status, projectId, qc]);
  const heading = sceneAt(blocks, currentId);
  const refresh = [['p', projectId]];
  const create = useAction((body: unknown) => api.post(`${base}/beats`, body), refresh, 'Beat added');
  const link = useAction((v: { id: string; blockId: string }) => api.patch(`${base}/beats/${v.id}`, { documentId, blockId: v.blockId }), refresh);

  /** Writes the beat into the script after the scene the cursor is in. */
  const insert = async (beat: BeatSheetData['beats'][number]) => {
    const { doc } = editor.state;
    let at = doc.content.size;
    let passed = false;
    doc.forEach((node, pos) => {
      if (passed && at === doc.content.size && (node.attrs.el === 'scene' || node.attrs.el === 'act')) at = pos;
      if (node.attrs.id === currentId) passed = true;
    });
    const id = newBlockId();
    const title = beat.title.toUpperCase();
    const nodes = [
      { type: 'sp', attrs: { id, el: 'scene' }, content: [{ type: 'text', text: /^(INT|EXT|EST|I\/E)[./ ]/.test(title) ? title : `INT. ${title}` }] },
      ...(beat.description.trim()
        ? [{ type: 'sp', attrs: { id: newBlockId(), el: 'action' }, content: [{ type: 'text', text: beat.description.trim().replace(/\s+/g, ' ') }] }]
        : []),
    ];
    // A script that is still one empty line is replaced rather than appended to.
    const empty = doc.childCount === 1 && !doc.firstChild!.content.size;
    editor.chain().insertContentAt(empty ? { from: 0, to: doc.content.size } : at, nodes).run();
    await session.save();
    link.mutate({ id: beat.id, blockId: id }, { onSuccess: () => toast('Added to the script') });
    setTimeout(() => jumpTo(id), 100);
  };

  const beats = query.data?.beats ?? [];
  const ordered = [...beats].sort((a, b) => (a.page ?? 999) - (b.page ?? 999) || a.order - b.order);
  return (
    <div className="space-y-2">
      {canEditProject && heading && (
        <button
          className="btn-outline w-full"
          disabled={create.isPending}
          onClick={async () => {
            await session.save();
            const index = blocks.indexOf(heading);
            const action = blocks.slice(index + 1).find((b) => b.el === 'action' || b.el === 'scene');
            create.mutate({
              title: heading.text.trim().slice(0, 200),
              description: action?.el === 'action' ? action.text.slice(0, 2000) : '',
              page: query.data?.scenes.find((s) => s.documentId === documentId && s.blockId === heading.id)?.page ?? null,
              documentId,
              blockId: heading.id,
            });
          }}
        >
          <Plus className="h-4 w-4" /> Beat from this scene
        </button>
      )}
      {ordered.map((b) => {
        const here = b.scene?.documentId === documentId;
        return (
          <div key={b.id} className="rounded-lg border border-l-4 border-line bg-raised p-2.5" style={{ borderLeftColor: BEAT_HEX[b.color] }}>
            <div className="flex justify-between gap-2">
              <div className="text-sm font-semibold">{b.title}</div>
              <span className="shrink-0 text-[11px] text-muted">{b.page ? `p. ${b.page}` : 'unassigned'}</span>
            </div>
            {b.description && <p className="mt-0.5 line-clamp-3 text-xs text-muted">{b.description}</p>}
            {here ? (
              <button className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-green-500" onClick={() => jumpTo(b.scene!.blockId)}><CornerDownRight className="h-3.5 w-3.5" /> Go to scene {b.scene!.number}</button>
            ) : b.scene ? (
              <span className="mt-1.5 block text-xs text-muted">In another script (scene {b.scene.number})</span>
            ) : session.canEdit && canEditProject ? (
              <button className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-accent" onClick={() => void insert(b)}><FileInput className="h-3.5 w-3.5" /> Add to script</button>
            ) : null}
          </div>
        );
      })}
      {query.data && !beats.length && <p className="text-sm text-muted">No beats yet.</p>}
      <Link className="block pt-1 text-center text-xs font-semibold text-accent" to={`${base}/beats`}>Open the beat sheet</Link>
    </div>
  );
}

const spoken = (b: Block) =>
  b.el === 'scene' ? b.text.replace(/INT\.\/EXT\.|I\/E\.?/i, 'Interior and exterior').replace(/INT\./i, 'Interior').replace(/EXT\./i, 'Exterior') : b.text.replace(/[()]/g, '');

/** Reads the script aloud with the browser's built-in voices. */
function ReadThrough({ blocks, currentId, highlight }: Props) {
  const [state, setState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [rate, setRate] = useState(1);
  const run = useRef(0);
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;

  const stop = () => {
    run.current++;
    synth?.cancel();
    highlight('');
    setState('idle');
  };
  useEffect(() => stop, []);

  const play = (from: number) => {
    stop();
    const mine = run.current;
    const next = (i: number) => {
      if (run.current !== mine) return;
      const block = blocks[i];
      if (!block) return stop();
      if (!block.text.trim()) return next(i + 1);
      const u = new SpeechSynthesisUtterance(spoken(block));
      u.lang = /[ఀ-౿]/.test(block.text) ? 'te-IN' : 'en-IN';
      u.rate = rate;
      // Character names sit a little lower, so speakers are easy to follow.
      u.pitch = block.el === 'character' ? 0.8 : 1;
      u.onstart = () => highlight(block.id);
      u.onend = () => next(i + 1);
      synth!.speak(u);
    };
    setState('playing');
    next(from);
  };

  if (!synth) return <p className="text-sm text-muted">This browser cannot read aloud.</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Hear the script spoken by your device's voices. Telugu lines need a Telugu voice installed.</p>
      <div className="flex gap-2">
        {state === 'playing' ? (
          <button className="btn-primary flex-1" onClick={() => { synth.pause(); setState('paused'); }}><Pause className="h-4 w-4" /> Pause</button>
        ) : state === 'paused' ? (
          <button className="btn-primary flex-1" onClick={() => { synth.resume(); setState('playing'); }}><Play className="h-4 w-4" /> Resume</button>
        ) : (
          <button className="btn-primary flex-1" onClick={() => play(0)}><Play className="h-4 w-4" /> From the top</button>
        )}
        <button className="btn-outline" aria-label="Stop" disabled={state === 'idle'} onClick={stop}><Square className="h-4 w-4" /></button>
      </div>
      <button className="btn-outline w-full" onClick={() => play(Math.max(0, blocks.findIndex((b) => b.id === currentId)))}>Start from the cursor</button>
      <label className="flex items-center gap-2 text-xs text-muted">
        Speed
        <input type="range" min={0.7} max={1.5} step={0.1} value={rate} onChange={(e) => setRate(Number(e.target.value))} className="flex-1" />
        {rate.toFixed(1)}×
      </label>
    </div>
  );
}
