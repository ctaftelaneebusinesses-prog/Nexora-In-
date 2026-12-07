import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { ShareMember } from '../lib/types';
import { Avatar, Badge, EmptyState, ErrorBox, Modal, Spinner } from './ui';

/** Used both as the "Share" dialog and inline on the Team & Sharing page. `url` is the API share endpoint. */
export function ShareList({ url, invalidate, onSaved }: { url: string; invalidate: unknown[][]; onSaved?: () => void }) {
  const { data, error, isLoading } = useQuery({ queryKey: ['shares', url], queryFn: () => api.get<ShareMember[]>(url) });
  const [rows, setRows] = useState<ShareMember[]>([]);
  useEffect(() => void (data && setRows(data)), [data]);

  const save = useAction(
    () =>
      api.put(url, {
        shares: rows.filter((r) => r.permission).map((r) => ({ userId: r.userId, permission: r.permission, canExport: r.canExport })),
      }),
    [['shares', url], ...invalidate],
    'Sharing updated',
  );
  const set = (userId: string, change: Partial<ShareMember>) => setRows((all) => all.map((r) => (r.userId === userId ? { ...r, ...change } : r)));
  const changed = JSON.stringify(rows) !== JSON.stringify(data);

  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  if (!rows.length)
    return (
      <EmptyState title="No team members yet" action={<Link className="btn-primary" to="/team">Add team members</Link>}>
        Add people on the Team page first, then share with them here.
      </EmptyState>
    );
  return (
    <div>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.userId} className="flex flex-wrap items-center gap-3 py-2.5">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
              <input type="checkbox" className="h-4 w-4 accent-[#9c5f36]" checked={!!r.permission} onChange={(e) => set(r.userId, { permission: e.target.checked ? 'VIEW' : null })} />
              <Avatar name={r.name} />
              <span className="min-w-0 text-sm">
                <span className="block truncate font-medium">
                  {r.name} {r.status === 'INVITED' && <Badge color="amber">invited</Badge>}
                </span>
                <span className="block truncate text-xs text-muted">{[r.department, r.email].filter(Boolean).join(' · ')}</span>
              </span>
            </label>
            {r.permission && (
              <span className="flex items-center gap-2">
                {r.permission === 'VIEW' && (
                  <label className="flex items-center gap-1 text-xs text-muted">
                    <input type="checkbox" checked={r.canExport} onChange={(e) => set(r.userId, { canExport: e.target.checked })} /> can export PDF
                  </label>
                )}
                <select className="input w-24 py-1" value={r.permission} onChange={(e) => set(r.userId, { permission: e.target.value as 'VIEW' | 'EDIT' })} aria-label={`Permission for ${r.name}`}>
                  <option value="VIEW">View</option>
                  <option value="EDIT">Edit</option>
                </select>
              </span>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex justify-end">
        <button className="btn-primary" disabled={!changed || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onSaved })}>
          {save.isPending ? 'Saving…' : 'Save sharing'}
        </button>
      </div>
    </div>
  );
}

export function ShareDialog({ title, url, invalidate, onClose }: { title: string; url: string; invalidate: unknown[][]; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="mb-3 text-sm text-muted">Tick people to give them access. They get a notification and an email. Untick to revoke.</p>
      <ShareList url={url} invalidate={invalidate} onSaved={onClose} />
    </Modal>
  );
}
