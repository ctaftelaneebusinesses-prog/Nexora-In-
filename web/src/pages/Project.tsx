import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard, BookOpen, ScrollText, MapPin, CalendarDays, ClipboardList, Camera, Images, Users, ArrowLeft, Share2, Upload, Trash2,
  Columns3, Contact2,
} from 'lucide-react';
import { formatDateTime, PROJECT_STATUSES, PROJECT_TYPES, PROJECT_TYPE_LABELS } from '@nexora/shared';
import { api, uploadFiles } from '../lib/api';
import { useAction, useDraft, useMe, usePresence, useSocketEvent } from '../lib/hooks';
import type { BeatSheetData, CastCrew, ProjectDetail, SceneLink } from '../lib/types';
import { navItem, Shell } from '../components/Layout';
import { ShareDialog, ShareList } from '../components/ShareDialog';
import { Avatar, AvatarStack, Badge, EmptyState, ErrorBox, Field, PageHeader, SaveIndicator, Spinner, useUi } from '../components/ui';
import { statusLabel } from './Dashboard';

export const useProject = () => useOutletContext<{ project: ProjectDetail; canEdit: boolean; canExport: boolean }>();

interface Section { path: string; label: string; icon: typeof Users }
const GROUPS: { title: string; items: Section[] }[] = [
  { title: '', items: [{ path: '', label: 'Overview', icon: LayoutDashboard }] },
  { title: 'Write', items: [
    { path: 'screenplay', label: 'Script', icon: ScrollText },
    { path: 'beats', label: 'Beat Sheet', icon: Columns3 },
    { path: 'story', label: 'Story', icon: BookOpen },
  ] },
  { title: 'Plan', items: [
    { path: 'cast-crew', label: 'Cast & Crew', icon: Contact2 },
    { path: 'locations', label: 'Locations', icon: MapPin },
    { path: 'storyboard', label: 'Storyboard', icon: Images },
    { path: 'shots', label: 'Shot List', icon: Camera },
  ] },
  { title: 'Shoot', items: [
    { path: 'schedule', label: 'Schedule', icon: CalendarDays },
    { path: 'call-sheets', label: 'Call Sheets', icon: ClipboardList },
  ] },
  { title: 'Manage', items: [{ path: 'team', label: 'Team & Sharing', icon: Users }] },
];

export function ProjectLayout() {
  const { projectId } = useParams();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [sharing, setSharing] = useState(false);
  const { data: project, error, isLoading } = useQuery({
    queryKey: ['p', projectId, 'info'],
    queryFn: () => api.get<ProjectDetail>(`/projects/${projectId}`),
    retry: false,
  });
  const { people } = usePresence(project?.access ? `project:${projectId}` : null);
  useSocketEvent<{ projectId: string; by?: string }>('changed', (e) => {
    if (e.projectId === projectId && e.by !== me?.user.id) void qc.invalidateQueries({ queryKey: ['p', projectId] });
  });

  if (isLoading) return <Shell><Spinner /></Shell>;
  if (error || !project)
    return (
      <Shell>
        <ErrorBox error={error} />
        <Link to="/" className="btn-outline ml-6">Back to dashboard</Link>
      </Shell>
    );

  const access = project.access;
  const scripts = project.documents.filter((d) => d.kind === 'SCREENPLAY');
  // Someone given only individual documents sees only the writing sections they have.
  const allowed = (path: string) =>
    access || (path === 'story' ? project.documents.some((d) => d.kind !== 'SCREENPLAY') : path === 'screenplay' && scripts.length > 0);
  // With a single script, "Script" opens it straight away.
  const href = (path: string) =>
    path === 'screenplay' && scripts.length === 1
      ? `/projects/${projectId}/documents/${scripts[0].id}`
      : `/projects/${projectId}${path ? `/${path}` : ''}`;

  const nav = (
    <>
      <Link to="/" className="mb-3 flex items-center gap-1.5 px-1 text-xs text-slate-400 hover:text-white"><ArrowLeft className="h-3.5 w-3.5" /> All projects</Link>
      <div className="mb-4 rounded-xl border border-white/10 bg-white/[0.04] p-3">
        <div className="flex items-center gap-3">
          {project.coverUrl ? (
            <img src={project.coverUrl} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover ring-2 ring-white/15" />
          ) : (
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-copper-400 to-copper-700 text-sm font-bold">{project.title.slice(0, 2).toUpperCase()}</span>
          )}
          <div className="min-w-0">
            <div className="truncate text-base font-semibold text-white" title={project.title}>{project.title}</div>
            <div className="truncate text-xs text-slate-400">{PROJECT_TYPE_LABELS[project.type as keyof typeof PROJECT_TYPE_LABELS]}</div>
            <div className="truncate text-xs text-slate-500">{formatDateTime(project.updatedAt, project.timezone)}</div>
          </div>
        </div>
        {access?.canManage && (
          <button className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-copper-500 py-2 text-[13px] font-semibold text-white hover:bg-copper-400" onClick={() => setSharing(true)}>
            <Share2 className="h-3.5 w-3.5" /> Share project
          </button>
        )}
      </div>
      {GROUPS.map((group) => {
        const items = group.items.filter((i) => allowed(i.path));
        if (!items.length) return null;
        return (
          <div key={group.title} className="pb-2">
            {group.title && <div className="px-3 pb-1 pt-1 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-600">{group.title}</div>}
            {items.map(({ path, label, icon: Icon }) => (
              <NavLink key={path} to={href(path)} end={!path} className={navItem}>
                <Icon className="h-[18px] w-[18px]" /> {label}
              </NavLink>
            ))}
          </div>
        );
      })}
    </>
  );

  const heading = (
    <div className="flex items-center gap-3">
      <span className="hidden text-muted sm:inline"><Link to="/" className="hover:text-ink">Projects</Link> /</span>
      <span className="truncate">{project.title}</span>
      {access && !access.canEdit && <Badge color="amber">View only</Badge>}
      <span className="ml-auto hidden items-center gap-3 sm:flex">
        {people.length > 1 && <span className="flex items-center gap-1.5 text-xs font-medium text-green-600"><span className="h-1.5 w-1.5 rounded-full bg-green-500" /> {people.length} online</span>}
        <AvatarStack people={project.people} />
      </span>
    </div>
  );

  return (
    <Shell nav={nav} heading={heading}>
      <Outlet context={{ project, canEdit: !!access?.canEdit, canExport: !!access?.canExport }} />
      {sharing && (
        <ShareDialog title={`Share "${project.title}"`} url={`/projects/${project.id}/shares`} invalidate={[['p', project.id]]} onClose={() => setSharing(false)} />
      )}
    </Shell>
  );
}

export function Overview() {
  const { project, canEdit } = useProject();
  const { data: me } = useMe();
  const { confirm } = useUi();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const base = `/projects/${project.id}`;
  const form = useDraft(
    project.access ? project : undefined,
    async (p) => {
      if (!p.title.trim()) throw new Error('Title is required.');
      const { title, type, logline, genre, language, status, director, producer } = p;
      await api.patch(base, { title, type, logline, genre, language, status, director, producer });
      await qc.invalidateQueries({ queryKey: ['p', project.id] });
    },
  );
  const activity = useQuery({
    queryKey: ['p', project.id, 'activity'],
    queryFn: () => api.get<{ id: string; userName: string; action: string; createdAt: string }[]>(`${base}/activity`),
    enabled: !!project.access,
  });
  const cover = useAction((file: File) => {
    const body = new FormData();
    body.append('image', file);
    return uploadFiles(`${base}/cover`, body);
  }, [['p', project.id], ['projects']], 'Cover updated');
  const remove = useAction(() => api.del(base), [['projects']], 'Project deleted');
  const draft = form.draft;

  if (!project.access || !draft)
    return <EmptyState title="You have access to specific documents">Open Story or Screenplay in the sidebar.</EmptyState>;

  const text = (key: 'title' | 'genre' | 'language' | 'director' | 'producer', label: string) => (
    <Field label={label}><input className="input" value={draft[key]} disabled={!canEdit} onChange={(e) => form.update({ [key]: e.target.value })} /></Field>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="relative overflow-hidden rounded-2xl bg-[#14181f] text-white">
        {project.coverUrl && <img src={project.coverUrl} alt="Project cover" className="absolute inset-0 h-full w-full object-cover opacity-35" />}
        <div className="relative flex flex-wrap items-end justify-between gap-4 bg-gradient-to-r from-black/70 to-transparent p-6 sm:p-8">
          <div className="min-w-0 max-w-2xl">
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-copper-300">
              {[PROJECT_TYPE_LABELS[project.type as keyof typeof PROJECT_TYPE_LABELS], project.genre, statusLabel(project.status)].filter(Boolean).join('  ·  ')}
            </div>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">{project.title}</h1>
            {project.logline && <p className="mt-2 text-sm text-slate-300">{project.logline}</p>}
          </div>
          {canEdit && (
            <label className="btn cursor-pointer bg-white/10 text-white backdrop-blur hover:bg-white/20">
              <Upload className="h-4 w-4" /> {cover.isPending ? 'Uploading…' : 'Cover image'}
              <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,.heic" onChange={(e) => e.target.files?.[0] && cover.mutate(e.target.files[0])} />
            </label>
          )}
        </div>
      </div>

      <Progress projectId={project.id} />

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card h-fit p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">Project details</h2><SaveIndicator status={form.status} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            {text('title', 'Title')}
            <Field label="Type">
              <select className="input" value={draft.type} disabled={!canEdit} onChange={(e) => form.update({ type: e.target.value })}>
                {PROJECT_TYPES.map((t) => <option key={t} value={t}>{PROJECT_TYPE_LABELS[t]}</option>)}
              </select>
            </Field>
            {text('genre', 'Genre')}
            {text('language', 'Language')}
            {text('director', 'Director')}
            {text('producer', 'Producer')}
            <Field label="Status">
              <select className="input" value={draft.status} disabled={!canEdit} onChange={(e) => form.update({ status: e.target.value })}>
                {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </select>
            </Field>
            <Field label="Logline" className="sm:col-span-2"><textarea className="input" rows={3} value={draft.logline} disabled={!canEdit} onChange={(e) => form.update({ logline: e.target.value })} /></Field>
            {project.access.canManage && (
              <button
                className="btn-ghost justify-self-start text-red-600 sm:col-span-2"
                onClick={async () => {
                  if (await confirm({ title: `Delete "${project.title}"?`, message: 'All documents, schedules, call sheets, shots and storyboards in this project are permanently deleted.', confirmLabel: 'Delete project' }))
                    remove.mutate(undefined, { onSuccess: () => navigate('/') });
                }}
              >
                <Trash2 className="h-4 w-4" /> Delete project
              </button>
            )}
          </div>
        </section>
        <aside className="card h-fit p-5">
          <h2 className="mb-3 font-semibold">Recent activity</h2>
          <ul className="scroll-thin max-h-[28rem] space-y-3 overflow-y-auto text-sm">
            {activity.data?.map((a) => (
              <li key={a.id} className="flex gap-2.5">
                <Avatar name={a.userName} size={26} />
                <div className="min-w-0">
                  <div><b className="font-semibold">{a.userName}</b> {a.action}</div>
                  <div className="text-xs text-muted">{formatDateTime(a.createdAt, me?.workspace?.timezone ?? project.timezone)}</div>
                </div>
              </li>
            ))}
            {activity.data?.length === 0 && <li className="text-muted">No activity yet.</li>}
          </ul>
        </aside>
      </div>
    </div>
  );
}

/** Where the production stands, with a way straight to whatever is missing. */
function Progress({ projectId }: { projectId: string }) {
  const base = `/projects/${projectId}`;
  const scenes = useQuery({ queryKey: ['p', projectId, 'scene-links'], queryFn: () => api.get<SceneLink[]>(`${base}/scene-links`) });
  const cast = useQuery({ queryKey: ['p', projectId, 'cast-crew'], queryFn: () => api.get<CastCrew>(`${base}/cast-crew`) });
  const beats = useQuery({ queryKey: ['p', projectId, 'beatsheet'], queryFn: () => api.get<BeatSheetData>(`${base}/beatsheet`) });
  if (!scenes.data || !cast.data || !beats.data) return null;

  const list = scenes.data;
  const total = list.length;
  const characters = cast.data.characters.filter((c) => c.scenes.length);
  const played = characters.filter((c) => c.contactId).length;
  const located = list.filter((s) => s.location).length;
  const scheduled = list.filter((s) => s.days.length).length;
  const shotListed = list.filter((s) => s.shots.length).length;
  const boarded = list.filter((s) => s.frames.length).length;
  const sheets = new Set(list.flatMap((s) => s.days.flatMap((d) => d.callSheets.map((c) => c.id)))).size;
  const beatsInScript = beats.data.beats.filter((b) => b.scene).length;

  const steps: { label: string; done: number; of: number; to: string; icon: typeof Users; todo: string }[] = [
    { label: 'Beats in script', done: beatsInScript, of: beats.data.beats.length, to: 'beats', icon: Columns3, todo: 'beats are not in the script yet' },
    { label: 'Characters cast', done: played, of: characters.length, to: 'cast-crew', icon: Contact2, todo: 'characters have no actor' },
    { label: 'Scenes with a location', done: located, of: total, to: 'locations', icon: MapPin, todo: 'scenes have no location' },
    { label: 'Scenes shot-listed', done: shotListed, of: total, to: 'shots', icon: Camera, todo: 'scenes have no shots' },
    { label: 'Scenes storyboarded', done: boarded, of: total, to: 'storyboard', icon: Images, todo: 'scenes have no frames' },
    { label: 'Scenes scheduled', done: scheduled, of: total, to: 'schedule', icon: CalendarDays, todo: 'scenes are not scheduled' },
  ];

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-4">
        <h2 className="font-semibold">Production progress</h2>
        <span className="text-sm text-muted">{total} scenes · {sheets} call sheet{sheets === 1 ? '' : 's'}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {steps.map(({ label, done, of, to, icon: Icon, todo }) => (
          <Link key={label} to={`${base}/${to}`} className="card-link p-4">
            <div className="flex items-center gap-3">
              <span className="rounded-xl bg-accent/10 p-2.5 text-accent"><Icon className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <div className="eyebrow truncate">{label}</div>
                <div className="text-xl font-bold">{done}<span className="text-sm font-medium text-muted"> / {of}</span></div>
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line/70">
              <div className={`h-full rounded-full ${of && done === of ? 'bg-green-500' : 'bg-accent'}`} style={{ width: of ? `${(done / of) * 100}%` : 0 }} />
            </div>
            <div className="mt-1.5 text-xs text-muted">{!of ? 'Nothing here yet' : done === of ? 'All done' : `${of - done} ${todo}`}</div>
          </Link>
        ))}
      </div>
    </section>
  );
}

// ---- Team & Sharing -----------------------------------------------------------

export function TeamSharing() {
  const { project } = useProject();
  const base = `/projects/${project.id}`;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Team & Sharing" subtitle="Who can view or edit this project">
        <Link to={`${base}/cast-crew`} className="btn-outline"><Contact2 className="h-4 w-4" /> Cast & Crew</Link>
      </PageHeader>
      <section className="card p-5">
        {project.access?.canManage ? (
          <ShareList url={`${base}/shares`} invalidate={[['p', project.id, 'info']]} />
        ) : (
          <ul className="space-y-2 text-sm">
            {project.people.map((p) => (
              <li key={p.id} className="flex items-center gap-2"><Avatar name={p.name} /> {p.name} <Badge>{p.permission?.toLowerCase()}</Badge></li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
