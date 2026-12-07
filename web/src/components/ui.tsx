import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X, CheckCircle2, AlertTriangle, Check, CloudOff } from 'lucide-react';
import type { SaveStatus } from '../lib/hooks';

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 p-10 text-sm text-muted">
      <Loader2 className="h-4 w-4 animate-spin" /> {label}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  return <div className="card m-6 p-6 text-sm text-red-600 dark:text-red-400">{(error as Error)?.message ?? 'Something went wrong.'}</div>;
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-2 border-dashed px-6 py-14 text-center">
      {icon && <div className="mb-1 rounded-2xl bg-accent/10 p-3.5 text-accent">{icon}</div>}
      <h3 className="text-base font-semibold">{title}</h3>
      {children && <p className="max-w-md text-sm text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <div className="text-sm text-muted">{subtitle}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Field({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      before?.focus();
    };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`card flex max-h-[92vh] w-full flex-col rounded-b-none shadow-2xl outline-none sm:rounded-b-xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button type="button" className="tool" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---- Toasts and confirm dialogs -----------------------------------------

interface Toast { id: number; message: string; kind: 'ok' | 'error' }
interface ConfirmOptions { title: string; message: string; confirmLabel?: string; danger?: boolean }

const Ctx = createContext<{
  toast: (message: string, kind?: Toast['kind']) => void;
  confirm: (o: ConfirmOptions) => Promise<boolean>;
} | null>(null);

export const useUi = () => useContext(Ctx)!;

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [asking, setAsking] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);

  const toast = useCallback((message: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);
  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setAsking({ ...o, resolve })), []);
  const answer = (v: boolean) => {
    asking?.resolve(v);
    setAsking(null);
  };

  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      {asking && (
        <Modal
          title={asking.title}
          onClose={() => answer(false)}
          footer={
            <>
              <button className="btn-outline" onClick={() => answer(false)}>Cancel</button>
              <button className={asking.danger === false ? 'btn-primary' : 'btn-danger'} onClick={() => answer(true)}>{asking.confirmLabel ?? 'Delete'}</button>
            </>
          }
        >
          <p className="text-sm">{asking.message}</p>
        </Modal>
      )}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="card pointer-events-auto flex max-w-sm items-center gap-2 px-4 py-3 text-sm shadow-lg">
            {t.kind === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" /> : <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />}
            {t.message}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

// ---- Small pieces ------------------------------------------------------

const AVATAR_COLORS = ['#9c5f36', '#2f6690', '#3a7d44', '#7b4b94', '#b23a48', '#5c6b73'];

export function Avatar({ name, title, size = 28, ring }: { name: string; title?: string; size?: number; ring?: boolean }) {
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const color = AVATAR_COLORS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
  return (
    <span
      title={title ?? name}
      style={{ width: size, height: size, background: color, fontSize: size * 0.38 }}
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white ${ring ? 'ring-2 ring-green-500' : 'ring-2 ring-panel'}`}
    >
      {initials}
    </span>
  );
}

export function AvatarStack({ people, max = 5 }: { people: { id: string; name: string; permission?: string }[]; max?: number }) {
  return (
    <span className="inline-flex items-center -space-x-1.5">
      {people.slice(0, max).map((p) => (
        <Avatar key={p.id} name={p.name} title={p.permission ? `${p.name} (${p.permission.toLowerCase()})` : p.name} />
      ))}
      {people.length > max && <span className="pl-3 text-xs text-muted">+{people.length - max}</span>}
    </span>
  );
}

const BADGE: Record<string, string> = {
  green: 'bg-green-500/15 text-green-700 dark:text-green-300',
  red: 'bg-red-500/15 text-red-700 dark:text-red-300',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  blue: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  gray: 'bg-line/60 text-muted',
};
export function Badge({ color = 'gray', children }: { color?: keyof typeof BADGE; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[color]}`}>{children}</span>;
}

export function SaveIndicator({ status }: { status: SaveStatus }) {
  if (status === 'idle') return null;
  const view = {
    saving: [<Loader2 key="i" className="h-3.5 w-3.5 animate-spin" />, 'Saving…'],
    pending: [<Loader2 key="i" className="h-3.5 w-3.5 animate-spin" />, 'Saving…'],
    saved: [<Check key="i" className="h-3.5 w-3.5 text-green-600" />, 'Saved'],
    error: [<CloudOff key="i" className="h-3.5 w-3.5 text-red-600" />, 'Not saved'],
  }[status];
  return <span className="inline-flex items-center gap-1 text-xs text-muted" aria-live="polite">{view}</span>;
}
