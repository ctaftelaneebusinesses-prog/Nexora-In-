import { FormEvent, ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { DndContext, DragEndEvent, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, FileInput, Inbox, Minus, Pencil, Plus, ScrollText, Trash2, X } from 'lucide-react';
import { Act, BEAT_COLORS, BeatColor, MAX_BEAT_PAGE } from '@nexora/shared';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { Beat, BeatScene, BeatSheetData } from '../lib/types';
import { ErrorBox, Field, Modal, Spinner, useUi } from '../components/ui';
import { useProject } from './Project';

export const BEAT_HEX: Record<BeatColor, string> = {
  copper: '#d98f58', blue: '#4f9be8', green: '#46b37a', purple: '#a779e0', red: '#e5646b', yellow: '#e0b83f',
};

export const sceneHref = (projectId: string, s: { documentId: string; blockId: string }) =>
  `/projects/${projectId}/documents/${s.documentId}?block=${s.blockId}`;

type Draft = Partial<Beat> & { page: number | null };

function BeatCard({ beat, canEdit, onOpen, onSend }: { beat: Beat; canEdit: boolean; onOpen: () => void; onSend: () => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: beat.id, disabled: !canEdit });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{ transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined, borderTopColor: BEAT_HEX[beat.color] }}
      className={`group cursor-pointer touch-none rounded-lg border border-t-[3px] border-line bg-raised p-2.5 text-left shadow ${isDragging ? 'relative z-30 opacity-90 shadow-2xl' : 'hover:border-muted/60'}`}
      onClick={onOpen}
    >
      <div className="text-[13px] font-semibold leading-snug">{beat.title}</div>
      {beat.description && <p className="mt-1 line-clamp-4 text-xs text-muted">{beat.description}</p>}
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
        {beat.scene ? (
          <span className="inline-flex items-center gap-1 rounded bg-green-500/15 px-1.5 py-0.5 font-medium text-green-400"><ScrollText className="h-3 w-3" /> Scene {beat.scene.number}</span>
        ) : canEdit ? (
          <button className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-accent hover:bg-accent/15" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onSend(); }}>
            <FileInput className="h-3 w-3" /> Add to script
          </button>
        ) : <span />}
        {beat.span > 1 && beat.page && <span className="text-muted">p. {beat.page}–{beat.page + beat.span - 1}</span>}
      </div>
    </div>
  );
}

function Column({ id, children, className }: { id: string; children: ReactNode; className: string }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <div ref={setNodeRef} className={`${className} ${isOver ? 'ring-2 ring-accent' : ''}`}>{children}</div>;
}

function BeatForm({
  beat, scenes, screenplays, projectId, canEdit, onClose, onSave, onDelete, onSend,
}: {
  beat: Draft; scenes: BeatScene[]; screenplays: BeatSheetData['screenplays']; projectId: string; canEdit: boolean;
  onClose: () => void; onSave: (v: Record<string, unknown>) => void; onDelete: () => void; onSend: () => void;
}) {
  const [color, setColor] = useState<BeatColor>(beat.color ?? 'copper');
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const linked = scenes.find((s) => `${s.documentId}:${s.blockId}` === f.get('scene'));
    onSave({
      title: String(f.get('title')).trim(),
      description: f.get('description'),
      color,
      page: f.get('page') ? Number(f.get('page')) : null,
      span: Number(f.get('span')) || 1,
      documentId: linked?.documentId ?? null,
      blockId: linked?.blockId ?? null,
    });
  };
  return (
    <Modal title={beat.id ? 'Beat' : 'New beat'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Title"><input className="input" name="title" required autoFocus defaultValue={beat.title} disabled={!canEdit} placeholder="Meera misses the last bus" /></Field>
        <Field label="What happens"><textarea className="input" name="description" rows={4} defaultValue={beat.description} disabled={!canEdit} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Page (empty = unassigned)"><input className="input" name="page" type="number" min={1} max={MAX_BEAT_PAGE} defaultValue={beat.page ?? ''} disabled={!canEdit} /></Field>
          <Field label="Runs for (pages)"><input className="input" name="span" type="number" min={1} max={30} defaultValue={beat.span ?? 1} disabled={!canEdit} /></Field>
        </div>
        <Field label="Linked scene in the script">
          <select className="input" name="scene" defaultValue={beat.scene ? `${beat.scene.documentId}:${beat.scene.blockId}` : ''} disabled={!canEdit}>
            <option value="">Not linked</option>
            {scenes.map((s) => (
              <option key={s.id} value={`${s.documentId}:${s.blockId}`}>
                {s.number}. {s.heading}{screenplays.length > 1 ? ` (${screenplays.find((d) => d.id === s.documentId)?.title})` : ''}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex gap-2" role="group" aria-label="Colour">
          {BEAT_COLORS.map((c) => (
            <button key={c} type="button" disabled={!canEdit} aria-label={c} aria-pressed={c === color} onClick={() => setColor(c)} className={`h-7 w-7 rounded-full ${c === color ? 'ring-2 ring-ink ring-offset-2 ring-offset-panel' : ''}`} style={{ background: BEAT_HEX[c] }} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-2">
          {beat.id && canEdit && <button type="button" className="btn-ghost text-red-500" onClick={onDelete}><Trash2 className="h-4 w-4" /> Delete</button>}
          <span className="ml-auto" />
          {beat.scene && <Link className="btn-outline" to={sceneHref(projectId, beat.scene)}><ScrollText className="h-4 w-4" /> Open scene</Link>}
          {beat.id && !beat.scene && canEdit && <button type="button" className="btn-outline" onClick={onSend}><FileInput className="h-4 w-4" /> Add to script</button>}
          {canEdit && <button className="btn-primary">Save beat</button>}
        </div>
      </form>
    </Modal>
  );
}

function ActsForm({ acts, onClose, onSave }: { acts: Act[]; onClose: () => void; onSave: (acts: Act[]) => void }) {
  const [rows, setRows] = useState(acts);
  const set = (i: number, change: Partial<Act>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const ordered = rows.every((a, i) => a.name.trim() && a.endPage >= 1 && a.endPage <= MAX_BEAT_PAGE && (i === 0 || a.endPage > rows[i - 1].endPage));
  return (
    <Modal
      title="Acts"
      wide
      onClose={onClose}
      footer={<><button className="btn-outline" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!ordered} onClick={() => onSave(rows)}>Save acts</button></>}
    >
      <div className="space-y-2">
        {rows.map((a, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <Field label="Name" className="w-32"><input className="input" value={a.name} onChange={(e) => set(i, { name: e.target.value })} /></Field>
            <Field label="Summary" className="min-w-40 flex-1"><input className="input" value={a.summary} onChange={(e) => set(i, { summary: e.target.value })} /></Field>
            <Field label="Ends on page" className="w-28"><input className="input" type="number" min={1} max={MAX_BEAT_PAGE} value={a.endPage || ''} onChange={(e) => set(i, { endPage: Number(e.target.value) })} /></Field>
            <button className="tool mb-1 text-red-500" aria-label={`Remove ${a.name}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        <button className="btn-ghost" disabled={rows.length >= 12} onClick={() => setRows([...rows, { name: `Act ${rows.length + 1}`, summary: '', endPage: Math.min(MAX_BEAT_PAGE, rows[rows.length - 1].endPage + 10) }])}><Plus className="h-4 w-4" /> Add act</button>
        {!ordered && <p className="text-xs text-red-500">Each act needs a name and must end after the one before it (page {MAX_BEAT_PAGE} at most).</p>}
      </div>
    </Modal>
  );
}

export function BeatSheet() {
  const { project, canEdit } = useProject();
  const { confirm, toast } = useUi();
  const navigate = useNavigate();
  const base = `/projects/${project.id}`;
  const key = ['p', project.id, 'beatsheet'];
  const query = useQuery({ queryKey: key, queryFn: () => api.get<BeatSheetData>(`${base}/beatsheet`) });
  const [actIndex, setActIndex] = useState(0);
  const [width, setWidth] = useState(220);
  const [tray, setTray] = useState(() => window.innerWidth >= 1024);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [editingActs, setEditingActs] = useState(false);
  const [choosing, setChoosing] = useState<Beat | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );
  const refresh = [key, ['p', project.id]];
  const save = useAction(({ id, ...body }: Record<string, unknown>) => (id ? api.patch(`${base}/beats/${id}`, body) : api.post(`${base}/beats`, body)), refresh);
  const remove = useAction((id: string) => api.del(`${base}/beats/${id}`), refresh, 'Beat deleted');
  const saveActs = useAction((acts: Act[]) => api.put(`${base}/beatsheet/acts`, { acts }), refresh, 'Acts saved');
  const send = useAction(
    (v: { id: string; documentId: string }) => api.post<{ documentId: string; blockId: string }>(`${base}/beats/${v.id}/to-script`, { documentId: v.documentId }),
    refresh,
  );

  if (query.isLoading) return <Spinner />;
  if (!query.data) return <ErrorBox error={query.error} />;
  const { acts, beats, scenes, screenplays } = query.data;
  const index = Math.min(actIndex, acts.length - 1);
  const act = acts[index];
  const first = index ? acts[index - 1].endPage + 1 : 1;
  const pages = Array.from({ length: act.endPage - first + 1 }, (_, i) => first + i);
  const unassigned = beats.filter((b) => b.page === null);

  const toScript = (beat: Beat, documentId?: string) => {
    const target = documentId ?? (screenplays.length === 1 ? screenplays[0].id : '');
    if (!screenplays.length) return toast('Create a screenplay first (Script in the sidebar).', 'error');
    if (!target) return setChoosing(beat);
    setChoosing(null);
    setEditing(null);
    send.mutate(
      { id: beat.id, documentId: target },
      { onSuccess: (r) => { toast('Added to the script'); navigate(sceneHref(project.id, r)); } },
    );
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const beat = beats.find((b) => b.id === active.id);
    if (!beat || !over) return;
    const page = over.id === 'tray' ? null : Number(over.id);
    if (page === beat.page) return;
    save.mutate({ id: beat.id, page, order: Math.max(0, ...beats.map((b) => b.order)) + 1 });
  };

  const card = (b: Beat) => <BeatCard key={b.id} beat={b} canEdit={canEdit} onOpen={() => setEditing(b)} onSend={() => toScript(b)} />;
  const step = (to: number) => setActIndex(Math.max(0, Math.min(acts.length - 1, to)));

  return (
    <div className="studio -m-4 flex h-[calc(100vh-3.5rem)] flex-col bg-surface text-ink sm:-m-7">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-panel px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold">{act.name}</h1>
            {canEdit && <button className="tool text-accent" aria-label="Edit acts" title="Edit acts" onClick={() => setEditingActs(true)}><Pencil className="h-4 w-4" /></button>}
          </div>
          <div className="truncate text-xs text-muted">{[act.summary, `pages ${first}–${act.endPage}`, `${beats.length} beats`].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="flex gap-1 rounded-lg bg-surface p-1">
          {acts.map((a, i) => (
            <button key={i} className={`rounded-md px-3 py-1 text-xs font-semibold ${i === index ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`} onClick={() => setActIndex(i)}>{a.name}</button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-1 md:flex">
            <Minus className="h-3.5 w-3.5 text-muted" />
            <input type="range" min={170} max={340} value={width} onChange={(e) => setWidth(Number(e.target.value))} aria-label="Column width" className="w-24 accent-[#de945c]" />
            <Plus className="h-3.5 w-3.5 text-muted" />
          </span>
          <button className="tool" aria-label="First act" disabled={!index} onClick={() => step(0)}><ChevronsLeft className="h-4 w-4" /></button>
          <button className="tool" aria-label="Previous act" disabled={!index} onClick={() => step(index - 1)}><ChevronLeft className="h-4 w-4" /></button>
          <button className="tool" aria-label="Next act" disabled={index === acts.length - 1} onClick={() => step(index + 1)}><ChevronRight className="h-4 w-4" /></button>
          <button className="tool" aria-label="Last act" disabled={index === acts.length - 1} onClick={() => step(acts.length - 1)}><ChevronsRight className="h-4 w-4" /></button>
          {canEdit && <button className="btn-primary" onClick={() => setEditing({ page: null })}><Plus className="h-4 w-4" /> Add Beat</button>}
        </div>
      </div>

      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="flex min-h-0 flex-1">
          {tray ? (
            <Column id="tray" className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
              <div className="flex items-center justify-between px-3 py-2">
                <span className="eyebrow">Unassigned ({unassigned.length})</span>
                <button className="tool" aria-label="Hide unassigned" onClick={() => setTray(false)}><X className="h-4 w-4" /></button>
              </div>
              <div className="scroll-thin min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
                {unassigned.map(card)}
                {!unassigned.length && <p className="text-xs text-muted">Ideas that don't have a page yet wait here. Drag them onto a page when they find their place.</p>}
              </div>
            </Column>
          ) : (
            <button className="flex w-9 shrink-0 items-center justify-center gap-2 bg-accent text-xs font-semibold text-accent-ink [writing-mode:vertical-rl]" onClick={() => setTray(true)}>
              <Inbox className="h-4 w-4" /> Show Unassigned ({unassigned.length})
            </button>
          )}
          <div className="scroll-thin flex min-w-0 flex-1 gap-2 overflow-x-auto p-2">
            {pages.map((page) => (
              <div key={page} className="flex shrink-0 flex-col" style={{ width }}>
                <div className="flex items-center justify-between px-1.5 pb-1.5 text-sm font-medium">
                  Page {page}
                </div>
                <Column id={String(page)} className="flex min-h-0 flex-1 flex-col rounded-lg bg-panel">
                  <div className="scroll-thin min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
                    {scenes.filter((s) => s.page === page).map((s) => (
                      <Link key={s.id} to={sceneHref(project.id, s)} title="Open in script" className="block truncate rounded border border-dashed border-line px-2 py-1 font-script text-[11px] text-muted hover:border-accent hover:text-ink">
                        {s.number}. {s.heading}
                      </Link>
                    ))}
                    {beats.filter((b) => b.page === page).map(card)}
                  </div>
                  {canEdit && (
                    <button className="m-1.5 flex items-center justify-center gap-1 rounded-md bg-raised py-1.5 text-xs font-semibold text-accent hover:brightness-125" onClick={() => setEditing({ page })}>
                      <Plus className="h-3.5 w-3.5" /> Add Beat
                    </button>
                  )}
                </Column>
              </div>
            ))}
          </div>
        </div>
      </DndContext>

      {editing && (
        <BeatForm
          beat={editing}
          scenes={scenes}
          screenplays={screenplays}
          projectId={project.id}
          canEdit={canEdit}
          onClose={() => setEditing(null)}
          onSave={(values) => save.mutate({ id: editing.id, ...values }, { onSuccess: () => setEditing(null) })}
          onDelete={async () => {
            if (await confirm({ title: 'Delete this beat?', message: 'The script is not changed.' })) {
              remove.mutate(editing.id!);
              setEditing(null);
            }
          }}
          onSend={() => toScript(editing as Beat)}
        />
      )}
      {editingActs && <ActsForm acts={acts} onClose={() => setEditingActs(false)} onSave={(rows) => saveActs.mutate(rows, { onSuccess: () => setEditingActs(false) })} />}
      {choosing && (
        <Modal title="Add to which script?" onClose={() => setChoosing(null)}>
          <div className="space-y-2">
            {screenplays.map((s) => <button key={s.id} className="btn-outline w-full justify-start" onClick={() => toScript(choosing, s.id)}><ScrollText className="h-4 w-4" /> {s.title}</button>)}
          </div>
        </Modal>
      )}
    </div>
  );
}
