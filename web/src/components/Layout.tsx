import { ReactNode, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Moon, Sun, LogOut, Menu, X, LayoutGrid, Users, Settings } from 'lucide-react';
import { formatDateTime } from '@nexora/shared';
import { api } from '../lib/api';
import { closeSocket, useMe, useSocketEvent, useTheme } from '../lib/hooks';
import { Avatar, useUi } from './ui';

interface Note { id: string; type: string; payloadJson: { title: string; body?: string; link: string }; readAt: string | null; createdAt: string }

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useUi();
  const { data: me } = useMe();
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<{ items: Note[]; unread: number }>('/notifications'),
    refetchInterval: 60_000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  useSocketEvent<{ title: string }>('notification', (n) => {
    toast(n.title);
    void refresh();
    void qc.invalidateQueries({ queryKey: ['projects'] });
  });
  useSocketEvent('access-changed', () => void qc.invalidateQueries());

  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const openNote = async (n: Note) => {
    setOpen(false);
    await api.post('/notifications/read', { id: n.id }).catch(() => {});
    void refresh();
    navigate(n.payloadJson.link);
  };

  return (
    <div className="relative" ref={ref}>
      <button className="tool relative" onClick={() => setOpen(!open)} aria-label="Notifications">
        <Bell className="h-4 w-4" />
        {!!data?.unread && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{data.unread}</span>}
      </button>
      {open && (
        <div className="card fixed inset-x-2 top-14 z-40 max-h-[70vh] overflow-y-auto text-ink shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-10 sm:w-96">
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <span className="text-sm font-semibold">Notifications</span>
            <button className="text-xs text-accent" onClick={() => api.post('/notifications/read').then(refresh)}>Mark all read</button>
          </div>
          {!data?.items.length && <p className="p-4 text-sm text-muted">Nothing yet for {me?.user.name}.</p>}
          {data?.items.map((n) => (
            <button key={n.id} onClick={() => openNote(n)} className={`block w-full border-b border-line px-4 py-3 text-left text-sm hover:bg-line/40 ${n.readAt ? '' : 'bg-accent/10'}`}>
              <div className="font-medium">{n.payloadJson.title}</div>
              {n.payloadJson.body && <div className="text-muted">{n.payloadJson.body}</div>}
              <div className="mt-0.5 text-xs text-muted">{formatDateTime(n.createdAt, me?.workspace?.timezone)}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const navItem = ({ isActive }: { isActive: boolean }) =>
  `relative flex items-center gap-3 rounded-lg px-3 py-2 text-[15px] font-medium transition ${
    isActive
      ? 'bg-white/10 text-white before:absolute before:inset-y-1.5 before:-left-3 before:w-1 before:rounded-r before:bg-copper-400'
      : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
  }`;

export function Shell({ nav, children, heading }: { nav?: ReactNode; heading?: ReactNode; children?: ReactNode }) {
  const { data: me } = useMe();
  const { dark, toggle } = useTheme();
  const [menu, setMenu] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => setMenu(false), [location.pathname]);

  const logout = async () => {
    await api.post('/auth/logout');
    closeSocket();
    qc.clear();
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen">
      {menu && <div className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setMenu(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col bg-[#14181f] text-white transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${menu ? 'translate-x-0' : '-translate-x-full'}`}>
        <Link to="/" className="flex h-14 shrink-0 items-center gap-2.5 border-b border-white/10 px-4">
          <img src="/logo-mark.png" alt="" className="h-9 w-9 rounded-lg" />
          <span className="leading-tight">
            <span className="block text-base font-bold tracking-[0.18em] text-copper-300">NEXORA</span>
            <span className="block text-[10px] tracking-[0.3em] text-slate-400">FILMWORKS</span>
          </span>
        </Link>
        <nav className="scroll-thin flex-1 space-y-0.5 overflow-y-auto px-3 py-3">
          {nav ?? (
            <>
              <NavLink to="/" end className={navItem}><LayoutGrid className="h-[18px] w-[18px]" /> Projects</NavLink>
              {me?.workspace && <NavLink to="/team" className={navItem}><Users className="h-[18px] w-[18px]" /> Team</NavLink>}
              <NavLink to="/settings" className={navItem}><Settings className="h-[18px] w-[18px]" /> Settings</NavLink>
            </>
          )}
        </nav>
        {me && (
          <div className="flex items-center gap-2 border-t border-white/10 p-3">
            <Avatar name={me.user.name} />
            <Link to="/settings" className="min-w-0 flex-1 text-[13px]">
              <span className="block truncate font-medium">{me.user.name}</span>
              <span className="block truncate text-slate-400">{me.user.email}</span>
            </Link>
            <button className="rounded p-1.5 hover:bg-white/10" onClick={logout} aria-label="Log out" title="Log out"><LogOut className="h-4 w-4" /></button>
          </div>
        )}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-panel/90 px-4 backdrop-blur">
          <button className="tool lg:hidden" onClick={() => setMenu(!menu)} aria-label="Menu">{menu ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}</button>
          <div className="min-w-0 flex-1 truncate text-sm font-semibold">{heading ?? me?.workspace?.name}</div>
          <button className="tool" onClick={toggle} aria-label="Toggle dark mode">{dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</button>
          <NotificationBell />
        </header>
        <main className="min-w-0 flex-1 p-4 sm:p-7">{children ?? <Outlet />}</main>
      </div>
    </div>
  );
}
