import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { useMe, usePresence, useSocketEvent, SaveStatus } from '../lib/hooks';
import type { DocumentData, DocumentSettings } from '../lib/types';
import { useUi } from '../components/ui';

const IDLE = 1500;
const MAX_WAIT = 5000;

/**
 * Autosave, conflict handling and live updates for one open document.
 * Saves carry the revision they were based on, so two people can never silently overwrite each other.
 */
export function useDocumentSession(initial: DocumentData, getContent: () => object | undefined, applyRemote: (doc: DocumentData) => void) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { toast } = useUi();
  const { people, markEditing } = usePresence(`doc:${initial.id}`);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [conflict, setConflict] = useState<{ message: string; revision: number } | null>(null);
  const [settings, setSettings] = useState<DocumentSettings>(initial.settings);
  const [title, setTitle] = useState(initial.title);

  const revision = useRef(initial.revision);
  const dirty = useRef(false);
  const since = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saving = useRef<Promise<void> | null>(null);
  const blocked = useRef(false);
  const meta = useRef({ settings, title });
  meta.current = { settings, title };
  const content = useRef(getContent);
  content.current = getContent;
  const canEdit = initial.access.canEdit;

  const save = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current);
    if (saving.current) {
      await saving.current;
      return dirty.current ? save() : undefined;
    }
    const contentJson = content.current();
    if (!dirty.current || blocked.current || !contentJson) return;
    dirty.current = false;
    setStatus('saving');
    saving.current = api
      .put<{ revision: number }>(`/documents/${initial.id}`, {
        baseRevision: revision.current,
        contentJson,
        settings: meta.current.settings,
        title: meta.current.title.trim() || initial.title,
      })
      .then(
        (res) => {
          revision.current = res.revision;
          setStatus(dirty.current ? 'pending' : 'saved');
        },
        (e: ApiError) => {
          dirty.current = true;
          setStatus('error');
          if (e.status === 409) {
            blocked.current = true;
            setConflict({ message: e.message, revision: Number(e.body.revision) });
          } else {
            toast(e.message, 'error');
            if (e.status !== 403 && e.status !== 404) timer.current = setTimeout(() => void save(), MAX_WAIT);
          }
        },
      )
      .finally(() => (saving.current = null));
    return saving.current;
  }, [initial.id, initial.title, toast]);

  const touch = useCallback(() => {
    if (!canEdit) return;
    if (!dirty.current) since.current = Date.now();
    dirty.current = true;
    setStatus('pending');
    markEditing();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), Math.min(IDLE, Math.max(0, since.current + MAX_WAIT - Date.now())));
  }, [canEdit, markEditing, save]);

  const load = useCallback(async () => {
    const fresh = await api.get<DocumentData>(`/documents/${initial.id}`);
    revision.current = fresh.revision;
    dirty.current = false;
    blocked.current = false;
    setConflict(null);
    setSettings(fresh.settings);
    setTitle(fresh.title);
    applyRemote(fresh);
    setStatus('idle');
  }, [initial.id, applyRemote]);

  const keepMine = useCallback(() => {
    if (!conflict) return;
    revision.current = conflict.revision;
    blocked.current = false;
    dirty.current = true;
    setConflict(null);
    void save();
  }, [conflict, save]);

  useSocketEvent<{ documentId: string; by: string; path: string }>('doc-changed', (e) => {
    if (e.documentId !== initial.id || e.by === me?.user.id) return;
    if (e.path.startsWith('/comments')) return void qc.invalidateQueries({ queryKey: ['doc', initial.id, 'comments'] });
    if (!dirty.current && !saving.current) {
      void api.get<DocumentData>(`/documents/${initial.id}`).then((fresh) => {
        if (fresh.revision > revision.current && !dirty.current) void load();
      });
    }
  });

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => dirty.current && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      // Only drop queries nobody is reading: React's development double-mount runs this while the page stays open.
      void save().then(() => qc.removeQueries({ queryKey: ['doc', initial.id], type: 'inactive' }));
    };
  }, [save, qc, initial.id]);

  return {
    status,
    conflict,
    settings,
    title,
    people,
    canEdit,
    touch,
    save,
    load,
    keepMine,
    updateSettings: (change: Partial<DocumentSettings>) => {
      meta.current = { ...meta.current, settings: { ...meta.current.settings, ...change } };
      setSettings(meta.current.settings);
      touch();
    },
    updateTitle: (value: string) => {
      meta.current = { ...meta.current, title: value };
      setTitle(value);
      touch();
    },
  };
}

export type DocumentSession = ReturnType<typeof useDocumentSession>;
