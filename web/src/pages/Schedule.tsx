import { FormEvent, ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext, DragEndEvent, PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, useDroppable, closestCorners,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CalendarDays, Plus, Download, Pencil, Trash2, ClipboardList, AlertTriangle, ChevronLeft, ChevronRight, Users, GripVertical, ScrollText, X } from 'lucide-react';
import {
  addDays, formatDate, formatEighths, formatMinutes, formatTime, scheduleWarnings, shootDaySchema, stripKind, STRIP_COLORS, todayIn, toMinutes,
} from '@nexora/shared';
import { api, download } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { Character, DayScene, Scene, Schedule as ScheduleData, ShootDay } from '../lib/types';
import { EmptyState, ErrorBox, Field, Modal, PageHeader, Spinner, useUi } from '../components/ui';
import { useProject } from './Project';
import { sceneHref } from './BeatSheet';

const UNSCHEDULED = 'unscheduled';
const intExt = (s: Scene) => (s.intExt === 'INT_EXT' ? 'INT/EXT' : s.intExt);

function Strip({ id, scene, entry, cast, disabled, onEdit, onRemove }: {
  id: string; scene: Scene; entry?: DayScene; cast?: string; disabled: boolean; onEdit?: () => void; onRemove?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const { project } = useProject();
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, background: STRIP_COLORS[stripKind(scene.intExt, scene.timeOfDay)].bg }}
      className={`flex items-stretch gap-2 rounded-md border border-black/15 px-1.5 py-1 text-xs text-gray-900 ${isDragging ? 'z-10 opacity-80 shadow-xl' : ''}`}
    >
      {!disabled && <button className="cursor-grab touch-none text-gray-500" {...attributes} {...listeners} aria-label={`Move scene ${scene.number}`}><GripVertical className="h-4 w-4" /></button>}
      <button className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 text-left disabled:cursor-default" onClick={onEdit} disabled={!onEdit}>
        <b className="w-6 text-sm">{scene.number}</b>
        <span className="w-12 font-semibold">{intExt(scene)}</span>
        <span className="min-w-0 flex-1 basis-32">
          <span className="block truncate font-semibold">{scene.locationText || scene.heading}</span>
          <span className="block truncate text-gray-600">{cast ?? scene.characters.join(', ')}</span>
          {entry?.notes && <span className="block truncate italic text-gray-600">{entry.notes}</span>}
        </span>
        <span className="w-20 truncate">{scene.timeOfDay}</span>
        <span className="w-10 text-right">{formatEighths(scene.pageLength)}</span>
        {entry && <span className="w-32 text-right">{entry.startTime ? `${formatTime(entry.startTime)} – ${formatTime(entry.endTime)}` : 'Set time'}</span>}
      </button>
      <Link to={sceneHref(project.id, scene)} className="self-center text-gray-500 hover:text-gray-900" title="Open in script" aria-label={`Open scene ${scene.number} in script`}><ScrollText className="h-3.5 w-3.5" /></Link>
      {onRemove && !disabled && <button className="text-gray-500 hover:text-red-700" onClick={onRemove} aria-label={`Unschedule scene ${scene.number}`}><X className="h-3.5 w-3.5" /></button>}
    </li>
  );
}

function DropList({ id, items, children, empty }: { id: string; items: string[]; children: ReactNode; empty: string }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <SortableContext id={id} items={items} strategy={verticalListSortingStrategy}>
      <ul ref={setNodeRef} className={`min-h-10 space-y-1 rounded-lg p-1 ${isOver ? 'bg-accent/10' : ''}`}>
        {children}
        {!items.length && <li className="rounded border border-dashed border-line py-2 text-center text-xs text-muted">{empty}</li>}
      </ul>
    </SortableContext>
  );
}

function DayForm({ day, data, base, refresh, onClose }: { day: ShootDay | null; data: ScheduleData; base: string; refresh: unknown[][]; onClose: () => void }) {
  const { toast } = useUi();
  const save = useAction((body: unknown) => (day ? api.patch(`${base}/shoot-days/${day.id}`, body) : api.post(`${base}/shoot-days`, body)), refresh, 'Shoot day saved');
  const next = Math.max(0, ...data.days.map((d) => d.dayNumber)) + 1;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const parsed = shootDaySchema.safeParse({ ...v, dayNumber: Number(v.dayNumber), locationId: v.locationId || null });
    if (!parsed.success) return toast(`${String(parsed.error.issues[0].path[0])}: ${parsed.error.issues[0].message}`, 'error');
    save.mutate(parsed.data, { onSuccess: onClose });
  };
  const time = (name: 'unitCall' | 'shootStart' | 'lunch' | 'wrap', label: string, fallback: string) => (
    <Field label={label}><input type="time" name={name} className="input" defaultValue={day ? day[name] : fallback} /></Field>
  );
  return (
    <Modal title={day ? `Edit day ${day.dayNumber}` : 'New shoot day'} onClose={onClose}>
      <form onSubmit={submit} className="grid grid-cols-2 gap-3">
        <Field label="Day number"><input type="number" min={1} name="dayNumber" className="input" defaultValue={day?.dayNumber ?? next} required /></Field>
        <Field label="Date"><input type="date" name="date" className="input" defaultValue={day?.date} /></Field>
        <Field label="Shoot location" className="col-span-2">
          <select name="locationId" className="input" defaultValue={day?.locationId ?? ''}>
            <option value="">To be decided</option>
            {data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
        {time('unitCall', 'Unit call time', '06:00')}
        {time('shootStart', 'Shooting start', '07:00')}
        {time('lunch', 'Lunch', '13:00')}
        {time('wrap', 'Estimated wrap', '18:00')}
        <Field label="Notes" className="col-span-2"><textarea name="notes" className="input" rows={2} defaultValue={day?.notes} /></Field>
        <div className="col-span-2 flex justify-end"><button className="btn-primary" disabled={save.isPending}>Save day</button></div>
      </form>
    </Modal>
  );
}

function SceneForm({ day, entry, characters, base, refresh, canEdit, onClose }: { day: ShootDay; entry: DayScene; characters: Character[]; base: string; refresh: unknown[][]; canEdit: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ startTime: entry.startTime, endTime: entry.endTime, notes: entry.notes, castIds: entry.castIds });
  const save = useAction(() => api.patch(`${base}/shoot-days/${day.id}/scenes/${entry.id}`, form), refresh, 'Scene updated');
  return (
    <Modal
      title={`Scene ${entry.scene.number} · Day ${day.dayNumber}`}
      onClose={onClose}
      footer={canEdit && <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Save</button>}
    >
      <p className="mb-3 font-script text-sm">{entry.scene.heading}</p>
      <fieldset disabled={!canEdit} className="grid grid-cols-2 gap-3">
        <Field label="Planned start"><input type="time" className="input" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></Field>
        <Field label="Planned end"><input type="time" className="input" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></Field>
        <div className="col-span-2">
          <span className="mb-1 block text-xs font-medium text-muted">Cast required</span>
          <div className="grid max-h-40 grid-cols-2 gap-1 overflow-y-auto">
            {characters.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox" checked={form.castIds.includes(c.id)}
                  onChange={(e) => setForm({ ...form, castIds: e.target.checked ? [...form.castIds, c.id] : form.castIds.filter((x) => x !== c.id) })}
                />
                {c.name}{c.actorName && <span className="text-xs text-muted">({c.actorName})</span>}
              </label>
            ))}
          </div>
        </div>
        <Field label="Notes" className="col-span-2"><textarea className="input" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </fieldset>
    </Modal>
  );
}

function CastTimes({ day, characters, base, refresh, canEdit, onClose }: { day: ShootDay; characters: Character[]; base: string; refresh: unknown[][]; canEdit: boolean; onClose: () => void }) {
  const needed = characters.filter((c) => day.scenes.some((s) => s.castIds.includes(c.id)) || day.cast.some((x) => x.characterId === c.id));
  const [rows, setRows] = useState(() =>
    needed.map((c) => {
      const saved = day.cast.find((x) => x.characterId === c.id);
      return { characterId: c.id, pickup: saved?.pickup ?? '', makeup: saved?.makeup ?? '', onSet: saved?.onSet ?? '', notes: saved?.notes ?? '' };
    }),
  );
  const save = useAction(() => api.put(`${base}/shoot-days/${day.id}/cast`, { cast: rows }), refresh, 'Cast times saved');
  return (
    <Modal wide title={`Cast times · Day ${day.dayNumber}`} onClose={onClose} footer={canEdit && rows.length > 0 && <button className="btn-primary" onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Save</button>}>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th>Character</th><th>Pickup</th><th>Make-up</th><th>On set</th><th>Notes</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.characterId}>
                  <td className="pr-2 font-medium">{characters.find((c) => c.id === r.characterId)?.name}</td>
                  {(['pickup', 'makeup', 'onSet'] as const).map((k) => (
                    <td key={k}><input type="time" className="cell" aria-label={k} disabled={!canEdit} value={r[k]} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} /></td>
                  ))}
                  <td><input className="cell" aria-label="notes" disabled={!canEdit} value={r.notes} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, notes: e.target.value } : x)))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">Add scenes with cast to this day first.</p>
      )}
    </Modal>
  );
}

function Calendar({ days, timezone, onOpen }: { days: ShootDay[]; timezone: string; onOpen: (d: ShootDay) => void }) {
  const [mode, setMode] = useState<'month' | 'week'>('month');
  const [anchor, setAnchor] = useState(() => days.find((d) => d.date >= todayIn(timezone))?.date || days.find((d) => d.date)?.date || todayIn(timezone));
  const weekday = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday first
  const first = mode === 'month' ? `${anchor.slice(0, 7)}-01` : anchor;
  const start = addDays(first, -weekday(first));
  const cells = Array.from({ length: mode === 'month' ? 42 : 7 }, (_, i) => addDays(start, i));
  const step = (dir: number) => {
    if (mode === 'week') return setAnchor(addDays(anchor, 7 * dir));
    const d = new Date(`${anchor.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + dir);
    setAnchor(d.toISOString().slice(0, 10));
  };
  const title = mode === 'month'
    ? new Date(`${anchor.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : `Week of ${formatDate(start)}`;

  return (
    <div className="card p-2">
      <div className="mb-2 flex items-center gap-2">
        <button className="tool" aria-label="Previous" onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></button>
        <button className="tool" aria-label="Next" onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></button>
        <h2 className="flex-1 font-semibold">{title}</h2>
        {(['month', 'week'] as const).map((m) => <button key={m} className={`tool px-2 ${mode === m ? 'on' : ''}`} onClick={() => setMode(m)}>{m}</button>)}
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg bg-line text-xs">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="bg-panel py-1 text-center font-medium text-muted">{d}</div>)}
        {cells.map((date) => (
          <div key={date} className={`bg-panel p-1 ${mode === 'week' ? 'min-h-48' : 'min-h-16 sm:min-h-24'} ${mode === 'month' && date.slice(0, 7) !== anchor.slice(0, 7) ? 'opacity-40' : ''}`}>
            <div className={`mb-0.5 text-right ${date === todayIn(timezone) ? 'font-bold text-accent' : 'text-muted'}`}>{Number(date.slice(8))}</div>
            {days.filter((d) => d.date === date).map((d) => (
              <button key={d.id} className="mb-1 block w-full rounded bg-accent/20 px-1 py-0.5 text-left" onClick={() => onOpen(d)}>
                <b>Day {d.dayNumber}</b>
                <span className="hidden truncate sm:block">{d.location?.name}</span>
                {mode === 'week' && (
                  <span className="block">
                    {formatTime(d.unitCall)}
                    {d.scenes.map((s) => <span key={s.id} className="block truncate">Sc {s.scene.number} {s.scene.locationText}</span>)}
                  </span>
                )}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Schedule() {
  const { project, canEdit, canExport } = useProject();
  const base = `/projects/${project.id}`;
  const key = ['p', project.id, 'schedule'];
  const refresh = [key];
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { confirm, toast } = useUi();
  const { data, error, isLoading } = useQuery({ queryKey: key, queryFn: () => api.get<ScheduleData>(`${base}/schedule`) });
  const [view, setView] = useState<'list' | 'calendar'>('list');
  const [dayForm, setDayForm] = useState<ShootDay | 'new' | null>(null);
  const [editing, setEditing] = useState<{ dayId: string; entryId: string } | null>(null);
  const [castDay, setCastDay] = useState<string | null>(null);

  const arrange = useAction((days: { id: string; sceneIds: string[] }[]) => api.put(`${base}/schedule/arrange`, { days }), refresh);
  const removeDay = useAction((id: string) => api.del(`${base}/shoot-days/${id}`), refresh, 'Day deleted');
  const add = useAction((v: { dayId: string; sceneId: string }) => api.post(`${base}/shoot-days/${v.dayId}/scenes`, { sceneId: v.sceneId }), refresh);
  const callSheet = useAction((shootDayId: string) => api.post(`${base}/call-sheets`, { shootDayId }), [['p', project.id, 'call-sheets']]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;

  const scheduled = new Set(data.days.flatMap((d) => d.scenes.map((s) => s.sceneId)));
  const unscheduled = data.scenes.filter((s) => !scheduled.has(s.id));
  const character = new Map(data.characters.map((c) => [c.id, c]));
  const castNames = (ids: string[]) => ids.map((id) => character.get(id)?.name).filter(Boolean).join(', ');
  const warnings = scheduleWarnings(
    data.days.map((d) => ({
      id: d.id,
      dayNumber: d.dayNumber,
      date: d.date,
      location: d.location,
      scenes: d.scenes.map((s) => ({
        id: s.id, sceneNumber: s.scene.number, startTime: s.startTime, endTime: s.endTime,
        cast: s.castIds.map((id) => {
          const c = character.get(id);
          return { key: c?.actorUserId || c?.actorName || id, label: c?.actorName || c?.name || 'Actor' };
        }),
      })),
    })),
  );

  /** Drag ids are "<container>|<sceneId>". */
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    const [from, sceneId] = String(active.id).split('|');
    const [to, overScene] = String(over.id).split('|');
    const lists = new Map(data.days.map((d) => [d.id, d.scenes.map((s) => s.sceneId)]));
    if (from === UNSCHEDULED && to === UNSCHEDULED) return;
    const source = lists.get(from);
    const target = lists.get(to);
    if (from === to && target) {
      const next = arrayMove(target, target.indexOf(sceneId), overScene ? target.indexOf(overScene) : target.length - 1);
      lists.set(to, next);
    } else {
      if (source) lists.set(from, source.filter((x) => x !== sceneId));
      if (target) {
        const next = target.filter((x) => x !== sceneId);
        next.splice(overScene ? next.indexOf(overScene) : next.length, 0, sceneId);
        lists.set(to, next);
      }
    }
    const changed = [...new Set([from, to])].filter((id) => id !== UNSCHEDULED).map((id) => ({ id, sceneIds: lists.get(id)! }));
    // Show the new order immediately; the server response confirms it.
    qc.setQueryData<ScheduleData>(key, (old) => {
      if (!old) return old;
      const entries = old.days.flatMap((d) => d.scenes);
      return {
        ...old,
        days: old.days.map((d) => ({
          ...d,
          scenes: lists.get(d.id)!.map((sid, order) => {
            const existing = entries.find((e) => e.sceneId === sid);
            return existing ? { ...existing, order } : { id: `tmp-${sid}`, sceneId: sid, order, startTime: '', endTime: '', notes: '', castIds: [], scene: old.scenes.find((s) => s.id === sid)! };
          }),
        })),
      };
    });
    arrange.mutate(changed);
  };

  const totals = (day: ShootDay) => {
    const pages = day.scenes.reduce((n, s) => n + s.scene.pageLength, 0);
    const minutes = day.scenes.reduce((n, s) => n + (s.startTime && s.endTime ? Math.max(0, toMinutes(s.endTime) - toMinutes(s.startTime)) : 0), 0);
    return `${day.scenes.length} scenes · ${formatEighths(pages)} pages · ${formatMinutes(minutes)}`;
  };

  const editingDay = data.days.find((d) => d.id === editing?.dayId);
  const editingEntry = editingDay?.scenes.find((s) => s.id === editing?.entryId);
  const casting = data.days.find((d) => d.id === castDay);
  const newDay = canEdit && <button className="btn-primary" onClick={() => setDayForm('new')}><Plus className="h-4 w-4" /> Shoot day</button>;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Shooting Schedule">
        {(['list', 'calendar'] as const).map((v) => <button key={v} className={`tool px-2 capitalize ${view === v ? 'on' : ''}`} onClick={() => setView(v)}>{v}</button>)}
        {canExport && <button className="btn-outline" onClick={() => download(`${base}/schedule/export`).catch((e) => toast(e.message, 'error'))}><Download className="h-4 w-4" /> PDF</button>}
        {newDay}
      </PageHeader>

      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        {Object.values(STRIP_COLORS).map((c) => <span key={c.label} className="rounded border border-black/20 px-2 py-0.5 text-gray-900" style={{ background: c.bg }}>{c.label}</span>)}
      </div>

      {warnings.length > 0 && (
        <div role="alert" className="mb-3 rounded-lg border border-amber-500 bg-amber-500/10 p-3 text-sm">
          <div className="mb-1 flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-amber-600" /> {warnings.length} scheduling warning(s)</div>
          <ul className="list-disc pl-6">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </div>
      )}

      {view === 'calendar' ? (
        <Calendar days={data.days} timezone={project.timezone} onOpen={(d) => setDayForm(canEdit ? d : null)} />
      ) : !data.days.length ? (
        <EmptyState icon={<CalendarDays className="h-8 w-8" />} title="No shoot days yet" action={newDay || undefined}>
          Create a shoot day, then drag scenes from your screenplay onto it.
        </EmptyState>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="space-y-4">
              {data.days.map((day) => (
                <section key={day.id} className="card p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <h2 className="font-semibold">Day {day.dayNumber} · {formatDate(day.date) || 'Date TBD'}</h2>
                      <p className="truncate text-xs text-muted">
                        {day.location?.name ?? 'Location TBD'} · Call {formatTime(day.unitCall) || '-'} · Shoot {formatTime(day.shootStart) || '-'} · Lunch {formatTime(day.lunch) || '-'} · Wrap {formatTime(day.wrap) || '-'}
                      </p>
                    </div>
                    <button className="btn-ghost py-1" onClick={() => setCastDay(day.id)}><Users className="h-3.5 w-3.5" /> Cast times</button>
                    {canEdit && (
                      <>
                        <button className="btn-outline py-1" disabled={callSheet.isPending} onClick={() => callSheet.mutate(day.id, { onSuccess: (r) => navigate(`/projects/${project.id}/call-sheets/${r.id}`) })}>
                          <ClipboardList className="h-3.5 w-3.5" /> Create call sheet
                        </button>
                        <button className="tool" aria-label={`Edit day ${day.dayNumber}`} onClick={() => setDayForm(day)}><Pencil className="h-3.5 w-3.5" /></button>
                        <button className="tool text-red-600" aria-label={`Delete day ${day.dayNumber}`} onClick={async () => (await confirm({ title: `Delete day ${day.dayNumber}?`, message: 'Its scenes go back to Unscheduled.' })) && removeDay.mutate(day.id)}><Trash2 className="h-3.5 w-3.5" /></button>
                      </>
                    )}
                  </div>
                  <DropList id={day.id} items={day.scenes.map((s) => `${day.id}|${s.sceneId}`)} empty={canEdit ? 'Drag scenes here' : 'No scenes'}>
                    {day.scenes.map((s) => (
                      <Strip
                        key={s.sceneId} id={`${day.id}|${s.sceneId}`} scene={s.scene} entry={s} cast={castNames(s.castIds)} disabled={!canEdit}
                        onEdit={() => setEditing({ dayId: day.id, entryId: s.id })}
                        onRemove={() => arrange.mutate([{ id: day.id, sceneIds: day.scenes.map((x) => x.sceneId).filter((x) => x !== s.sceneId) }])}
                      />
                    ))}
                  </DropList>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    {canEdit && unscheduled.length > 0 ? (
                      <select className="input w-52 py-1 text-xs" value="" aria-label={`Add scene to day ${day.dayNumber}`} onChange={(e) => e.target.value && add.mutate({ dayId: day.id, sceneId: e.target.value })}>
                        <option value="">+ Add scene…</option>
                        {unscheduled.map((s) => <option key={s.id} value={s.id}>{s.number}. {s.heading}</option>)}
                      </select>
                    ) : <span />}
                    <span className="text-xs font-semibold">{totals(day)}</span>
                  </div>
                </section>
              ))}
            </div>
            <aside className="card p-3 lg:sticky lg:top-16 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
              <h2 className="mb-2 text-sm font-semibold">Unscheduled scenes ({unscheduled.length})</h2>
              <DropList id={UNSCHEDULED} items={unscheduled.map((s) => `${UNSCHEDULED}|${s.id}`)} empty={data.scenes.length ? 'Everything is scheduled' : 'No scenes in the screenplay yet'}>
                {unscheduled.map((s) => <Strip key={s.id} id={`${UNSCHEDULED}|${s.id}`} scene={s} disabled={!canEdit} />)}
              </DropList>
            </aside>
          </div>
        </DndContext>
      )}

      {dayForm && <DayForm day={dayForm === 'new' ? null : dayForm} data={data} base={base} refresh={refresh} onClose={() => setDayForm(null)} />}
      {editingDay && editingEntry && <SceneForm day={editingDay} entry={editingEntry} characters={data.characters} base={base} refresh={refresh} canEdit={canEdit} onClose={() => setEditing(null)} />}
      {casting && <CastTimes day={casting} characters={data.characters} base={base} refresh={refresh} canEdit={canEdit} onClose={() => setCastDay(null)} />}
    </div>
  );
}
