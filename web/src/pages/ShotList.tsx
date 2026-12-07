import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DndContext, DragEndEvent, PointerSensor, KeyboardSensor, TouchSensor, useSensor, useSensors, closestCenter } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Camera, Plus, Trash2, GripVertical, Download, ImageIcon, ScrollText } from 'lucide-react';
import { formatMinutes, SHOT_ANGLES, SHOT_MOVEMENTS, SHOT_SIZES, SHOT_SOUND, SHOT_STATUSES } from '@nexora/shared';
import { api, download } from '../lib/api';
import { useAction, useDraft } from '../lib/hooks';
import type { Frame, Scene, Schedule, Shot } from '../lib/types';
import { EmptyState, ErrorBox, Modal, PageHeader, Spinner, useUi } from '../components/ui';
import { useProject } from './Project';
import { sceneHref } from './BeatSheet';

interface RowProps {
  shot: Shot;
  base: string;
  scenes: Scene[];
  days: { id: string; dayNumber: number }[];
  canEdit: boolean;
  onSaved: () => void;
  onDelete: () => void;
  onPickFrame: () => void;
}

function ShotRow({ shot, base, scenes, days, canEdit, onSaved, onDelete, onPickFrame }: RowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: shot.id, disabled: !canEdit });
  const form = useDraft(
    shot,
    async (s) => {
      const { sceneId, shootDayId, shotNumber, size, angle, movement, lens, equipment, frameRate, description, sound, estMinutes, status } = s;
      await api.patch(`${base}/shots/${s.id}`, { sceneId, shootDayId, shotNumber, size, angle, movement, lens, equipment, frameRate, description, sound, estMinutes, status });
      onSaved();
    },
    600,
  );
  const d = form.draft!;
  const { project } = useProject();
  const scene = scenes.find((s) => s.id === d.sceneId);
  const select = (key: 'size' | 'angle' | 'movement' | 'sound', options: string[], label: string) => (
    <td>
      <select className="cell min-w-28" aria-label={label} disabled={!canEdit} value={d[key]} onChange={(e) => form.update({ [key]: e.target.value })}>
        <option value="">-</option>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
    </td>
  );
  const input = (key: 'shotNumber' | 'lens' | 'equipment' | 'frameRate' | 'description', label: string, className: string) => (
    <td><input className={`cell ${className}`} aria-label={label} disabled={!canEdit} value={d[key]} onChange={(e) => form.update({ [key]: e.target.value })} /></td>
  );

  return (
    <tr
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`border-t border-line ${isDragging ? 'relative z-10 bg-panel shadow-lg' : ''} ${d.status === 'DROPPED' ? 'opacity-50' : ''} ${d.status === 'SHOT' ? 'bg-green-500/10' : ''} ${form.status === 'error' ? 'bg-red-500/10' : ''}`}
    >
      <td>{canEdit && <button className="cursor-grab touch-none px-1 text-muted" {...attributes} {...listeners} aria-label={`Move shot ${d.shotNumber}`}><GripVertical className="h-4 w-4" /></button>}</td>
      <td className="whitespace-nowrap">
        <select className="cell w-36" aria-label="Scene" disabled={!canEdit} value={d.sceneId ?? ''} onChange={(e) => form.update({ sceneId: e.target.value || null })}>
          <option value="">-</option>
          {scenes.map((s) => <option key={s.id} value={s.id}>{s.number}. {s.heading}</option>)}
        </select>
        {scene && <Link to={sceneHref(project.id, scene)} className="ml-0.5 inline-block align-middle text-muted hover:text-accent" title="Open in script" aria-label={`Open scene ${scene.number} in script`}><ScrollText className="h-3.5 w-3.5" /></Link>}
      </td>
      {input('shotNumber', 'Shot number', 'w-14 font-semibold')}
      <td>
        <button className="flex h-9 w-16 items-center justify-center overflow-hidden rounded border border-line text-muted" aria-label="Storyboard frame" onClick={onPickFrame}>
          {shot.frames[0] ? <img src={shot.frames[0].thumbUrl} alt="" className="h-full w-full object-cover" /> : <ImageIcon className="h-4 w-4" />}
        </button>
      </td>
      {select('size', SHOT_SIZES, 'Shot size')}
      {select('angle', SHOT_ANGLES, 'Angle')}
      {select('movement', SHOT_MOVEMENTS, 'Movement')}
      {input('lens', 'Lens', 'w-20')}
      {input('equipment', 'Camera and equipment', 'w-32')}
      {input('frameRate', 'Frame rate', 'w-14')}
      {input('description', 'Description', 'min-w-64')}
      {select('sound', SHOT_SOUND, 'Sound')}
      <td><input type="number" min={0} max={1440} className="cell w-16" aria-label="Estimated minutes" disabled={!canEdit} value={d.estMinutes} onChange={(e) => form.update({ estMinutes: Math.min(1440, Math.max(0, Math.round(Number(e.target.value)))) })} /></td>
      <td>
        <select className="cell min-w-24 capitalize" aria-label="Status" disabled={!canEdit} value={d.status} onChange={(e) => form.update({ status: e.target.value as Shot['status'] })}>
          {SHOT_STATUSES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
        </select>
      </td>
      <td>
        <select className="cell min-w-20" aria-label="Shoot day" disabled={!canEdit} value={d.shootDayId ?? ''} onChange={(e) => form.update({ shootDayId: e.target.value || null })}>
          <option value="">-</option>
          {days.map((x) => <option key={x.id} value={x.id}>Day {x.dayNumber}</option>)}
        </select>
      </td>
      <td>{canEdit && <button className="tool text-red-600" aria-label={`Delete shot ${d.shotNumber}`} onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /></button>}</td>
    </tr>
  );
}

function FramePicker({ shot, base, projectId, canEdit, onClose }: { shot: Shot; base: string; projectId: string; canEdit: boolean; onClose: () => void }) {
  const frames = useQuery({ queryKey: ['p', projectId, 'frames'], queryFn: () => api.get<Frame[]>(`${base}/frames`) });
  const link = useAction((v: { id: string; shotId: string | null }) => api.patch(`${base}/frames/${v.id}`, { shotId: v.shotId }), [['p', projectId]]);
  return (
    <Modal wide title={`Storyboard frames for shot ${shot.shotNumber}`} onClose={onClose}>
      {frames.isLoading && <Spinner />}
      {frames.data?.length === 0 && <p className="text-sm text-muted">Upload images on the Storyboard page first.</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {frames.data?.map((f, i) => (
          <button key={f.id} disabled={!canEdit || link.isPending} className={`overflow-hidden rounded-lg border-2 ${f.shotId === shot.id ? 'border-accent' : 'border-transparent'}`} onClick={() => link.mutate({ id: f.id, shotId: f.shotId === shot.id ? null : shot.id })}>
            <img src={f.thumbUrl} alt={`Frame ${i + 1}`} className="aspect-video w-full object-cover" />
            <div className="text-xs text-muted">#{i + 1}{f.shot && f.shotId !== shot.id ? ` · on ${f.shot.shotNumber}` : ''}{f.shotId === shot.id ? ' · linked' : ''}</div>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function ShotList() {
  const { project, canEdit, canExport } = useProject();
  const base = `/projects/${project.id}`;
  const key = ['p', project.id, 'shots'];
  const qc = useQueryClient();
  const { confirm, toast } = useUi();
  const [filter, setFilter] = useState({ sceneId: '', shootDayId: '', status: '' });
  const [picking, setPicking] = useState<string | null>(null);
  const shots = useQuery({ queryKey: key, queryFn: () => api.get<Shot[]>(`${base}/shots`) });
  const scenes = useQuery({ queryKey: ['p', project.id, 'scenes'], queryFn: () => api.get<Scene[]>(`${base}/scenes`) });
  const schedule = useQuery({ queryKey: ['p', project.id, 'schedule'], queryFn: () => api.get<Schedule>(`${base}/schedule`) });
  const add = useAction((body: unknown) => api.post(`${base}/shots`, body), [key]);
  const remove = useAction((id: string) => api.del(`${base}/shots/${id}`), [key]);
  const reorder = useAction((ids: string[]) => api.put(`${base}/shots/order`, { ids }), [key]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (shots.isLoading) return <Spinner />;
  if (shots.error || !shots.data) return <ErrorBox error={shots.error} />;

  const visible = shots.data.filter(
    (s) => (!filter.sceneId || s.sceneId === filter.sceneId) && (!filter.shootDayId || s.shootDayId === filter.shootDayId) && (!filter.status || s.status === filter.status),
  );
  const total = visible.filter((s) => s.status !== 'DROPPED').reduce((n, s) => n + s.estMinutes, 0);
  const days = schedule.data?.days ?? [];

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = visible.map((s) => s.id);
    const next = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    qc.setQueryData<Shot[]>(key, (all) => {
      if (!all) return all;
      const queue = next.map((id) => all.find((s) => s.id === id)!);
      return all.map((s) => (next.includes(s.id) ? queue.shift()! : s));
    });
    reorder.mutate(next);
  };

  const query = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
  const exportAs = (format: string) => download(`${base}/shots/export?format=${format}${query ? `&${query}` : ''}`).catch((e) => toast(e.message, 'error'));
  const addButton = canEdit && (
    <button className="btn-primary" disabled={add.isPending} onClick={() => add.mutate({ sceneId: filter.sceneId || null, shootDayId: filter.shootDayId || null })}>
      <Plus className="h-4 w-4" /> Add shot
    </button>
  );
  const picked = shots.data.find((s) => s.id === picking);

  return (
    <div>
      <PageHeader title="Shot List" subtitle={`${visible.length} shots · estimated ${formatMinutes(total)}`}>
        {canExport && (['pdf', 'csv', 'xlsx'] as const).map((f) => (
          <button key={f} className="btn-outline" onClick={() => exportAs(f)}><Download className="h-4 w-4" /> {f === 'xlsx' ? 'Excel' : f.toUpperCase()}</button>
        ))}
        {addButton}
      </PageHeader>
      <div className="mb-3 flex flex-wrap gap-2">
        <select className="input w-56" aria-label="Filter by scene" value={filter.sceneId} onChange={(e) => setFilter({ ...filter, sceneId: e.target.value })}>
          <option value="">All scenes</option>
          {scenes.data?.map((s) => <option key={s.id} value={s.id}>{s.number}. {s.heading}</option>)}
        </select>
        <select className="input w-36" aria-label="Filter by day" value={filter.shootDayId} onChange={(e) => setFilter({ ...filter, shootDayId: e.target.value })}>
          <option value="">All days</option>
          {days.map((d) => <option key={d.id} value={d.id}>Day {d.dayNumber}</option>)}
        </select>
        <select className="input w-36 capitalize" aria-label="Filter by status" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
          <option value="">All statuses</option>
          {SHOT_STATUSES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
        </select>
      </div>
      {visible.length ? (
        <div className="card overflow-x-auto">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <table className="w-full">
              <thead>
                <tr className="text-left text-xs uppercase text-muted">
                  {['', 'Scene', 'Shot', 'Frame', 'Size', 'Angle', 'Movement', 'Lens', 'Camera / equip.', 'FPS', 'Description', 'Sound', 'Min', 'Status', 'Day', ''].map((h, i) => <th key={i} className="px-1.5 py-2 font-medium">{h}</th>)}
                </tr>
              </thead>
              <SortableContext items={visible.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                <tbody>
                  {visible.map((s) => (
                    <ShotRow
                      key={s.id} shot={s} base={base} scenes={scenes.data ?? []} days={days} canEdit={canEdit}
                      onSaved={() => void qc.invalidateQueries({ queryKey: key })}
                      onDelete={async () => (await confirm({ title: `Delete shot ${s.shotNumber}?`, message: 'This cannot be undone.' })) && remove.mutate(s.id)}
                      onPickFrame={() => setPicking(s.id)}
                    />
                  ))}
                </tbody>
              </SortableContext>
            </table>
          </DndContext>
        </div>
      ) : (
        <EmptyState icon={<Camera className="h-8 w-8" />} title={shots.data.length ? 'No shots match these filters' : 'No shots yet'} action={addButton || undefined}>
          {shots.data.length ? 'Change the filters to see more.' : 'Pick a scene in the filter, then add shots. They are numbered 1A, 1B and so on.'}
        </EmptyState>
      )}
      {picked && <FramePicker shot={picked} base={base} projectId={project.id} canEdit={canEdit} onClose={() => setPicking(null)} />}
    </div>
  );
}
