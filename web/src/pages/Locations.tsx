import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import { MapPin, Plus, Trash2, ArrowLeft, ImagePlus, Star, Crosshair, ScrollText } from 'lucide-react';
import { formatEighths, locationSchema } from '@nexora/shared';
import { api, uploadFiles } from '../lib/api';
import { useAction, useDraft } from '../lib/hooks';
import type { Location, Scene } from '../lib/types';
import { Badge, EmptyState, ErrorBox, Field, Modal, PageHeader, SaveIndicator, Spinner, useUi } from '../components/ui';
import { useProject } from './Project';
import { sceneHref } from './BeatSheet';

const MapPicker = lazy(() => import('../components/MapPicker'));

const PERMIT: Record<string, [string, 'green' | 'amber' | 'red' | 'gray']> = {
  APPROVED: ['Permit approved', 'green'],
  PENDING: ['Permit pending', 'amber'],
  REJECTED: ['Permit rejected', 'red'],
  NOT_REQUIRED: ['No permit needed', 'gray'],
};

export function LocationList() {
  const { project, canEdit } = useProject();
  const base = `/projects/${project.id}`;
  const navigate = useNavigate();
  const [adding, setAdding] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const list = useQuery({ queryKey: ['p', project.id, 'locations'], queryFn: () => api.get<Location[]>(`${base}/locations`) });
  const suggestions = useQuery({ queryKey: ['p', project.id, 'suggestions'], queryFn: () => api.get<{ name: string; sceneCount: number }[]>(`${base}/locations/suggestions`) });
  const create = useAction((name: string) => api.post(`${base}/locations`, { name }), [['p', project.id]], 'Location added');

  if (list.isLoading) return <Spinner />;
  if (list.error || !list.data) return <ErrorBox error={list.error} />;
  const addButton = canEdit && <button className="btn-primary" onClick={() => setAdding('')}><Plus className="h-4 w-4" /> Add location</button>;
  const offered = canEdit ? (suggestions.data ?? []).filter((s) => !dismissed.includes(s.name)) : [];

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Shoot Locations">{addButton}</PageHeader>
      {offered.length > 0 && (
        <div className="card mb-4 space-y-2 border-accent/60 p-3">
          <div className="text-sm font-medium">From your screenplay</div>
          <div className="flex flex-wrap gap-2">
            {offered.map((s) => (
              <span key={s.name} className="inline-flex items-center gap-2 rounded-lg border border-line px-2 py-1 text-sm">
                Add “{s.name}” as a location? <span className="text-xs text-muted">{s.sceneCount} scene(s)</span>
                <button className="font-semibold text-accent" disabled={create.isPending} onClick={() => create.mutate(s.name)}>Add</button>
                <button className="text-muted" onClick={() => setDismissed([...dismissed, s.name])}>Not now</button>
              </span>
            ))}
          </div>
        </div>
      )}
      {list.data.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.data.map((l) => (
            <Link key={l.id} to={l.id} className="card overflow-hidden hover:border-accent">
              <div className="aspect-video bg-line/50">
                {l.photos[0] ? <img src={l.photos[0].thumbUrl} alt="" className="h-full w-full object-cover" loading="lazy" /> : <div className="flex h-full items-center justify-center text-muted"><MapPin className="h-8 w-8" /></div>}
              </div>
              <div className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="truncate font-semibold">{l.name}</h3>
                  <Badge>{l.type === 'BOTH' ? 'INT/EXT' : l.type}</Badge>
                </div>
                <p className="line-clamp-1 text-sm text-muted">{l.address || 'No address yet'}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge color={PERMIT[l.permitStatus]?.[1]}>{PERMIT[l.permitStatus]?.[0]}</Badge>
                  <span className="text-xs text-muted">{l.scenes?.length ? `Scenes ${l.scenes.map((s) => s.number).join(', ')}` : 'No scenes linked'}</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <EmptyState icon={<MapPin className="h-8 w-8" />} title="No locations yet" action={addButton || undefined}>
          Add the places you plan to shoot, with photos, contacts, permits and the nearest hospital.
        </EmptyState>
      )}
      {adding !== null && (
        <Modal title="Add location" onClose={() => setAdding(null)}>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (adding.trim()) create.mutate(adding.trim(), { onSuccess: (r) => navigate(r.id) });
            }}
          >
            <Field label="Location name"><input className="input" autoFocus value={adding} onChange={(e) => setAdding(e.target.value)} required /></Field>
            <div className="flex justify-end"><button className="btn-primary" disabled={create.isPending}>Add and fill in details</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function LocationDetail() {
  const { project, canEdit } = useProject();
  const { locationId } = useParams();
  const base = `/projects/${project.id}`;
  const query = useQuery({ queryKey: ['p', project.id, 'location', locationId], queryFn: () => api.get<Location & { scenes: Scene[] }>(`${base}/locations/${locationId}`), retry: false });
  if (query.isLoading) return <Spinner />;
  if (query.error || !query.data) return <ErrorBox error={query.error} />;
  return <LocationForm key={query.data.id} location={query.data} canEdit={canEdit} base={base} projectId={project.id} />;
}

function LocationForm({ location, canEdit, base, projectId }: { location: Location & { scenes?: Scene[] }; canEdit: boolean; base: string; projectId: string }) {
  const url = `${base}/locations/${location.id}`;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { confirm, toast } = useUi();
  const [progress, setProgress] = useState<number | null>(null);
  const refresh = [['p', projectId]];
  const scenes = useQuery({ queryKey: ['p', projectId, 'scenes'], queryFn: () => api.get<Scene[]>(`${base}/scenes`) });

  const form = useDraft<Location>(location, async (l) => {
    const parsed = locationSchema.safeParse(l);
    if (!parsed.success) throw new Error(`${parsed.error.issues[0].path.join('.')}: ${parsed.error.issues[0].message}`);
    await api.patch(url, parsed.data);
    await qc.invalidateQueries({ queryKey: ['p', projectId, 'locations'] });
  });
  const d = form.draft!;

  const link = useAction((sceneIds: string[]) => api.put(`${url}/scenes`, { sceneIds }), refresh);
  const remove = useAction(() => api.del(url), refresh, 'Location deleted');
  const removePhoto = useAction((id: string) => api.del(`${url}/photos/${id}`), refresh);
  const reorder = useAction((ids: string[]) => api.put(`${url}/photos/order`, { ids }), refresh);

  const drop = useDropzone({
    accept: { 'image/jpeg': [], 'image/png': [], 'image/webp': [], 'image/heic': ['.heic', '.heif'] },
    maxSize: 20 * 1024 * 1024,
    disabled: !canEdit,
    onDropRejected: () => toast('Only images up to 20 MB (JPG, PNG, WebP, HEIC).', 'error'),
    onDropAccepted: async (files) => {
      const body = new FormData();
      files.slice(0, 20).forEach((f) => body.append('images', f));
      setProgress(0);
      try {
        await uploadFiles(`${url}/photos`, body, setProgress);
        await qc.invalidateQueries({ queryKey: ['p', projectId] });
      } catch (e) {
        toast((e as Error).message, 'error');
      } finally {
        setProgress(null);
      }
    },
  });

  const text = (key: 'name' | 'address' | 'mapUrl' | 'contactName' | 'contactPhone' | 'rent' | 'parking' | 'power', label: string, className = '') => (
    <Field label={label} className={className}><input className="input" disabled={!canEdit} value={d[key]} onChange={(e) => form.update({ [key]: e.target.value })} /></Field>
  );
  const hospital = (key: 'name' | 'address' | 'phone', label: string) => (
    <Field label={label}><input className="input" disabled={!canEdit} value={d.hospital[key] ?? ''} onChange={(e) => form.update({ hospital: { ...d.hospital, [key]: e.target.value } })} /></Field>
  );

  const setMapUrl = (mapUrl: string) => {
    // Pick coordinates out of a pasted Google Maps link.
    const m = mapUrl.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ?? mapUrl.match(/[@=](-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    form.update(m ? { mapUrl, lat: Number(m[1]), lng: Number(m[2]) } : { mapUrl });
  };

  const linked = new Set((location.scenes ?? []).map((s) => s.id));

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to=".." relative="path" className="tool" aria-label="Back to locations"><ArrowLeft className="h-4 w-4" /></Link>
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold">{d.name}</h1>
        <SaveIndicator status={form.status} />
        {canEdit && (
          <button
            className="btn-ghost text-red-600"
            onClick={async () => {
              if (await confirm({ title: `Delete "${location.name}"?`, message: 'Photos are deleted and scenes are unlinked.' })) remove.mutate(undefined, { onSuccess: () => navigate(`/projects/${projectId}/locations`) });
            }}
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        )}
      </div>

      <section className="card p-4">
        <h2 className="mb-2 font-semibold">Photos</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {location.photos.map((p, i) => (
            <div key={p.id} className="group relative aspect-video overflow-hidden rounded-lg border border-line">
              <a href={p.url} target="_blank" rel="noreferrer"><img src={p.thumbUrl} alt={`${location.name} ${i + 1}`} className="h-full w-full object-cover" loading="lazy" /></a>
              {i === 0 && <span className="absolute left-1 top-1"><Badge color="amber">Cover</Badge></span>}
              {canEdit && (
                <span className="absolute right-1 top-1 flex gap-1">
                  {i > 0 && <button className="rounded bg-black/60 p-1 text-white" title="Make cover" aria-label="Make cover" onClick={() => reorder.mutate([p.id, ...location.photos.filter((x) => x.id !== p.id).map((x) => x.id)])}><Star className="h-3.5 w-3.5" /></button>}
                  <button className="rounded bg-black/60 p-1 text-white" aria-label="Delete photo" onClick={async () => (await confirm({ title: 'Delete photo?', message: 'This cannot be undone.' })) && removePhoto.mutate(p.id)}><Trash2 className="h-3.5 w-3.5" /></button>
                </span>
              )}
            </div>
          ))}
          {canEdit && (
            <div {...drop.getRootProps()} className={`flex aspect-video cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed text-center text-xs text-muted ${drop.isDragActive ? 'border-accent bg-accent/10' : 'border-line'}`}>
              <input {...drop.getInputProps()} />
              <ImagePlus className="mb-1 h-6 w-6" />
              {progress !== null ? `Uploading ${progress}%` : 'Drop photos or click'}
            </div>
          )}
        </div>
        {!canEdit && !location.photos.length && <p className="text-sm text-muted">No photos.</p>}
      </section>

      <section className="card grid gap-3 p-4 sm:grid-cols-2">
        {text('name', 'Location name')}
        <Field label="Type">
          <select className="input" disabled={!canEdit} value={d.type} onChange={(e) => form.update({ type: e.target.value })}>
            <option value="INT">Interior</option><option value="EXT">Exterior</option><option value="BOTH">Both</option>
          </select>
        </Field>
        <Field label="Full address" className="sm:col-span-2"><textarea className="input" rows={2} disabled={!canEdit} value={d.address} onChange={(e) => form.update({ address: e.target.value })} /></Field>
        {text('contactName', 'Contact person')}
        {text('contactPhone', 'Contact phone')}
        <Field label="Permission / permit status">
          <select className="input" disabled={!canEdit} value={d.permitStatus} onChange={(e) => form.update({ permitStatus: e.target.value })}>
            {Object.entries(PERMIT).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </Field>
        {text('rent', 'Rent')}
        {text('parking', 'Parking')}
        {text('power', 'Power availability')}
        <Field label="Notes" className="sm:col-span-2"><textarea className="input" rows={3} disabled={!canEdit} value={d.notes} onChange={(e) => form.update({ notes: e.target.value })} /></Field>

        <div className="sm:col-span-2">
          <span className="mb-1 block text-xs font-medium text-muted">Available dates (leave empty if always available)</span>
          {d.availability.map((range, i) => (
            <div key={i} className="mb-1 flex flex-wrap items-center gap-2">
              {(['from', 'to'] as const).map((k) => (
                <input
                  key={k} type="date" className="input w-44" aria-label={`Available ${k}`} disabled={!canEdit} value={range[k]}
                  onChange={(e) => e.target.value !== undefined && form.update({ availability: d.availability.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)).filter((r) => r.from) })}
                />
              ))}
              {canEdit && <button className="tool" aria-label="Remove dates" onClick={() => form.update({ availability: d.availability.filter((_, j) => j !== i) })}><Trash2 className="h-3.5 w-3.5" /></button>}
            </div>
          ))}
          {canEdit && (
            <button className="btn-outline py-1" onClick={() => form.update({ availability: [...d.availability, { from: new Date().toISOString().slice(0, 10), to: '' }] })}>
              <Plus className="h-3.5 w-3.5" /> Add date range
            </button>
          )}
        </div>
      </section>

      <section className="card grid gap-3 p-4 sm:grid-cols-2">
        <h2 className="font-semibold sm:col-span-2">Map</h2>
        <Field label="Google Maps link" className="sm:col-span-2"><input className="input" disabled={!canEdit} value={d.mapUrl} onChange={(e) => setMapUrl(e.target.value)} placeholder="https://maps.google.com/…" /></Field>
        <Field label="Latitude"><input type="number" step="any" className="input" disabled={!canEdit} value={d.lat ?? ''} onChange={(e) => form.update({ lat: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <Field label="Longitude"><input type="number" step="any" className="input" disabled={!canEdit} value={d.lng ?? ''} onChange={(e) => form.update({ lng: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <div className="sm:col-span-2">
          <Suspense fallback={<Spinner label="Loading map…" />}>
            <MapPicker lat={d.lat} lng={d.lng} disabled={!canEdit} onPick={(lat, lng) => form.update({ lat, lng })} />
          </Suspense>
          <div className="mt-2 flex flex-wrap gap-2">
            {canEdit && (
              <button
                className="btn-outline py-1"
                onClick={() => navigator.geolocation.getCurrentPosition((p) => form.update({ lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }), () => toast('Could not get your position.', 'error'))}
              >
                <Crosshair className="h-3.5 w-3.5" /> Use my position
              </button>
            )}
            {d.lat != null && d.lng != null && <a className="btn-ghost py-1 text-accent" href={d.mapUrl || `https://www.google.com/maps?q=${d.lat},${d.lng}`} target="_blank" rel="noreferrer">Open in Google Maps</a>}
          </div>
        </div>
      </section>

      <section className="card grid gap-3 p-4 sm:grid-cols-3">
        <h2 className="font-semibold sm:col-span-3">Nearest hospital</h2>
        {hospital('name', 'Name')}
        {hospital('address', 'Address')}
        {hospital('phone', 'Phone')}
      </section>

      <section className="card p-4">
        <h2 className="mb-2 font-semibold">Scenes shot here</h2>
        {scenes.data?.length ? (
          <ul className="grid gap-1 sm:grid-cols-2">
            {scenes.data.map((s) => (
              <li key={s.id} className="flex items-center gap-2">
                <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                  <input
                    type="checkbox" disabled={!canEdit || link.isPending} checked={linked.has(s.id)}
                    onChange={(e) => link.mutate(e.target.checked ? [...linked, s.id] : [...linked].filter((x) => x !== s.id))}
                  />
                  <b>{s.number}.</b> <span className="truncate">{s.heading}</span> <span className="text-xs text-muted">{formatEighths(s.pageLength)}</span>
                </label>
                <Link to={sceneHref(projectId, s)} className="text-muted hover:text-accent" title="Open in script" aria-label={`Open scene ${s.number} in script`}><ScrollText className="h-3.5 w-3.5" /></Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Scenes appear here once your screenplay has scene headings.</p>
        )}
      </section>
    </div>
  );
}
