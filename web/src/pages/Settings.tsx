import { FormEvent } from 'react';
import { api } from '../lib/api';
import { useAction, useMe } from '../lib/hooks';
import { Field, PageHeader, Spinner } from '../components/ui';

const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

export function Settings() {
  const { data: me } = useMe();
  const save = useAction((body: Record<string, unknown>) => api.patch('/auth/me', body), [['me']], 'Saved');
  if (!me) return <Spinner />;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    if (!values.newPassword) {
      delete values.newPassword;
      delete values.currentPassword;
    }
    save.mutate(values, { onSuccess: () => form.querySelectorAll<HTMLInputElement>('input[type=password]').forEach((i) => (i.value = '')) });
  };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <PageHeader title="Settings" />
      <form onSubmit={submit} className="card space-y-3 p-5">
        <h2 className="font-semibold">Profile</h2>
        <Field label="Name"><input className="input" name="name" defaultValue={me.user.name} required /></Field>
        <Field label="Phone"><input className="input" name="phone" defaultValue={me.user.phone} /></Field>
        <Field label="Email"><input className="input" value={me.user.email} disabled /></Field>
        <button className="btn-primary" disabled={save.isPending}>Save profile</button>
      </form>
      {me.workspace && (
        <form onSubmit={submit} className="card space-y-3 p-5">
          <h2 className="font-semibold">Studio</h2>
          <Field label="Studio name"><input className="input" name="workspaceName" defaultValue={me.workspace.name} required /></Field>
          <Field label="Timezone">
            <select className="input" name="timezone" defaultValue={me.workspace.timezone}>
              {[...new Set([me.workspace.timezone, ...ZONES])].map((z) => <option key={z}>{z}</option>)}
            </select>
          </Field>
          <button className="btn-primary" disabled={save.isPending}>Save studio</button>
        </form>
      )}
      <form onSubmit={submit} className="card space-y-3 p-5">
        <h2 className="font-semibold">Change password</h2>
        <Field label="Current password"><input className="input" name="currentPassword" type="password" autoComplete="current-password" required /></Field>
        <Field label="New password"><input className="input" name="newPassword" type="password" autoComplete="new-password" minLength={8} required /></Field>
        <button className="btn-primary" disabled={save.isPending}>Change password</button>
      </form>
    </div>
  );
}
