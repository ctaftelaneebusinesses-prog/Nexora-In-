import { Suspense, lazy } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, ScrollText, Plus, Trash2 } from 'lucide-react';
import { DOC_KINDS, DOC_KIND_LABELS, DocKind, formatDateTime } from '@nexora/shared';
import { api } from '../lib/api';
import { useAction, useMe } from '../lib/hooks';
import type { DocumentData } from '../lib/types';
import { EmptyState, ErrorBox, PageHeader, Spinner, useUi } from '../components/ui';
import { useProject } from './Project';

const StoryEditor = lazy(() => import('./StoryEditor').then((m) => ({ default: m.StoryEditor })));
const ScreenplayEditor = lazy(() => import('./ScreenplayEditor').then((m) => ({ default: m.ScreenplayEditor })));

export function DocumentList({ screenplay }: { screenplay?: boolean }) {
  const { project, canEdit } = useProject();
  const { data: me } = useMe();
  const { confirm } = useUi();
  const navigate = useNavigate();
  const info = [['p', project.id]];
  const create = useAction((kind: DocKind) => api.post(`/projects/${project.id}/documents`, { kind }), info);
  const remove = useAction((id: string) => api.del(`/documents/${id}`), info, 'Document deleted');

  const docs = project.documents.filter((d) => (d.kind === 'SCREENPLAY') === !!screenplay);
  const open = (id: string) => `/projects/${project.id}/documents/${id}`;
  const add = (kind: DocKind) => create.mutate(kind, { onSuccess: (d) => navigate(open(d.id)) });
  const Icon = screenplay ? ScrollText : BookOpen;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={screenplay ? 'Screenplay' : 'Story & Script'} subtitle={screenplay ? 'Industry-format screenwriting' : 'Story, synopsis, treatment and notes'}>
        {canEdit &&
          (screenplay ? (
            <button className="btn-primary" onClick={() => add('SCREENPLAY')} disabled={create.isPending}><Plus className="h-4 w-4" /> New screenplay</button>
          ) : (
            <select className="input w-52" value="" aria-label="New document" onChange={(e) => e.target.value && add(e.target.value as DocKind)}>
              <option value="">+ New document…</option>
              {DOC_KINDS.filter((k) => k !== 'SCREENPLAY').map((k) => <option key={k} value={k}>{DOC_KIND_LABELS[k]}</option>)}
            </select>
          ))}
      </PageHeader>
      {docs.length ? (
        <ul className="card divide-y divide-line">
          {docs.map((d) => (
            <li key={d.id} className="flex items-center gap-3 p-3">
              <Icon className="h-5 w-5 shrink-0 text-accent" />
              <Link to={open(d.id)} className="min-w-0 flex-1 hover:text-accent">
                <div className="truncate font-medium">{d.title}</div>
                <div className="text-xs text-muted">{DOC_KIND_LABELS[d.kind]} · updated {formatDateTime(d.updatedAt, me?.workspace?.timezone ?? project.timezone)}</div>
              </Link>
              {canEdit && (
                <button
                  className="tool text-red-600"
                  aria-label={`Delete ${d.title}`}
                  onClick={async () => {
                    const message = screenplay ? 'The screenplay and its scenes are deleted, including their places in the schedule.' : 'The document and its history are permanently deleted.';
                    if (await confirm({ title: `Delete "${d.title}"?`, message })) remove.mutate(d.id);
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<Icon className="h-8 w-8" />} title={screenplay ? 'No screenplay yet' : 'No documents yet'}>
          {screenplay
            ? 'Start a screenplay. Its scenes feed the shooting schedule, call sheets, shot list and storyboard.'
            : 'Use the menu above to start a story, synopsis, treatment or notes.'}
        </EmptyState>
      )}
    </div>
  );
}

export function DocumentPage() {
  const { documentId } = useParams();
  const { project } = useProject();
  const { data, error, isLoading } = useQuery({
    queryKey: ['doc', documentId, 'content'],
    queryFn: () => api.get<DocumentData>(`/documents/${documentId}`),
    // The editor owns the content once loaded; live updates are handled by the editing session.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  if (isLoading) return <Spinner label="Opening document…" />;
  if (error || !data) return <ErrorBox error={error} />;
  if (data.projectId !== project.id) return <Navigate to={`/projects/${data.projectId}/documents/${data.id}`} replace />;
  const screenplay = data.kind === 'SCREENPLAY';
  const Editor = screenplay ? ScreenplayEditor : StoryEditor;
  return (
    <Suspense fallback={<Spinner />}>
      {/* Remount when permission changes so the editor switches between read-only and editable. */}
      <Editor key={`${data.id}:${data.access.canEdit}`} doc={data} backTo={`/projects/${project.id}/${screenplay ? 'screenplay' : 'story'}`} />
    </Suspense>
  );
}
