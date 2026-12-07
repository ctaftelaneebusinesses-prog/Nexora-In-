import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import { DndContext, DragEndEvent, PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, closestCenter } from '@dnd-kit/core';
import { SortableContext, useSortable, rectSortingStrategy, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Images, Upload, Play, Pause, X, ChevronLeft, ChevronRight, Copy, Trash2, RefreshCw, GripVertical, Download, LayoutGrid, List } from 'lucide-react';
import { SHOT_ANGLES, SHOT_MOVEMENTS, SHOT_SIZES } from '@nexora/shared';
import { api, download, uploadFiles } from '../lib/api';
import { useAction, useDraft } from '../lib/hooks';
import type { Frame, Scene, Shot } from '../lib/types';
import { EmptyState, ErrorBox, Field, PageHeader, SaveIndicator, Spinner, useUi } from '../components/ui';
import { useProject } from './Project';

const IMAGE_TYPES = { 'image/jpeg': [], 'image/png': [], 'image/webp': [], 'image/heic': ['.heic', '.heif'] };
const COLUMNS = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' } as const;

function FrameCard({ frame, number, list, selected, canEdit, onSelect }: { frame: Frame; number: number; list: boolean; selected: boolean; canEdit: boolean; onSelect: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: frame.id, disabled: !canEdit });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`card overflow-hidden ${selected ? 'ring-2 ring-accent' : ''} ${isDragging ? 'z-10 opacity-80 shadow-2xl' : ''}`}
    >
      <button className={`block w-full text-left ${list ? 'sm:grid sm:grid-cols-[18rem_1fr]' : ''}`} onClick={onSelect}>
        <div className="aspect-video self-start bg-black">
          <img src={frame.thumbUrl} alt={`Frame ${number}`} className="h-full w-full object-contain" loading="lazy" draggable={false} />
        </div>
        <div className="min-w-0 p-2">
          <div className="text-xs font-semibold">
            #{number}{frame.scene && ` · Scene ${frame.scene.number}`}{frame.shot && ` · ${frame.shot.shotNumber}`} · {frame.durationSec}s
          </div>
          <p className={`text-sm ${list ? 'whitespace-pre-wrap' : 'line-clamp-2'} ${frame.description ? '' : 'text-muted'}`}>{frame.description || 'Add a description'}</p>
          {list && (
            <dl className="mt-1 text-sm">
              {([['Dialogue / VO', frame.dialogue], ['Camera', [frame.cameraSize, frame.cameraAngle, frame.cameraMovement].filter(Boolean).join(', ')], ['Sound', frame.soundCue], ['Notes', frame.notes]] as const)
                .filter(([, v]) => v)
                .map(([k, v]) => <div key={k}><dt className="inline font-medium">{k}: </dt><dd className="inline whitespace-pre-wrap">{v}</dd></div>)}
            </dl>
          )}
        </div>
      </button>
      {canEdit && (
        <button className="flex w-full cursor-grab touch-none justify-center border-t border-line py-0.5 text-muted" {...attributes} {...listeners} aria-label={`Move frame ${number}`}>
          <GripVertical className="h-3.5 w-3.5 rotate-90" />
        </button>
      )}
    </li>
  );
}

function SidePanel({ frame, number, base, projectId, canEdit, onClose }: { frame: Frame; number: number; base: string; projectId: string; canEdit: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { confirm, toast } = useUi();
  const key = ['p', projectId, 'frames'];
  const url = `${base}/frames/${frame.id}`;
  const scenes = useQuery({ queryKey: ['p', projectId, 'scenes'], queryFn: () => api.get<Scene[]>(`${base}/scenes`) });
  const shots = useQuery({ queryKey: ['p', projectId, 'shots'], queryFn: () => api.get<Shot[]>(`${base}/shots`) });
  const form = useDraft(frame, async (f) => {
    const { sceneId, shotId, description, dialogue, cameraSize, cameraAngle, cameraMovement, durationSec, notes, soundCue } = f;
    await api.patch(url, { sceneId, shotId, description, dialogue, cameraSize, cameraAngle, cameraMovement, durationSec: Math.max(0.5, durationSec || 3), notes, soundCue });
    await qc.invalidateQueries({ queryKey: ['p', projectId] });
  });
  const d = form.draft!;
  const duplicate = useAction(() => api.post(`${url}/duplicate`), [key], 'Frame duplicated');
  const remove = useAction(() => api.del(url), [key]);
  const replace = useAction((file: File) => {
    const body = new FormData();
    body.append('image', file);
    return uploadFiles(`${url}/replace`, body);
  }, [key], 'Image replaced');

  const area = (k: 'description' | 'dialogue' | 'notes' | 'soundCue', label: string, rows = 2) => (
    <Field label={label}><textarea className="input" rows={rows} disabled={!canEdit} value={d[k]} onChange={(e) => form.update({ [k]: e.target.value })} /></Field>
  );
  const camera = (k: 'cameraSize' | 'cameraAngle' | 'cameraMovement', options: string[], label: string) => (
    <Field label={label}>
      <select className="input" disabled={!canEdit} value={d[k]} onChange={(e) => form.update({ [k]: e.target.value })}>
        <option value="">-</option>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
    </Field>
  );

  return (
    <aside className="card fixed inset-0 z-40 overflow-y-auto rounded-none p-4 sm:left-auto sm:w-96 lg:sticky lg:top-16 lg:z-0 lg:max-h-[calc(100vh-5rem)] lg:w-96 lg:shrink-0 lg:rounded-xl">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="flex-1 font-semibold">Frame {number}</h2>
        {canEdit && <SaveIndicator status={form.status} />}
        <button className="tool" aria-label="Close frame" onClick={onClose}><X className="h-4 w-4" /></button>
      </div>
      <img src={frame.imageUrl} alt={`Frame ${number}`} className="mb-3 aspect-video w-full rounded-lg bg-black object-contain" />
      {canEdit && (
        <div className="mb-3 flex flex-wrap gap-1">
          <label className="btn-outline cursor-pointer py-1">
            <RefreshCw className="h-3.5 w-3.5" /> {replace.isPending ? 'Uploading…' : 'Replace'}
            <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,.heic,.heif" onChange={(e) => e.target.files?.[0] && replace.mutate(e.target.files[0])} />
          </label>
          <button className="btn-outline py-1" onClick={async () => { await form.flush(); duplicate.mutate(); }}><Copy className="h-3.5 w-3.5" /> Duplicate</button>
          <button className="btn-ghost py-1 text-red-600" onClick={async () => { if (await confirm({ title: `Delete frame ${number}?`, message: 'The image and its text are removed.' })) remove.mutate(undefined, { onSuccess: onClose, onError: (e) => toast(e.message, 'error') }); }}><Trash2 className="h-3.5 w-3.5" /> Delete</button>
        </div>
      )}
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Scene">
            <select className="input" disabled={!canEdit} value={d.sceneId ?? ''} onChange={(e) => form.update({ sceneId: e.target.value || null })}>
              <option value="">-</option>
              {scenes.data?.map((s) => <option key={s.id} value={s.id}>{s.number}. {s.heading}</option>)}
            </select>
          </Field>
          <Field label="Shot (from shot list)">
            <select className="input" disabled={!canEdit} value={d.shotId ?? ''} onChange={(e) => form.update({ shotId: e.target.value || null })}>
              <option value="">-</option>
              {shots.data?.filter((s) => !d.sceneId || s.sceneId === d.sceneId || s.id === d.shotId).map((s) => <option key={s.id} value={s.id}>{s.shotNumber} {s.size}</option>)}
            </select>
          </Field>
        </div>
        {area('description', 'Description / action', 3)}
        {area('dialogue', 'Dialogue / VO')}
        <div className="grid grid-cols-3 gap-2">
          {camera('cameraSize', SHOT_SIZES, 'Size')}
          {camera('cameraAngle', SHOT_ANGLES, 'Angle')}
          {camera('cameraMovement', SHOT_MOVEMENTS, 'Movement')}
        </div>
        <Field label="Duration (seconds)"><input type="number" min={0.5} max={600} step={0.5} className="input" disabled={!canEdit} value={d.durationSec || ''} onChange={(e) => form.update({ durationSec: Math.min(600, Number(e.target.value)) })} /></Field>
        {area('soundCue', 'Sound / music cue')}
        {area('notes', 'Notes / transitions')}
      </div>
    </aside>
  );
}

function Slideshow({ frames, start, onClose }: { frames: Frame[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(start);
  const [playing, setPlaying] = useState(true);
  const frame = frames[Math.min(index, frames.length - 1)];
  const go = (n: number) => setIndex((i) => Math.max(0, Math.min(frames.length - 1, i + n)));

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => (index < frames.length - 1 ? setIndex(index + 1) : setPlaying(false)), frame.durationSec * 1000);
    return () => clearTimeout(timer);
  }, [index, playing, frame.durationSec, frames.length]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') onClose();
      else if (e.key === ' ') setPlaying((p) => !p);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const total = frames.reduce((n, f) => n + f.durationSec, 0);
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" aria-label="Storyboard presentation">
      <div className="flex items-center gap-3 px-4 py-2 text-sm">
        <span>Frame {index + 1} / {frames.length}{frame.scene && ` · Scene ${frame.scene.number}`}{frame.shot && ` · Shot ${frame.shot.shotNumber}`}</span>
        <span className="text-white/50">Total {Math.round(total)}s</span>
        <button className="ml-auto rounded p-2 hover:bg-white/10" aria-label="Close presentation" onClick={onClose}><X className="h-5 w-5" /></button>
      </div>
      <div className="relative min-h-0 flex-1">
        <img src={frame.imageUrl} alt="" className="absolute inset-0 h-full w-full object-contain" />
      </div>
      <div className="min-h-20 px-6 py-2 text-center">
        {frame.dialogue && <p className="whitespace-pre-wrap font-script text-lg">{frame.dialogue}</p>}
        {frame.description && <p className="text-sm text-white/70">{frame.description}</p>}
      </div>
      <div className="h-1 bg-white/10">
        <div key={`${index}-${playing}`} className="h-full bg-copper-400" style={playing ? { animation: `fill ${frame.durationSec}s linear forwards` } : { width: 0 }} />
      </div>
      <style>{'@keyframes fill{from{width:0}to{width:100%}}'}</style>
      <div className="flex justify-center gap-2 py-3">
        <button className="rounded p-2 hover:bg-white/10" aria-label="Previous frame" onClick={() => go(-1)}><ChevronLeft className="h-6 w-6" /></button>
        <button className="rounded p-2 hover:bg-white/10" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (!playing && index === frames.length - 1) setIndex(0); setPlaying(!playing); }}>
          {playing ? <Pause className="h-6 w-6" /> : <Play className="h-6 w-6" />}
        </button>
        <button className="rounded p-2 hover:bg-white/10" aria-label="Next frame" onClick={() => go(1)}><ChevronRight className="h-6 w-6" /></button>
      </div>
    </div>,
    document.body,
  );
}

export function Storyboard() {
  const { project, canEdit, canExport } = useProject();
  const base = `/projects/${project.id}`;
  const key = ['p', project.id, 'frames'];
  const qc = useQueryClient();
  const { toast } = useUi();
  const [board, setBoard] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [columns, setColumns] = useState<2 | 3 | 4>(3);
  const [selected, setSelected] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; percent: number } | null>(null);
  const frames = useQuery({ queryKey: key, queryFn: () => api.get<Frame[]>(`${base}/frames`) });
  const scenes = useQuery({ queryKey: ['p', project.id, 'scenes'], queryFn: () => api.get<Scene[]>(`${base}/scenes`) });
  const reorder = useAction((ids: string[]) => api.put(`${base}/frames/order`, { ids }), [key]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const drop = useDropzone({
    accept: IMAGE_TYPES,
    maxSize: 20 * 1024 * 1024,
    disabled: !canEdit || !!progress,
    noClick: true,
    onDrop: async (files, rejected) => {
      if (rejected.length) toast(`${rejected.length} file(s) skipped: only JPG, PNG, WebP or HEIC up to 20 MB.`, 'error');
      // One file per request so a big batch shows steady progress and one bad file does not sink the rest.
      for (const [i, file] of files.entries()) {
        const body = new FormData();
        if (board) body.append('sceneId', board);
        body.append('images', file);
        setProgress({ done: i, total: files.length, percent: 0 });
        try {
          await uploadFiles(`${base}/frames`, body, (percent) => setProgress({ done: i, total: files.length, percent }));
        } catch (e) {
          toast(`${file.name}: ${(e as Error).message}`, 'error');
        }
      }
      setProgress(null);
      void qc.invalidateQueries({ queryKey: key });
    },
  });

  if (frames.isLoading) return <Spinner />;
  if (frames.error || !frames.data) return <ErrorBox error={frames.error} />;
  const visible = board ? frames.data.filter((f) => f.sceneId === board) : frames.data;
  const current = visible.find((f) => f.id === selected);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = visible.map((f) => f.id);
    const next = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    qc.setQueryData<Frame[]>(key, (all) => {
      if (!all) return all;
      const queue = next.map((id) => all.find((f) => f.id === id)!);
      return all.map((f) => (next.includes(f.id) ? queue.shift()! : f));
    });
    reorder.mutate(next);
  };

  const exportPdf = (perPage: number) => download(`${base}/frames/export?perPage=${perPage}${board ? `&sceneId=${board}` : ''}`).catch((e) => toast(e.message, 'error'));

  return (
    <div {...drop.getRootProps()}>
      <input {...drop.getInputProps()} />
      <PageHeader title="Storyboard" subtitle={`${visible.length} frames`}>
        <select className="input w-52" aria-label="Board" value={board} onChange={(e) => { setBoard(e.target.value); setSelected(null); }}>
          <option value="">Whole project</option>
          {scenes.data?.map((s) => <option key={s.id} value={s.id}>Scene {s.number}: {s.heading}</option>)}
        </select>
        <button className={`tool ${view === 'grid' ? 'on' : ''}`} aria-label="Grid view" onClick={() => setView('grid')}><LayoutGrid className="h-4 w-4" /></button>
        <button className={`tool ${view === 'list' ? 'on' : ''}`} aria-label="List view" onClick={() => setView('list')}><List className="h-4 w-4" /></button>
        {view === 'grid' && (
          <select className="input w-24" aria-label="Frames per row" value={columns} onChange={(e) => setColumns(Number(e.target.value) as 2 | 3 | 4)}>
            {[2, 3, 4].map((n) => <option key={n} value={n}>{n} / row</option>)}
          </select>
        )}
        <button className="btn-outline" disabled={!visible.length} onClick={() => setPresenting(true)}><Play className="h-4 w-4" /> Present</button>
        {canExport && (
          <select className="input w-32" aria-label="Export PDF" value="" disabled={!visible.length} onChange={(e) => e.target.value && exportPdf(Number(e.target.value))}>
            <option value="">Export PDF…</option>
            <option value="3">3 per page</option>
            <option value="6">6 per page</option>
          </select>
        )}
        {canEdit && <button className="btn-primary" onClick={drop.open}><Upload className="h-4 w-4" /> Upload</button>}
      </PageHeader>

      {canEdit && (
        <div className={`mb-4 cursor-pointer rounded-xl border-2 border-dashed p-5 text-center text-sm ${drop.isDragActive ? 'border-accent bg-accent/10' : 'border-line text-muted'}`} onClick={drop.open}>
          {progress ? (
            <>
              <div>Uploading {progress.done + 1} of {progress.total}… {progress.percent}%</div>
              <div className="mx-auto mt-2 h-1.5 max-w-sm overflow-hidden rounded bg-line">
                <div className="h-full bg-accent transition-all" style={{ width: `${((progress.done + progress.percent / 100) / progress.total) * 100}%` }} />
              </div>
            </>
          ) : (
            <>Drop images anywhere on this page, or click to choose. JPG, PNG, WebP, HEIC.</>
          )}
        </div>
      )}

      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          {visible.length ? (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={visible.map((f) => f.id)} strategy={rectSortingStrategy}>
                <ul className={`grid gap-3 ${view === 'list' ? '' : COLUMNS[columns]}`}>
                  {visible.map((f, i) => <FrameCard key={f.id} frame={f} number={i + 1} list={view === 'list'} selected={f.id === selected} canEdit={canEdit} onSelect={() => setSelected(f.id)} />)}
                </ul>
              </SortableContext>
            </DndContext>
          ) : (
            <EmptyState icon={<Images className="h-8 w-8" />} title="No frames yet">
              {canEdit ? 'Upload sketches or reference photos, then click a frame to describe the action, camera and sound.' : 'Nothing has been added to this board.'}
            </EmptyState>
          )}
        </div>
        {current && (
          // Stop clicks and drops inside the panel from reaching the page-wide drop zone.
          <div className="contents" onClick={(e) => e.stopPropagation()}>
            <SidePanel key={`${current.id}:${current.imageUrl}`} frame={current} number={visible.indexOf(current) + 1} base={base} projectId={project.id} canEdit={canEdit} onClose={() => setSelected(null)} />
          </div>
        )}
      </div>
      {presenting && visible.length > 0 && <Slideshow frames={visible} start={current ? visible.indexOf(current) : 0} onClose={() => setPresenting(false)} />}
    </div>
  );
}
