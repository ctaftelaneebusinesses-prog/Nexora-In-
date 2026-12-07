import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Clapperboard, FileText } from 'lucide-react';
import { DOC_KIND_LABELS, DocKind, PROJECT_TYPES, PROJECT_TYPE_LABELS, projectSchema } from '@nexora/shared';
import { api } from '../lib/api';
import { useAction, useMe } from '../lib/hooks';
import type { Project, ProjectCard } from '../lib/types';
import { AvatarStack, Badge, EmptyState, ErrorBox, Field, Modal, PageHeader, Spinner, useUi } from '../components/ui';

export const statusLabel = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

function Card({ p }: { p: ProjectCard }) {
  return (
    <Link to={`/projects/${p.id}`} className="card group overflow-hidden transition hover:border-accent hover:shadow-lg">
      <div className="aspect-video bg-gradient-to-br from-navy-700 to-navy-800">
        {p.coverUrl ? (
          <img src={p.coverUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full items-center justify-center text-copper-400"><Clapperboard className="h-10 w-10" /></div>
        )}
      </div>
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="truncate font-semibold group-hover:text-accent">{p.title}</h3>
          <Badge color={p.permission === 'VIEW' ? 'gray' : 'blue'}>{p.permission.toLowerCase()}</Badge>
        </div>
        <p className="mt-0.5 text-xs text-muted">
          {[PROJECT_TYPE_LABELS[p.type as keyof typeof PROJECT_TYPE_LABELS], p.language, statusLabel(p.status), p.workspaceName].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-2 line-clamp-2 min-h-10 text-sm text-muted">{p.logline || 'No logline yet.'}</p>
        {!!p.people.length && <div className="mt-3"><AvatarStack people={p.people} /></div>}
      </div>
    </Link>
  );
}

function NewProject({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { toast } = useUi();
  const create = useAction((body: unknown) => api.post<Project>('/projects', body), [['projects']]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = projectSchema.safeParse(Object.fromEntries(new FormData(e.currentTarget)));
    if (!parsed.success) return toast(`${String(parsed.error.issues[0].path[0])}: ${parsed.error.issues[0].message}`, 'error');
    create.mutate(parsed.data, { onSuccess: (p) => navigate(`/projects/${p.id}`) });
  };
  return (
    <Modal title="New project" onClose={onClose}>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="Title" className="sm:col-span-2"><input className="input" name="title" required autoFocus /></Field>
        <Field label="Type">
          <select className="input" name="type" defaultValue="SHORT">
            {PROJECT_TYPES.map((t) => <option key={t} value={t}>{PROJECT_TYPE_LABELS[t]}</option>)}
          </select>
        </Field>
        <Field label="Language"><input className="input" name="language" placeholder="Telugu" /></Field>
        <Field label="Genre" className="sm:col-span-2"><input className="input" name="genre" placeholder="Drama" /></Field>
        <Field label="Logline" className="sm:col-span-2"><textarea className="input" name="logline" rows={3} /></Field>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={create.isPending}>Create project</button>
        </div>
      </form>
    </Modal>
  );
}

export function Dashboard() {
  const { data: me } = useMe();
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['projects'],
    queryFn: () =>
      api.get<{
        owned: ProjectCard[];
        shared: ProjectCard[];
        sharedDocuments: { id: string; title: string; kind: DocKind; permission: string; projectId: string; projectTitle: string }[];
      }>('/projects'),
  });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const newButton = <button className="btn-primary" onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New project</button>;
  const grid = 'grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4';
  return (
    <div className="space-y-8">
      {me?.workspace && (
        <section>
          <PageHeader title="Your projects">{newButton}</PageHeader>
          {data.owned.length ? (
            <div className={grid}>{data.owned.map((p) => <Card key={p.id} p={p} />)}</div>
          ) : (
            <EmptyState icon={<Clapperboard className="h-8 w-8" />} title="Start your first project" action={newButton}>
              Create a feature, short, web series, ad or music video. Then write the story and screenplay, plan locations and schedule the shoot.
            </EmptyState>
          )}
        </section>
      )}
      <section>
        <PageHeader title="Shared with me" />
        {data.shared.length > 0 && <div className={grid}>{data.shared.map((p) => <Card key={p.id} p={p} />)}</div>}
        {data.sharedDocuments.length > 0 && (
          <ul className="card mt-4 divide-y divide-line">
            {data.sharedDocuments.map((d) => (
              <li key={d.id}>
                <Link to={`/projects/${d.projectId}/documents/${d.id}`} className="flex items-center gap-3 p-3 text-sm hover:bg-line/40">
                  <FileText className="h-4 w-4 text-accent" />
                  <span className="min-w-0 flex-1 truncate"><b>{d.title}</b> <span className="text-muted">· {d.projectTitle} · {DOC_KIND_LABELS[d.kind]}</span></span>
                  <Badge>{d.permission.toLowerCase()}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {!data.shared.length && !data.sharedDocuments.length && (
          <EmptyState title="Nothing shared with you yet">Projects and documents that others share with you will appear here.</EmptyState>
        )}
      </section>
      {creating && <NewProject onClose={() => setCreating(false)} />}
    </div>
  );
}
