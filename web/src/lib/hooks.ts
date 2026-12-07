import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io, Socket } from 'socket.io-client';
import { api } from './api';
import type { Me } from './types';
import { useUi } from '../components/ui';

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/auth/me'), retry: false, staleTime: 60_000 });

/** Run a write, refresh the given queries, and surface failures as a toast. */
export function useAction<T = void, R = unknown>(fn: (arg: T) => Promise<R>, invalidate: unknown[][] = [], success?: string) {
  const qc = useQueryClient();
  const { toast } = useUi();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => success && toast(success),
    onError: (e: Error) => toast(e.message, 'error'),
    onSettled: () => Promise.all(invalidate.map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

/**
 * Autosave for a form: edit a local draft, save it shortly after typing stops.
 * Server refreshes replace the draft only while there is nothing unsaved.
 */
export function useDraft<T>(server: T | undefined, save: (value: T) => Promise<unknown>, delay = 900) {
  const [draft, setDraft] = useState<T | undefined>(server);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const latest = useRef<T | undefined>(server);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const saveRef = useRef(save);
  saveRef.current = save;
  const { toast } = useUi();

  useEffect(() => {
    if (!dirty.current) {
      latest.current = server;
      setDraft(server);
    }
  }, [server]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (!dirty.current) return chain.current;
    dirty.current = false;
    const value = latest.current as T;
    setStatus('saving');
    chain.current = chain.current.then(() =>
      saveRef.current(value).then(
        () => setStatus(dirty.current ? 'pending' : 'saved'),
        (e: Error) => {
          dirty.current = true;
          setStatus('error');
          toast(e.message, 'error');
        },
      ),
    );
    return chain.current;
  }, [toast]);

  const update = useCallback(
    (change: Partial<T> | ((current: T) => T)) => {
      const current = latest.current as T;
      const next = typeof change === 'function' ? (change as (c: T) => T)(current) : { ...current, ...change };
      latest.current = next;
      dirty.current = true;
      setDraft(next);
      setStatus('pending');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, delay);
    },
    [delay, flush],
  );

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => dirty.current && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      void flush();
    };
  }, [flush]);

  return { draft, update, status, flush };
}

// ---- Realtime ------------------------------------------------------------

let socket: Socket | null = null;

export function getSocket() {
  if (!socket) {
    socket = io({ withCredentials: true });
    socket.on('connect_error', () => {
      // The access cookie may have expired: refresh it, then try again.
      setTimeout(() => void api.post('/auth/refresh').then(() => socket?.connect(), () => {}), 3000);
    });
  }
  return socket;
}

export function closeSocket() {
  socket?.disconnect();
  socket = null;
}

export interface Presence { userId: string; name: string; editing: boolean }

/** Join a room and track who else is in it. */
export function usePresence(room: string | null) {
  const [people, setPeople] = useState<Presence[]>([]);
  useEffect(() => {
    if (!room) return;
    const s = getSocket();
    const join = () => s.emit('join', room);
    const onPresence = (m: { room: string; people: Presence[] }) => m.room === room && setPeople(m.people);
    s.on('connect', join);
    s.on('presence', onPresence);
    if (s.connected) join();
    return () => {
      s.emit('leave', room);
      s.off('connect', join);
      s.off('presence', onPresence);
      setPeople([]);
    };
  }, [room]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const markEditing = useCallback(() => {
    if (!room) return;
    getSocket().emit('editing', { room, editing: true });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => getSocket().emit('editing', { room, editing: false }), 4000);
  }, [room]);
  return { people, markEditing };
}

export function useSocketEvent<T>(event: string, handler: (payload: T) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const s = getSocket();
    const fn = (p: T) => ref.current(p);
    s.on(event, fn);
    return () => void s.off(event, fn);
  }, [event]);
}

// ---- Theme ---------------------------------------------------------------

export function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('theme', next ? 'dark' : 'light');
    setDark(next);
  };
  return { dark, toggle };
}
