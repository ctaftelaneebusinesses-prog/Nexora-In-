import { FormEvent, ReactNode, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { signupSchema, loginSchema, emailStr, passwordStr } from '@nexora/shared';
import { api } from '../lib/api';
import { closeSocket } from '../lib/hooks';
import { Field, Spinner } from '../components/ui';

function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden items-center justify-center bg-[#25384f] lg:flex">
        <img src="/logo-full.jpg" alt="Nexora Filmworks" className="h-screen w-full object-cover" />
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <img src="/logo-mark.png" alt="Nexora Filmworks" className="mb-5 h-14 w-14 rounded-xl lg:hidden" />
          <h1 className="text-2xl font-bold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

function useForm<T>(schema: z.ZodType<T>, submit: (value: T) => Promise<void>) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = schema.safeParse(Object.fromEntries(new FormData(e.currentTarget)));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return setError(`${String(issue.path[0] ?? '')}: ${issue.message}`);
    }
    setError('');
    setBusy(true);
    try {
      await submit(parsed.data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { onSubmit, error, busy };
}

function useSignedIn() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return (me: unknown) => {
    closeSocket();
    qc.clear();
    qc.setQueryData(['me'], me);
    const next = params.get('next');
    // Only follow in-app paths.
    navigate(next && /^\/(?![/\\])/.test(next) ? next : '/', { replace: true });
  };
}

const Submit = ({ busy, error, children }: { busy: boolean; error: string; children: ReactNode }) => (
  <>
    {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    <button className="btn-primary w-full" disabled={busy}>{busy ? 'Please wait…' : children}</button>
  </>
);

export function Login() {
  const done = useSignedIn();
  const form = useForm(loginSchema, async (v) => done(await api.post('/auth/login', v)));
  return (
    <AuthCard title="Welcome back" subtitle="Log in to your studio.">
      <form onSubmit={form.onSubmit} className="space-y-4" noValidate>
        <Field label="Email"><input className="input" name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password"><input className="input" name="password" type="password" autoComplete="current-password" required /></Field>
        <Submit {...form}>Log in</Submit>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link to="/forgot-password" className="text-accent">Forgot password?</Link>
        <Link to="/signup" className="text-accent">Create a studio</Link>
      </div>
    </AuthCard>
  );
}

export function Signup() {
  const done = useSignedIn();
  const form = useForm(signupSchema, async (v) => done(await api.post('/auth/signup', v)));
  return (
    <AuthCard title="Create your studio" subtitle="For directors and producers. Team members join by invitation.">
      <form onSubmit={form.onSubmit} className="space-y-4" noValidate>
        <Field label="Your name"><input className="input" name="name" autoComplete="name" required /></Field>
        <Field label="Studio / company name (optional)"><input className="input" name="workspaceName" /></Field>
        <Field label="Email"><input className="input" name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password (8+ characters)"><input className="input" name="password" type="password" autoComplete="new-password" required /></Field>
        <Submit {...form}>Create studio</Submit>
      </form>
      <p className="mt-4 text-sm">Already have an account? <Link to="/login" className="text-accent">Log in</Link></p>
    </AuthCard>
  );
}

export function Forgot() {
  const [sent, setSent] = useState(false);
  const form = useForm(z.object({ email: emailStr }), async (v) => {
    await api.post('/auth/forgot-password', v);
    setSent(true);
  });
  return (
    <AuthCard title="Forgot password" subtitle="We will email you a reset link.">
      {sent ? (
        <p className="text-sm">If that email has an account, a reset link is on its way. It works for one hour.</p>
      ) : (
        <form onSubmit={form.onSubmit} className="space-y-4" noValidate>
          <Field label="Email"><input className="input" name="email" type="email" autoComplete="email" required /></Field>
          <Submit {...form}>Send reset link</Submit>
        </form>
      )}
      <p className="mt-4 text-sm"><Link to="/login" className="text-accent">Back to log in</Link></p>
    </AuthCard>
  );
}

export function Reset() {
  const { token } = useParams();
  const [done, setDone] = useState(false);
  const form = useForm(z.object({ password: passwordStr }), async (v) => {
    await api.post('/auth/reset-password', { token, ...v });
    setDone(true);
  });
  return (
    <AuthCard title="Set a new password">
      {done ? (
        <p className="text-sm">Password changed. <Link to="/login" className="text-accent">Log in</Link></p>
      ) : (
        <form onSubmit={form.onSubmit} className="space-y-4" noValidate>
          <Field label="New password (8+ characters)"><input className="input" name="password" type="password" autoComplete="new-password" required /></Field>
          <Submit {...form}>Save password</Submit>
        </form>
      )}
    </AuthCard>
  );
}

export function Invite() {
  const { token } = useParams();
  const done = useSignedIn();
  const { data, error, isLoading } = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.get<{ email: string; name: string; workspaceName: string; hasAccount: boolean }>(`/auth/invite/${token}`),
    retry: false,
  });
  const form = useForm(z.object({ password: z.string().min(1), name: z.string().optional() }), async (v) =>
    done(await api.post(`/auth/invite/${token}`, v)),
  );
  if (isLoading) return <Spinner />;
  if (error || !data)
    return (
      <AuthCard title="Invitation not valid">
        <p className="text-sm">{(error as Error)?.message} Ask your director to send it again.</p>
        <p className="mt-4 text-sm"><Link to="/login" className="text-accent">Log in</Link></p>
      </AuthCard>
    );
  return (
    <AuthCard title={`Join ${data.workspaceName}`} subtitle={data.email}>
      <form onSubmit={form.onSubmit} className="space-y-4" noValidate>
        {!data.hasAccount && <Field label="Your name"><input className="input" name="name" defaultValue={data.name} /></Field>}
        <Field label={data.hasAccount ? 'Your existing password' : 'Choose a password (8+ characters)'}>
          <input className="input" name="password" type="password" autoComplete={data.hasAccount ? 'current-password' : 'new-password'} required />
        </Field>
        <Submit {...form}>Join the team</Submit>
      </form>
    </AuthCard>
  );
}
