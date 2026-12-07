import { FormEvent, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { UserPlus, Copy, Trash2, Send, Users } from 'lucide-react';
import { DEPARTMENTS, inviteSchema } from '@nexora/shared';
import { api } from '../lib/api';
import { useAction, useMe } from '../lib/hooks';
import { Avatar, Badge, EmptyState, ErrorBox, Field, Modal, PageHeader, Spinner, useUi } from '../components/ui';

interface Member { id: string; userId: string; name: string; email: string; phone: string; department: string; role: string; status: 'INVITED' | 'ACTIVE' | 'DISABLED' }
interface InviteResult { delivered: boolean; devInviteUrl?: string }

export function Team() {
  const { data, isLoading, error } = useQuery({ queryKey: ['team'], queryFn: () => api.get<Member[]>('/team') });
  const { confirm, toast } = useUi();
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState('');
  const key = [['team']];

  const afterInvite = (r: InviteResult) => {
    if (r.devInviteUrl) setLink(r.devInviteUrl);
    else toast(r.delivered ? 'Invitation emailed' : 'Added, but the email could not be sent. Check the SMTP settings.', r.delivered ? 'ok' : 'error');
  };
  const invite = useAction((body: unknown) => api.post<InviteResult>('/team', body), key);
  const resend = useAction((id: string) => api.post<InviteResult>(`/team/${id}/resend`), key);
  const update = useAction(({ id, ...body }: { id: string; active?: boolean; department?: string }) => api.patch(`/team/${id}`, body), key);
  const remove = useAction((id: string) => api.del(`/team/${id}`), key, 'Member removed');

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = inviteSchema.safeParse(Object.fromEntries(new FormData(e.currentTarget)));
    if (!parsed.success) return toast(`${String(parsed.error.issues[0].path[0])}: ${parsed.error.issues[0].message}`, 'error');
    invite.mutate(parsed.data, {
      onSuccess: (r) => {
        setAdding(false);
        afterInvite(r);
      },
    });
  };

  const { data: me } = useMe();
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const add = <button className="btn-primary" onClick={() => setAdding(true)}><UserPlus className="h-4 w-4" /> Add member</button>;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Team" subtitle={`Everyone in ${me?.workspace?.name}. Access to projects is granted separately with Share.`}>{add}</PageHeader>
      {data.length <= 1 && <div className="mb-4"><EmptyState icon={<Users className="h-8 w-8" />} title="Invite your crew" action={add}>Writers, ADs, DOP, actors, editors. They get an email to set a password and join.</EmptyState></div>}
      <ul className="card divide-y divide-line">
        {data.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-3 p-3">
            <Avatar name={m.name} size={36} />
            <div className="min-w-0 flex-1 basis-48">
              <div className="truncate text-sm font-semibold">{m.name}</div>
              <div className="truncate text-xs text-muted">{[m.email, m.phone].filter(Boolean).join(' · ')}</div>
            </div>
            {m.role === 'OWNER' ? (
              <Badge color="blue">Owner</Badge>
            ) : (
              <>
                <select className="input w-36 py-1" value={m.department} onChange={(e) => update.mutate({ id: m.id, department: e.target.value })} aria-label={`Department of ${m.name}`}>
                  <option value="">Department…</option>
                  {[...new Set([...DEPARTMENTS, m.department].filter(Boolean))].map((d) => <option key={d}>{d}</option>)}
                </select>
                <Badge color={m.status === 'ACTIVE' ? 'green' : m.status === 'INVITED' ? 'amber' : 'red'}>{m.status.toLowerCase()}</Badge>
                {m.status === 'INVITED' && (
                  <button className="btn-ghost" onClick={() => resend.mutate(m.id, { onSuccess: afterInvite })}><Send className="h-3.5 w-3.5" /> Resend</button>
                )}
                <button
                  className="btn-ghost"
                  onClick={async () => {
                    if (m.status !== 'DISABLED' && !(await confirm({ title: `Deactivate ${m.name}?`, message: 'They lose access immediately. You can reactivate them later.', confirmLabel: 'Deactivate' }))) return;
                    update.mutate({ id: m.id, active: m.status === 'DISABLED' });
                  }}
                >
                  {m.status === 'DISABLED' ? 'Reactivate' : 'Deactivate'}
                </button>
                <button
                  className="tool text-red-600"
                  aria-label={`Remove ${m.name}`}
                  onClick={async () => {
                    if (await confirm({ title: `Remove ${m.name}?`, message: 'They are removed from the team and from everything shared with them.', confirmLabel: 'Remove' })) remove.mutate(m.id);
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>

      {adding && (
        <Modal title="Add team member" onClose={() => setAdding(false)}>
          <form onSubmit={submit} className="space-y-3">
            <Field label="Name"><input className="input" name="name" required autoFocus /></Field>
            <Field label="Email"><input className="input" name="email" type="email" required /></Field>
            <Field label="Phone (with country code, for WhatsApp)"><input className="input" name="phone" placeholder="+91 98765 43210" /></Field>
            <Field label="Department / role">
              <input className="input" name="department" list="departments" placeholder="DOP" />
              <datalist id="departments">{DEPARTMENTS.map((d) => <option key={d} value={d} />)}</datalist>
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-outline" onClick={() => setAdding(false)}>Cancel</button>
              <button className="btn-primary" disabled={invite.isPending}>Send invite</button>
            </div>
          </form>
        </Modal>
      )}
      {link && (
        <Modal title="Invitation link (development)" onClose={() => setLink('')}>
          <p className="mb-2 text-sm text-muted">No mail server is configured, so share this link yourself. It expires in 7 days.</p>
          <div className="flex gap-2">
            <input className="input" readOnly value={link} onFocus={(e) => e.target.select()} />
            <button className="btn-outline" onClick={() => navigator.clipboard.writeText(link).then(() => toast('Copied'))}><Copy className="h-4 w-4" /></button>
          </div>
        </Modal>
      )}
    </div>
  );
}
