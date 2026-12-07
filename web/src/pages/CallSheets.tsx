import { ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Plus, Trash2, Copy, Download, Send, ArrowLeft, CloudSun, MessageCircle, Link2, GitBranch } from 'lucide-react';
import { CallSheetData, callSheetDataSchema, formatDate, formatDateTime, formatTime } from '@nexora/shared';
import { api, download } from '../lib/api';
import { useAction, useDraft } from '../lib/hooks';
import type { CallSheet, CallSheetSummary, Character, Contact, DirectoryEntry, Recipient, Schedule } from '../lib/types';
import { Badge, EmptyState, ErrorBox, Field, Modal, PageHeader, SaveIndicator, Spinner, useUi } from '../components/ui';
import { useProject } from './Project';

export function CallSheetList() {
  const { project, canEdit } = useProject();
  const base = `/projects/${project.id}`;
  const navigate = useNavigate();
  const { confirm } = useUi();
  const key = ['p', project.id, 'call-sheets'];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<CallSheetSummary[]>(`${base}/call-sheets`) });
  const schedule = useQuery({ queryKey: ['p', project.id, 'schedule'], queryFn: () => api.get<Schedule>(`${base}/schedule`), enabled: canEdit });
  const create = useAction((shootDayId: string | null) => api.post(`${base}/call-sheets`, { shootDayId }), [key]);
  const remove = useAction((id: string) => api.del(`${base}/call-sheets/${id}`), [key], 'Call sheet deleted');
  const open = (r: { id: string }) => navigate(r.id);

  if (list.isLoading) return <Spinner />;
  if (list.error || !list.data) return <ErrorBox error={list.error} />;
  const picker = canEdit && (
    <select
      className="input w-60"
      value=""
      aria-label="Create call sheet"
      onChange={(e) => e.target.value && create.mutate(e.target.value === 'blank' ? null : e.target.value, { onSuccess: open })}
    >
      <option value="">+ Create call sheet…</option>
      {schedule.data?.days.map((d) => <option key={d.id} value={d.id}>From Day {d.dayNumber} · {formatDate(d.date) || 'no date'}</option>)}
      <option value="blank">From scratch</option>
    </select>
  );

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Call Sheets">{picker}</PageHeader>
      {list.data.length ? (
        <ul className="card divide-y divide-line">
          {list.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 p-3">
              <Link to={s.id} className="min-w-0 flex-1 hover:text-accent">
                <div className="font-medium">Day {s.production.dayNumber} · {formatDate(s.production.date) || 'No date'} {s.version > 1 && <Badge>v{s.version}</Badge>}</div>
                <div className="text-xs text-muted">Crew call {formatTime(s.crewCall)}</div>
              </Link>
              {s.sentAt ? (
                <span className="flex gap-1">
                  <Badge color="blue">sent to {s.recipients}</Badge>
                  <Badge color="green">{s.confirmed} confirmed</Badge>
                  {s.declined > 0 && <Badge color="red">{s.declined} declined</Badge>}
                </span>
              ) : (
                <Badge color="amber">draft</Badge>
              )}
              {canEdit && (
                <button className="tool text-red-600" aria-label="Delete call sheet" onClick={async () => (await confirm({ title: 'Delete call sheet?', message: 'Links already sent to people stop working.' })) && remove.mutate(s.id)}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<ClipboardList className="h-8 w-8" />} title="No call sheets yet" action={picker || undefined}>
          Create one from a shoot day and everything is pre-filled: times, location, hospital, scenes, cast and crew.
        </EmptyState>
      )}
    </div>
  );
}

// ---- Editable tables -------------------------------------------------------

interface Column<T> { key: keyof T & string; label: string; type?: 'time' | 'text'; width?: string }

function Rows<T extends object>({ columns, rows, onChange, blank, disabled, addLabel, extra }: {
  columns: Column<T>[]; rows: T[]; onChange: (rows: T[]) => void; blank: () => T; disabled: boolean; addLabel?: string; extra?: ReactNode;
}) {
  return (
    <div>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr>{columns.map((c) => <th key={c.key} className="px-1.5 py-1 text-left text-xs font-medium uppercase text-muted">{c.label}</th>)}<th /></tr></thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="border-t border-line">
                  {columns.map((c) => (
                    <td key={c.key} className="px-0.5">
                      <input
                        type={c.type ?? 'text'}
                        className={`cell ${c.width ?? 'min-w-24'}`}
                        aria-label={c.label}
                        disabled={disabled}
                        value={String(row[c.key] ?? '')}
                        onChange={(e) => onChange(rows.map((r, j) => (j === i ? { ...r, [c.key]: e.target.value } : r)))}
                      />
                    </td>
                  ))}
                  <td>{!disabled && <button className="tool text-red-600" aria-label="Remove row" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!disabled && (
        <div className="mt-2 flex flex-wrap gap-2">
          {extra}
          {addLabel && <button className="btn-outline py-1" onClick={() => onChange([...rows, blank()])}><Plus className="h-3.5 w-3.5" /> {addLabel}</button>}
        </div>
      )}
    </div>
  );
}

const Section = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => (
  <section className="card p-4">
    <div className="mb-2 flex items-center justify-between gap-2"><h2 className="font-semibold">{title}</h2>{action}</div>
    {children}
  </section>
);

const rowId = () => `x${Math.random().toString(36).slice(2, 10)}`;

// ---- Send and status ----------------------------------------------------------

const whatsapp = (r: Recipient, d: CallSheetData) => {
  const digits = r.phone.replace(/\D/g, '');
  // Bare 10-digit numbers are assumed to be Indian mobiles.
  const phone = digits.length === 10 ? `91${digits}` : digits;
  const text = `Hi ${r.name}, call sheet for ${d.production.title} (Day ${d.production.dayNumber}, ${formatDate(d.production.date)}). Your call time: ${formatTime(r.callTime)}. View and confirm: ${r.url}`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
};

function SendDialog({ data, onSend, onClose, busy }: { data: CallSheetData; onSend: (keys: string[], message: string) => void; onClose: () => void; busy: boolean }) {
  const people = [
    ...data.cast.map((c) => ({ key: c.id, name: c.actor || c.character, role: `Cast · ${c.character}`, email: c.email, userId: c.userId })),
    ...data.crew.map((c) => ({ key: c.id, name: c.name, role: [c.department, c.role].filter(Boolean).join(' · '), email: c.email, userId: c.userId })),
  ];
  const [keys, setKeys] = useState(() => people.map((p) => p.key));
  const [message, setMessage] = useState('');
  return (
    <Modal
      title="Send call sheet"
      onClose={onClose}
      footer={<button className="btn-primary" disabled={!keys.length || busy} onClick={() => onSend(keys, message)}><Send className="h-4 w-4" /> {busy ? 'Sending…' : `Send to ${keys.length}`}</button>}
    >
      {people.length ? (
        <>
          <label className="mb-2 flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={keys.length === people.length} onChange={(e) => setKeys(e.target.checked ? people.map((p) => p.key) : [])} /> Everyone
          </label>
          <ul className="max-h-64 divide-y divide-line overflow-y-auto">
            {people.map((p) => (
              <li key={p.key}>
                <label className="flex items-center gap-2 py-1.5 text-sm">
                  <input type="checkbox" checked={keys.includes(p.key)} onChange={(e) => setKeys(e.target.checked ? [...keys, p.key] : keys.filter((k) => k !== p.key))} />
                  <span className="flex-1"><b>{p.name || '(no name)'}</b> <span className="text-xs text-muted">{p.role}</span></span>
                  {!p.email && !p.userId && <Badge color="amber">no email: use WhatsApp</Badge>}
                </label>
              </li>
            ))}
          </ul>
          <Field label="Message (optional)" className="mt-3"><textarea className="input" rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
        </>
      ) : (
        <p className="text-sm text-muted">Add cast or crew to the call sheet first.</p>
      )}
    </Modal>
  );
}

const STATUS: Record<Recipient['status'], 'blue' | 'amber' | 'green' | 'red'> = { SENT: 'blue', VIEWED: 'amber', CONFIRMED: 'green', DECLINED: 'red' };

// ---- Editor ----------------------------------------------------------------

export function CallSheetEditor() {
  const { project } = useProject();
  const { sheetId } = useParams();
  const query = useQuery({ queryKey: ['p', project.id, 'call-sheet', sheetId], queryFn: () => api.get<CallSheet>(`/projects/${project.id}/call-sheets/${sheetId}`), retry: false });
  if (query.isLoading) return <Spinner />;
  if (query.error || !query.data) return <ErrorBox error={query.error} />;
  return <Editor key={query.data.id} sheet={query.data} />;
}

function Editor({ sheet }: { sheet: CallSheet }) {
  const { project, canEdit, canExport } = useProject();
  const base = `/projects/${project.id}`;
  const url = `${base}/call-sheets/${sheet.id}`;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const [sending, setSending] = useState(false);
  const refresh = [['p', project.id, 'call-sheet', sheet.id], ['p', project.id, 'call-sheets']];
  const key = (r: string) => ['p', project.id, r];

  const form = useDraft(sheet.dataJson, async (data) => {
    const parsed = callSheetDataSchema.safeParse(data);
    if (!parsed.success) throw new Error(`${parsed.error.issues[0].path.join('.')}: ${parsed.error.issues[0].message}`);
    await api.put(url, { data: parsed.data });
    await qc.invalidateQueries({ queryKey: refresh[0] });
  });
  const d = form.draft!;
  const set = (change: Partial<CallSheetData>) => form.update(change);
  const off = !canEdit;

  const characters = useQuery({ queryKey: key('characters'), queryFn: () => api.get<Character[]>(`${base}/characters`) });
  const contacts = useQuery({ queryKey: key('contacts'), queryFn: () => api.get<Contact[]>(`${base}/contacts`) });
  const directory = useQuery({ queryKey: key('directory'), queryFn: () => api.get<DirectoryEntry[]>(`${base}/team-directory`) });

  const [weatherNote, setWeatherNote] = useState('');
  const place = d.locations.find((l) => l.lat != null && l.lng != null);
  const fetchWeather = async () => {
    if (!place || !d.production.date) return setWeatherNote('Set a date, and choose a location that has a map pin.');
    setWeatherNote('Fetching forecast…');
    try {
      const weather = await api.get<NonNullable<CallSheetData['weather']>>(`${base}/weather?lat=${place.lat}&lng=${place.lng}&date=${d.production.date}`);
      form.update({ weather });
      setWeatherNote('');
    } catch (e) {
      setWeatherNote((e as Error).message);
    }
  };
  // Fetch automatically when the date or location changes and we have no forecast yet.
  const weatherFor = `${d.production.date}|${place?.lat}|${place?.lng}`;
  const asked = useRef('');
  useEffect(() => {
    if (!canEdit || d.weather || !d.production.date || !place || asked.current === weatherFor) return;
    asked.current = weatherFor;
    void fetchWeather();
  });

  const send = useAction((v: { keys: string[]; message: string }) => api.post<{ sent: number; emailed: number }>(`${url}/send`, v), refresh);
  const duplicate = useAction((mode: 'copy' | 'version') => api.post(`${url}/duplicate`, { mode }), [key('call-sheets')]);
  const remove = useAction(() => api.del(url), [key('call-sheets')], 'Call sheet deleted');

  const time = (k: keyof CallSheetData['times'], label: string) => (
    <Field label={label}><input type="time" className="input" disabled={off} value={d.times[k]} onChange={(e) => set({ times: { ...d.times, [k]: e.target.value } })} /></Field>
  );
  const production = (k: 'title' | 'director' | 'producer' | 'date' | 'dayNumber' | 'totalDays', label: string, type = 'text') => (
    <Field label={label}>
      <input
        type={type} className="input" disabled={off} value={d.production[k]}
        onChange={(e) => set({ production: { ...d.production, [k]: type === 'number' ? Number(e.target.value) : e.target.value }, ...(k === 'date' ? { weather: null } : {}) })}
      />
    </Field>
  );
  const area = (value: string, label: string, onChange: (v: string) => void) => (
    <Field label={label}><textarea className="input" rows={2} disabled={off} value={value} onChange={(e) => onChange(e.target.value)} /></Field>
  );

  const addCast = (id: string) => {
    const c = characters.data?.find((x) => x.id === id);
    if (!c) return;
    set({ cast: [...d.cast, { id: c.id, userId: c.actorUserId, number: String(d.cast.length + 1), actor: c.actorName, character: c.name, email: c.email, phone: c.phone, pickup: '', makeup: '', wardrobe: '', onSet: d.times.shootingCall, remarks: '' }] });
  };
  const addCrew = (value: string) => {
    const contact = contacts.data?.find((c) => `c:${c.id}` === value);
    const member = directory.data?.find((m) => `t:${m.userId}` === value);
    if (contact) set({ crew: [...d.crew, { id: contact.id, userId: contact.userId, name: contact.name, department: contact.department, role: contact.role, callTime: d.times.crewCall, phone: contact.phone, email: contact.email }] });
    if (member) set({ crew: [...d.crew, { id: member.userId, userId: member.userId, name: member.name, department: member.department, role: member.department, callTime: d.times.crewCall, phone: member.phone, email: member.email }] });
  };

  const exportPdf = async () => {
    await form.flush();
    download(`${url}/export`).catch((e) => toast(e.message, 'error'));
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link to=".." relative="path" className="tool" aria-label="Back to call sheets"><ArrowLeft className="h-4 w-4" /></Link>
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold">Call sheet · Day {d.production.dayNumber} <span className="text-sm font-normal text-muted">v{sheet.version}</span></h1>
        {canEdit && <SaveIndicator status={form.status} />}
        {canExport && <button className="btn-outline" onClick={exportPdf}><Download className="h-4 w-4" /> PDF / Print</button>}
        {canEdit && (
          <>
            <button className="btn-outline" onClick={async () => { await form.flush(); duplicate.mutate('copy', { onSuccess: (r) => navigate(`../${r.id}`, { relative: 'path' }) }); }}><Copy className="h-4 w-4" /> Duplicate</button>
            <button className="btn-outline" onClick={async () => { await form.flush(); duplicate.mutate('version', { onSuccess: (r) => navigate(`../${r.id}`, { relative: 'path' }) }); }}><GitBranch className="h-4 w-4" /> New version</button>
            <button className="tool text-red-600" aria-label="Delete call sheet" onClick={async () => (await confirm({ title: 'Delete call sheet?', message: 'Links already sent stop working.' })) && remove.mutate(undefined, { onSuccess: () => navigate('..', { relative: 'path' }) })}><Trash2 className="h-4 w-4" /></button>
            <button className="btn-primary" onClick={async () => { await form.flush(); setSending(true); }}><Send className="h-4 w-4" /> Send</button>
          </>
        )}
      </div>

      {sheet.recipients.length > 0 && (
        <Section title="Responses">
          {sheet.editedSinceSent && <p className="mb-2 text-sm text-amber-600">You have edited this sheet since it was sent. People still see what you sent until you send it again.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-muted"><th className="py-1">Name</th><th>Call</th><th>Status</th><th>Sent</th><th>Viewed</th><th>Responded</th><th>Share</th></tr></thead>
              <tbody>
                {sheet.recipients.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="py-1.5 pr-2 font-medium">{r.name}</td>
                    <td className="pr-2">{formatTime(r.callTime)}</td>
                    <td className="pr-2"><Badge color={STATUS[r.status]}>{r.status.toLowerCase()}</Badge></td>
                    <td className="pr-2 text-xs">{formatDateTime(r.sentAt, project.timezone)}</td>
                    <td className="pr-2 text-xs">{formatDateTime(r.viewedAt, project.timezone) || '-'}</td>
                    <td className="pr-2 text-xs">{formatDateTime(r.respondedAt, project.timezone) || '-'}</td>
                    <td className="whitespace-nowrap">
                      {r.url && (
                        <>
                          <a className="tool text-green-600" href={whatsapp(r, d)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${r.name}`} title="Share on WhatsApp"><MessageCircle className="h-4 w-4" /></a>
                          <button className="tool" aria-label={`Copy link for ${r.name}`} title="Copy their link" onClick={() => navigator.clipboard.writeText(r.url!).then(() => toast('Link copied'))}><Link2 className="h-4 w-4" /></button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <Section title="Production">
        <div className="grid gap-3 sm:grid-cols-3">
          {production('title', 'Project title')}
          {production('director', 'Director')}
          {production('producer', 'Producer')}
          {production('date', 'Date', 'date')}
          {production('dayNumber', 'Shoot day', 'number')}
          {production('totalDays', 'of total days', 'number')}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {time('crewCall', 'General crew call')}
          {time('shootingCall', 'Shooting call')}
          {time('lunch', 'Lunch')}
          {time('wrap', 'Estimated wrap')}
        </div>
      </Section>

      <Section title="Location(s)" action={canEdit && (
        <button className="btn-outline py-1" onClick={() => set({ locations: [...d.locations, { name: '', address: '', mapUrl: '', parking: '', lat: null, lng: null, hospital: { name: '', address: '', phone: '' } }] })}><Plus className="h-3.5 w-3.5" /> Location</button>
      )}>
        {d.locations.map((l, i) => {
          const update = (change: Partial<typeof l>) => set({ locations: d.locations.map((x, j) => (j === i ? { ...x, ...change } : x)) });
          const input = (value: string, label: string, onChange: (v: string) => void) => <Field label={label}><input className="input" disabled={off} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
          return (
            <div key={i} className="mb-3 grid gap-2 border-b border-line pb-3 last:mb-0 last:border-0 last:pb-0 sm:grid-cols-3">
              {input(l.name, 'Name', (name) => update({ name }))}
              {input(l.address, 'Address', (address) => update({ address }))}
              {input(l.mapUrl, 'Map link', (mapUrl) => update({ mapUrl }))}
              {input(l.parking, 'Parking', (parking) => update({ parking }))}
              {input(l.hospital.name, 'Nearest hospital', (name) => update({ hospital: { ...l.hospital, name } }))}
              {input(l.hospital.phone, 'Hospital phone', (phone) => update({ hospital: { ...l.hospital, phone } }))}
              {input(l.hospital.address, 'Hospital address', (address) => update({ hospital: { ...l.hospital, address } }))}
              {canEdit && <button className="btn-ghost self-end text-red-600" onClick={() => set({ locations: d.locations.filter((_, j) => j !== i), weather: null })}>Remove location</button>}
            </div>
          );
        })}
        {!d.locations.length && <p className="text-sm text-muted">No location added.</p>}
        <h3 className="mb-1 mt-3 text-sm font-medium">Emergency contacts</h3>
        <Rows columns={[{ key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }]} rows={d.emergencyContacts} disabled={off} addLabel="Contact" blank={() => ({ name: '', phone: '' })} onChange={(emergencyContacts) => set({ emergencyContacts })} />
      </Section>

      <Section title="Weather" action={canEdit && <button className="btn-outline py-1" onClick={fetchWeather}><CloudSun className="h-3.5 w-3.5" /> Refresh forecast</button>}>
        {d.weather ? (
          <p className="text-sm">
            <b>{Math.round(d.weather.tempMin)}–{Math.round(d.weather.tempMax)}°C</b> · Rain {d.weather.rain}% · Sunrise {formatTime(d.weather.sunrise)} · Sunset {formatTime(d.weather.sunset)}
            <span className="ml-2 text-xs text-muted">Forecast: Open-Meteo.com</span>
          </p>
        ) : (
          <p className="text-sm text-muted">{weatherNote || 'No forecast yet. Needs a date and a location with a map pin.'}</p>
        )}
      </Section>

      <Section title="Scenes">
        <Rows
          columns={[{ key: 'number', label: 'Sc', width: 'w-14' }, { key: 'intExt', label: 'I/E', width: 'w-20' }, { key: 'location', label: 'Set / location' }, { key: 'dayNight', label: 'D/N', width: 'w-24' }, { key: 'description', label: 'Description', width: 'min-w-56' }, { key: 'pages', label: 'Pages', width: 'w-16' }, { key: 'cast', label: 'Cast #', width: 'w-20' }]}
          rows={d.scenes} disabled={off} addLabel="Scene" onChange={(scenes) => set({ scenes })}
          blank={() => ({ number: '', intExt: 'INT', location: '', dayNight: 'DAY', description: '', pages: '', cast: '' })}
        />
      </Section>

      <Section title="Cast">
        <Rows
          columns={[{ key: 'number', label: '#', width: 'w-10' }, { key: 'actor', label: 'Actor' }, { key: 'character', label: 'Character' }, { key: 'pickup', label: 'Pickup', type: 'time' }, { key: 'makeup', label: 'Make-up / hair', type: 'time' }, { key: 'wardrobe', label: 'Wardrobe', type: 'time' }, { key: 'onSet', label: 'On set', type: 'time' }, { key: 'email', label: 'Email', width: 'min-w-44' }, { key: 'phone', label: 'Phone', width: 'min-w-32' }, { key: 'remarks', label: 'Remarks', width: 'min-w-40' }]}
          rows={d.cast} disabled={off} onChange={(cast) => set({ cast })}
          addLabel="Other cast" blank={() => ({ id: rowId(), userId: null, number: '', actor: '', character: '', email: '', phone: '', pickup: '', makeup: '', wardrobe: '', onSet: '', remarks: '' })}
          extra={
            <select className="input w-52 py-1" value="" aria-label="Add from cast list" onChange={(e) => addCast(e.target.value)}>
              <option value="">Add from cast list…</option>
              {characters.data?.filter((c) => !d.cast.some((x) => x.id === c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}{c.actorName ? ` (${c.actorName})` : ''}</option>)}
            </select>
          }
        />
      </Section>

      <Section title="Crew">
        <Rows
          columns={[{ key: 'name', label: 'Name' }, { key: 'department', label: 'Department' }, { key: 'role', label: 'Role' }, { key: 'callTime', label: 'Call time', type: 'time' }, { key: 'phone', label: 'Phone', width: 'min-w-32' }, { key: 'email', label: 'Email', width: 'min-w-44' }]}
          rows={d.crew} disabled={off} onChange={(crew) => set({ crew })}
          addLabel="Other crew" blank={() => ({ id: rowId(), userId: null, name: '', department: '', role: '', callTime: d.times.crewCall, phone: '', email: '' })}
          extra={
            <select className="input w-52 py-1" value="" aria-label="Add from team or crew list" onChange={(e) => addCrew(e.target.value)}>
              <option value="">Add from team / crew list…</option>
              <optgroup label="Crew list">{contacts.data?.filter((c) => c.category === 'CREW' && !d.crew.some((x) => x.id === c.id)).map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>
              <optgroup label="Team">{directory.data?.filter((m) => !d.crew.some((x) => x.userId === m.userId)).map((m) => <option key={m.userId} value={`t:${m.userId}`}>{m.name}</option>)}</optgroup>
            </select>
          }
        />
      </Section>

      {(d.shots.length > 0 || canEdit) && (
        <Section title="Shots">
          <Rows columns={[{ key: 'scene', label: 'Sc', width: 'w-14' }, { key: 'shot', label: 'Shot', width: 'w-16' }, { key: 'size', label: 'Size', width: 'w-24' }, { key: 'description', label: 'Description', width: 'min-w-64' }]} rows={d.shots} disabled={off} addLabel="Shot" blank={() => ({ scene: '', shot: '', size: '', description: '' })} onChange={(shots) => set({ shots })} />
        </Section>
      )}

      <Section title="Requirements">
        <div className="grid gap-3 sm:grid-cols-2">
          {(['props', 'costumes', 'equipment', 'vehicles', 'catering'] as const).map((k) => (
            <div key={k}>{area(d.requirements[k], { props: 'Props', costumes: 'Costumes', equipment: 'Special equipment', vehicles: 'Vehicles', catering: 'Catering notes' }[k], (v) => set({ requirements: { ...d.requirements, [k]: v } }))}</div>
          ))}
        </div>
      </Section>

      <Section title="Notes">
        <div className="grid gap-3 sm:grid-cols-2">
          {area(d.notes, 'General notes', (notes) => set({ notes }))}
          {area(d.safetyNotes, 'Safety notes', (safetyNotes) => set({ safetyNotes }))}
        </div>
      </Section>

      {sending && (
        <SendDialog
          data={d}
          busy={send.isPending}
          onClose={() => setSending(false)}
          onSend={(keys, message) =>
            send.mutate({ keys, message }, {
              onSuccess: (r) => {
                setSending(false);
                toast(`Sent to ${r.sent} people (${r.emailed} by email)`);
              },
            })
          }
        />
      )}
    </div>
  );
}
