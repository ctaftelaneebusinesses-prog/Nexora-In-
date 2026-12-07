import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Mail, Phone, Plus, PlusCircle, ScrollText, Truck, UserRound, Users, Wrench } from 'lucide-react';
import { CATEGORY_DEPARTMENTS, CATEGORY_LABELS, CONTACT_CATEGORIES, ContactCategory } from '@nexora/shared';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { CastCrew, Contact, DirectoryEntry } from '../lib/types';
import { Avatar, Badge, EmptyState, ErrorBox, Field, Modal, PageHeader, Spinner, useUi } from '../components/ui';
import { useProject } from './Project';
import { sceneHref } from './BeatSheet';

const ICONS = { CAST: UserRound, CREW: Wrench, VENDOR: Truck } as const;
const SINGULAR = { CAST: 'cast member', CREW: 'crew member', VENDOR: 'vendor' } as const;

type Draft = Partial<Contact> & { category: ContactCategory; characterIds?: string[] };

function PersonForm({
  person, data, directory, onClose, onSave, onDelete, canEdit,
}: {
  person: Draft; data: CastCrew; directory: DirectoryEntry[]; canEdit: boolean;
  onClose: () => void; onSave: (body: Record<string, unknown>) => void; onDelete: () => void;
}) {
  const departments = CATEGORY_DEPARTMENTS[person.category];
  const [values, setValues] = useState({
    userId: person.userId ?? null,
    name: person.name ?? '',
    department: person.department || departments[0],
    role: person.role ?? '',
    phone: person.phone ?? '',
    email: person.email ?? '',
    notes: person.notes ?? '',
  });
  const [plays, setPlays] = useState(
    () => new Set(person.characterIds ?? data.characters.filter((c) => person.id && c.contactId === person.id).map((c) => c.id)),
  );
  const set = (change: Partial<typeof values>) => setValues({ ...values, ...change });
  const text = (k: 'name' | 'role' | 'phone' | 'email', label: string, extra: Record<string, unknown> = {}) => (
    <Field label={label}><input className="input" value={values[k]} disabled={!canEdit} onChange={(e) => set({ [k]: e.target.value })} {...extra} /></Field>
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ ...values, category: person.category, ...(person.category === 'CAST' ? { characterIds: [...plays] } : {}) });
  };
  return (
    <Modal title={person.id ? values.name || SINGULAR[person.category] : `New ${SINGULAR[person.category]}`} onClose={onClose}>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {!person.id && (
          <Field label="Pick from your team (optional)" className="sm:col-span-2">
            <select
              className="input"
              value={values.userId ?? ''}
              onChange={(e) => {
                const p = directory.find((x) => x.userId === e.target.value);
                set(p ? { userId: p.userId, name: p.name, phone: p.phone, email: p.email } : { userId: null });
              }}
            >
              <option value="">Someone outside the team</option>
              {directory.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </select>
          </Field>
        )}
        {text('name', 'Name', { required: true, autoFocus: true })}
        <Field label="Department">
          <select className="input" value={values.department} disabled={!canEdit} onChange={(e) => set({ department: e.target.value })}>
            {[...new Set([...departments, values.department])].map((d) => <option key={d}>{d}</option>)}
          </select>
        </Field>
        {person.category !== 'CAST' && text('role', person.category === 'VENDOR' ? 'Supplies' : 'Role')}
        {text('phone', 'Phone', { type: 'tel' })}
        {text('email', 'Email', { type: 'email' })}
        {person.category === 'CAST' && (
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 text-xs font-medium text-muted">Plays these characters from the script</legend>
            {data.characters.length ? (
              <div className="scroll-thin flex max-h-36 flex-wrap gap-2 overflow-y-auto">
                {data.characters.map((c) => {
                  const taken = data.contacts.find((x) => x.id === c.contactId && x.id !== person.id);
                  return (
                    <label key={c.id} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm ${plays.has(c.id) ? 'border-accent bg-accent/10' : 'border-line'}`}>
                      <input type="checkbox" checked={plays.has(c.id)} disabled={!canEdit} onChange={(e) => setPlays((s) => { const next = new Set(s); e.target.checked ? next.add(c.id) : next.delete(c.id); return next; })} />
                      {c.name}
                      {taken && <span className="text-xs text-muted">(now {taken.name})</span>}
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-muted">Characters appear here once you write them in the script.</p>
            )}
          </fieldset>
        )}
        <Field label="Notes" className="sm:col-span-2"><textarea className="input" rows={2} value={values.notes} disabled={!canEdit} onChange={(e) => set({ notes: e.target.value })} /></Field>
        {canEdit && (
          <div className="flex gap-2 sm:col-span-2">
            {person.id && <button type="button" className="btn-ghost text-red-600" onClick={onDelete}>Remove</button>}
            <button type="button" className="btn-outline ml-auto" onClick={onClose}>Cancel</button>
            <button className="btn-primary">Save</button>
          </div>
        )}
      </form>
    </Modal>
  );
}

export function CastCrewPage() {
  const { project, canEdit } = useProject();
  const { confirm } = useUi();
  const base = `/projects/${project.id}`;
  const key = ['p', project.id, 'cast-crew'];
  const query = useQuery({ queryKey: key, queryFn: () => api.get<CastCrew>(`${base}/cast-crew`) });
  const directory = useQuery({ queryKey: ['p', project.id, 'directory'], queryFn: () => api.get<DirectoryEntry[]>(`${base}/team-directory`) });
  const [params, setParams] = useSearchParams();
  const category = CONTACT_CATEGORIES.find((c) => c === params.get('category')) ?? null;
  const [editing, setEditing] = useState<Draft | null>(null);
  const refresh = [['p', project.id]];
  const save = useAction(({ id, ...body }: Record<string, unknown>) => (id ? api.patch(`${base}/contacts/${id}`, body) : api.post(`${base}/contacts`, body)), refresh, 'Saved');
  const remove = useAction((id: string) => api.del(`${base}/contacts/${id}`), refresh, 'Removed');

  if (query.isLoading) return <Spinner />;
  if (!query.data) return <ErrorBox error={query.error} />;
  const data = query.data;
  const shown = category ? [category] : CONTACT_CATEGORIES;
  const open = category ?? 'CAST';
  const uncast = data.characters.filter((c) => !c.contactId && c.scenes.length);
  const actors = data.contacts.filter((c) => c.category === 'CAST');

  const rail = (value: ContactCategory | null, label: string, count: number, Icon: typeof Users) => (
    <div className={`flex shrink-0 items-center rounded-xl ${category === value ? 'bg-accent/12 text-accent' : 'text-ink hover:bg-line/50'}`}>
      <button className="flex flex-1 items-center gap-2.5 px-3 py-2.5 text-sm font-semibold" onClick={() => setParams(value ? { category: value } : {})}>
        <Icon className="h-4 w-4" /> {label} <span className="ml-auto pl-2 text-xs font-medium text-muted">{count}</span>
      </button>
      {value && canEdit && (
        <button className="mr-1.5 rounded-lg p-1 text-muted hover:text-accent" aria-label={`Add ${SINGULAR[value]}`} onClick={() => setEditing({ category: value })}><PlusCircle className="h-4 w-4" /></button>
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Cast & Crew" subtitle="Cast feeds the schedule and call sheets; crew is listed on every call sheet.">
        {canEdit && <button className="btn-primary" onClick={() => setEditing({ category: open })}><Plus className="h-4 w-4" /> Add {SINGULAR[open]}</button>}
      </PageHeader>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <nav className="card scroll-thin flex shrink-0 gap-1 overflow-x-auto p-2 lg:w-56 lg:flex-col" aria-label="Categories">
          {rail(null, 'All categories', data.contacts.length, Users)}
          {CONTACT_CATEGORIES.map((c) => <div key={c}>{rail(c, CATEGORY_LABELS[c], data.contacts.filter((x) => x.category === c).length, ICONS[c])}</div>)}
        </nav>

        <div className="min-w-0 flex-1 space-y-6">
          {shown.includes('CAST') && data.characters.length > 0 && (
            <section className="card overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <h2 className="font-semibold">Characters from the script</h2>
                {uncast.length ? <Badge color="amber">{uncast.length} not cast</Badge> : <Badge color="green">All cast</Badge>}
              </div>
              <div className="scroll-thin overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left">{['Character', 'Played by', 'Scenes', 'Shoot days'].map((h) => <th key={h} className="px-4 py-2">{h}</th>)}</tr></thead>
                  <tbody>
                    {data.characters.map((c) => (
                      <tr key={c.id} className="border-t border-line">
                        <td className="px-4 py-2 font-semibold">{c.name}</td>
                        <td className="px-4 py-2">
                          <select
                            className="input min-w-40 py-1.5"
                            disabled={!canEdit}
                            aria-label={`Actor for ${c.name}`}
                            value={c.contactId ?? ''}
                            onChange={(e) => {
                              if (e.target.value === 'new') return setEditing({ category: 'CAST', characterIds: [c.id] });
                              const person = actors.find((a) => a.id === (e.target.value || c.contactId));
                              if (!person) return;
                              const mine = data.characters.filter((x) => x.contactId === person.id && x.id !== c.id).map((x) => x.id);
                              save.mutate({ id: person.id, characterIds: e.target.value ? [...mine, c.id] : mine });
                            }}
                          >
                            <option value="">Not cast</option>
                            {actors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                            <option value="new">+ New cast member…</option>
                          </select>
                        </td>
                        <td className="px-4 py-2">
                          <span className="flex flex-wrap gap-1">
                            {c.scenes.map((s) => <Link key={s.blockId} to={sceneHref(project.id, s)} title={s.heading} className="rounded-md bg-raised px-2 py-0.5 text-xs font-semibold ring-1 ring-line hover:ring-accent">{s.number}</Link>)}
                            {!c.scenes.length && <span className="text-muted">None</span>}
                          </span>
                        </td>
                        <td className="px-4 py-2">
                          <span className="flex flex-wrap gap-1">
                            {c.days.map((d) => <Link key={d.id} to={`${base}/schedule`} className="rounded-md bg-accent/10 px-2 py-0.5 text-xs font-semibold text-accent">Day {d.dayNumber}</Link>)}
                            {!c.days.length && <span className="text-muted">Not scheduled</span>}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {shown.map((cat) => {
            const people = data.contacts.filter((c) => c.category === cat);
            const Icon = ICONS[cat];
            if (!category && !people.length) return null;
            return (
              <section key={cat}>
                <h2 className="eyebrow mb-2">{CATEGORY_LABELS[cat]} ({people.length})</h2>
                {!people.length && (
                  <EmptyState icon={<Icon className="h-6 w-6" />} title={`No ${CATEGORY_LABELS[cat].toLowerCase()} yet`} action={canEdit && <button className="btn-primary" onClick={() => setEditing({ category: cat })}><Plus className="h-4 w-4" /> Add {SINGULAR[cat]}</button>}>
                    {cat === 'CAST' ? 'Add your actors and link them to the characters in the script.' : cat === 'CREW' ? 'Crew listed here are filled into new call sheets.' : 'Keep equipment, catering and transport contacts here.'}
                  </EmptyState>
                )}
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {people.map((p) => {
                    const roles = data.characters.filter((c) => c.contactId === p.id);
                    const days = [...new Set(roles.flatMap((r) => r.days.map((d) => d.dayNumber)))].sort((a, b) => a - b);
                    return (
                      <button key={p.id} className="card-link p-4 text-left" onClick={() => setEditing(p)}>
                        <div className="flex items-center gap-3">
                          <Avatar name={p.name} size={40} />
                          <div className="min-w-0">
                            <div className="truncate font-semibold">{p.name}</div>
                            <div className="truncate text-xs text-muted">{[p.department, p.role].filter(Boolean).join(' · ')}</div>
                          </div>
                        </div>
                        <div className="mt-3 space-y-1 text-xs text-muted">
                          {p.phone && <div className="flex items-center gap-1.5"><Phone className="h-3 w-3" /> {p.phone}</div>}
                          {p.email && <div className="flex items-center gap-1.5 truncate"><Mail className="h-3 w-3 shrink-0" /> <span className="truncate">{p.email}</span></div>}
                          {roles.length > 0 && <div className="flex items-center gap-1.5 text-ink"><ScrollText className="h-3 w-3" /> {roles.map((r) => r.name).join(', ')}</div>}
                          {days.length > 0 && <div className="flex items-center gap-1.5"><CalendarDays className="h-3 w-3" /> Day {days.join(', ')}</div>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
          {!category && !data.contacts.length && (
            <EmptyState icon={<Users className="h-6 w-6" />} title="Add your cast and crew" action={canEdit && <button className="btn-primary" onClick={() => setEditing({ category: 'CREW' })}><Plus className="h-4 w-4" /> Add crew member</button>}>
              Use the + next to a category on the left.
            </EmptyState>
          )}
        </div>
      </div>

      {editing && (
        <PersonForm
          person={editing}
          data={data}
          directory={directory.data ?? []}
          canEdit={canEdit}
          onClose={() => setEditing(null)}
          onSave={(body) => save.mutate({ id: editing.id, ...body }, { onSuccess: () => setEditing(null) })}
          onDelete={async () => {
            if (await confirm({ title: `Remove ${editing.name}?`, message: 'Their characters become uncast. Call sheets already sent are not changed.', confirmLabel: 'Remove' })) {
              remove.mutate(editing.id!);
              setEditing(null);
            }
          }}
        />
      )}
    </div>
  );
}
