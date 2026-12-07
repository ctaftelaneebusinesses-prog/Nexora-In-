/** Chrome shared by the Story and Screenplay editors: header, comments, history, find and replace. */
import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { ArrowLeft, Download, Share2, History, MessageSquare, Search, Check, RotateCcw, Trash2, X, ChevronUp, ChevronDown, Upload } from 'lucide-react';
import { formatDateTime, newBlockId, PMNode, blocksFromDoc } from '@nexora/shared';
import { api, download, uploadFiles } from '../lib/api';
import { useAction, useMe } from '../lib/hooks';
import type { CommentRow, DocumentData } from '../lib/types';
import { Avatar, Modal, SaveIndicator, Spinner, useUi } from '../components/ui';
import { ShareDialog } from '../components/ShareDialog';
import { search, replace, searchKey } from './extensions';
import type { DocumentSession } from './session';

export function DocHeader({
  doc, session, backTo, accept, onImport, exports, onSaveBeforeExport, children,
}: {
  doc: DocumentData;
  session: DocumentSession;
  backTo: string;
  accept: string;
  onImport: (result: Record<string, unknown>) => void;
  exports: ('pdf' | 'docx' | 'fountain')[];
  onSaveBeforeExport: () => Promise<void>;
  children?: ReactNode;
}) {
  const { toast, confirm } = useUi();
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState('');

  const doExport = async (format: string) => {
    setBusy(format);
    try {
      await onSaveBeforeExport();
      await download(`/documents/${doc.id}/export?format=${format}`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  const doImport = async (file: File) => {
    if (!(await confirm({ title: 'Replace this document?', message: `The contents of "${file.name}" will replace what is here. The current text stays in version history.`, confirmLabel: 'Import', danger: false }))) return;
    const form = new FormData();
    form.append('file', file);
    try {
      await api.post(`/documents/${doc.id}/versions`, { label: 'Before import' });
      onImport(await uploadFiles(`/documents/${doc.id}/import`, form));
      toast('Imported');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const others = session.people;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <Link to={backTo} className="tool" aria-label="Back"><ArrowLeft className="h-4 w-4" /></Link>
      <input
        className="cell w-auto min-w-0 flex-1 basis-40 text-base font-bold"
        value={session.title}
        disabled={!session.canEdit}
        aria-label="Document title"
        onChange={(e) => session.updateTitle(e.target.value)}
      />
      {session.canEdit ? <SaveIndicator status={session.status} /> : <span className="text-xs text-muted">Read only</span>}
      <span className="flex -space-x-1.5" aria-label="Online now">
        {others.map((p) => <Avatar key={p.userId} name={p.name} ring title={`${p.name} is ${p.editing ? 'editing' : 'viewing'}`} />)}
      </span>
      {children}
      {session.canEdit && (
        <label className="btn-outline cursor-pointer py-1.5">
          <Upload className="h-3.5 w-3.5" /> Import
          <input type="file" className="sr-only" accept={accept} onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f); e.target.value = ''; }} />
        </label>
      )}
      {doc.access.canExport && exports.map((f) => (
        <button key={f} className="btn-outline py-1.5" disabled={!!busy} onClick={() => doExport(f)}>
          <Download className="h-3.5 w-3.5" /> {busy === f ? '…' : f === 'fountain' ? 'Fountain' : f.toUpperCase()}
        </button>
      ))}
      {doc.access.canManage && <button className="btn-primary py-1.5" onClick={() => setSharing(true)}><Share2 className="h-3.5 w-3.5" /> Share</button>}
      {sharing && <ShareDialog title={`Share "${session.title}"`} url={`/documents/${doc.id}/shares`} invalidate={[]} onClose={() => setSharing(false)} />}
    </div>
  );
}

export function ConflictBanner({ session }: { session: DocumentSession }) {
  if (!session.conflict) return null;
  return (
    <div role="alert" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500 bg-amber-500/10 px-3 py-2 text-sm">
      <span className="flex-1">{session.conflict.message} Your recent changes are not saved yet.</span>
      <button className="btn-outline py-1" onClick={() => void session.load()}>Load their version (discard mine)</button>
      <button className="btn-primary py-1" onClick={session.keepMine}>Keep mine</button>
    </div>
  );
}

export function FindBar({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [term, setTerm] = useState('');
  const [withText, setWithText] = useState('');
  const [, force] = useState(0);
  const state = searchKey.getState(editor.state)!;
  const go = (change: { term?: string; index?: number }) => {
    search(editor, change);
    force((n) => n + 1);
  };
  useEffect(() => () => void (!editor.isDestroyed && search(editor, { term: '' })), [editor]);
  return (
    <div className="card mb-2 flex flex-wrap items-center gap-2 p-2">
      <Search className="h-4 w-4 text-muted" />
      <input
        autoFocus
        className="input w-44 py-1"
        placeholder="Find"
        value={term}
        onChange={(e) => { setTerm(e.target.value); go({ term: e.target.value, index: 0 }); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go({ index: state.index + (e.shiftKey ? -1 : 1) });
          if (e.key === 'Escape') onClose();
        }}
      />
      <span className="w-14 text-xs text-muted">{state.matches.length ? state.index + 1 : 0}/{state.matches.length}</span>
      <button className="tool" aria-label="Previous match" onClick={() => go({ index: state.index - 1 })}><ChevronUp className="h-4 w-4" /></button>
      <button className="tool" aria-label="Next match" onClick={() => go({ index: state.index + 1 })}><ChevronDown className="h-4 w-4" /></button>
      {editor.isEditable && (
        <>
          <input className="input w-44 py-1" placeholder="Replace with" value={withText} onChange={(e) => setWithText(e.target.value)} />
          <button className="btn-outline py-1" onClick={() => { replace(editor, withText, false); force((n) => n + 1); }}>Replace</button>
          <button className="btn-outline py-1" onClick={() => { replace(editor, withText, true); force((n) => n + 1); }}>All</button>
        </>
      )}
      <button className="tool ml-auto" aria-label="Close find" onClick={onClose}><X className="h-4 w-4" /></button>
    </div>
  );
}

// ---- Comments -------------------------------------------------------------

function CommentsPanel({ editor, doc, session, pending, clearPending }: {
  editor: Editor; doc: DocumentData; session: DocumentSession; pending: { from: number; to: number; quote: string } | null; clearPending: () => void;
}) {
  const { data: me } = useMe();
  const key = ['doc', doc.id, 'comments'];
  const base = `/documents/${doc.id}/comments`;
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api.get<CommentRow[]>(base) });
  const [showResolved, setShowResolved] = useState(false);
  const add = useAction((body: Record<string, unknown>) => api.post(base, body), [key]);
  const resolve = useAction((v: { id: string; resolved: boolean }) => api.patch(`${base}/${v.id}`, { resolved: v.resolved }), [key]);
  const remove = useAction((id: string) => api.del(`${base}/${id}`), [key]);

  const submit = (e: React.FormEvent<HTMLFormElement>, parentId?: string) => {
    e.preventDefault();
    const form = e.currentTarget;
    const body = (form.elements.namedItem('body') as HTMLTextAreaElement).value.trim();
    if (!body) return;
    if (parentId) return add.mutate({ body, parentId }, { onSuccess: () => form.reset() });
    const markId = newBlockId();
    const range = pending!;
    add.mutate(
      { body, markId, quote: range.quote.slice(0, 300) },
      {
        onSuccess: () => {
          editor.view.dispatch(editor.state.tr.addMark(range.from, range.to, editor.schema.marks.comment.create({ id: markId })));
          clearPending();
        },
      },
    );
  };

  const jump = (markId: string) => {
    const el = editor.view.dom.querySelector(`[data-comment="${CSS.escape(markId)}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const threads = (data ?? []).filter((c) => !c.parentId && (showResolved || !c.resolved));
  const resolved = (data ?? []).filter((c) => !c.parentId && c.resolved && c.markId);

  return (
    <div className="space-y-3">
      {/* Resolved comments lose their highlight. */}
      <style>{resolved.map((c) => `[data-comment="${c.markId.replace(/[^a-z0-9]/gi, '')}"]{background:none;border:0}`).join('')}</style>
      {pending && (
        <form onSubmit={(e) => submit(e)} className="rounded-lg border border-accent p-2">
          <blockquote className="mb-1 line-clamp-2 border-l-2 border-amber-500 pl-2 text-xs text-muted">{pending.quote}</blockquote>
          <textarea name="body" autoFocus rows={2} className="input" placeholder="Your comment" />
          <div className="mt-1 flex justify-end gap-1">
            <button type="button" className="btn-ghost py-1" onClick={clearPending}>Cancel</button>
            <button className="btn-primary py-1" disabled={add.isPending}>Comment</button>
          </div>
        </form>
      )}
      <label className="flex items-center gap-1 text-xs text-muted"><input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved</label>
      {isLoading && <Spinner />}
      {!isLoading && !threads.length && !pending && <p className="text-sm text-muted">{session.canEdit ? 'Select some text, then press the comment button.' : 'No comments.'}</p>}
      {threads.map((c) => (
        <div key={c.id} className={`rounded-lg border border-line p-2 text-sm ${c.resolved ? 'opacity-60' : ''}`}>
          {c.quote && <button className="mb-1 line-clamp-2 border-l-2 border-amber-500 pl-2 text-left text-xs text-muted" onClick={() => jump(c.markId)}>{c.quote}</button>}
          {[c, ...(data ?? []).filter((r) => r.parentId === c.id)].map((m) => (
            <div key={m.id} className="mt-1">
              <div className="flex items-center gap-1">
                <b className="text-xs">{m.authorName}</b>
                <span className="text-[11px] text-muted">{formatDateTime(m.createdAt, me?.workspace?.timezone)}</span>
                {session.canEdit && (m.authorId === me?.user.id || doc.access.canManage) && (
                  <button className="ml-auto text-muted hover:text-red-600" aria-label="Delete comment" onClick={() => remove.mutate(m.id)}><Trash2 className="h-3 w-3" /></button>
                )}
              </div>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </div>
          ))}
          {session.canEdit && (
            <div className="mt-1.5 flex items-start gap-1">
              <form onSubmit={(e) => submit(e, c.id)} className="flex-1"><input name="body" className="input py-1" placeholder="Reply…" aria-label="Reply" /></form>
              <button className="tool" title={c.resolved ? 'Reopen' : 'Resolve'} aria-label={c.resolved ? 'Reopen' : 'Resolve'} onClick={() => resolve.mutate({ id: c.id, resolved: !c.resolved })}>
                {c.resolved ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ---- Version history --------------------------------------------------------

const plainText = (content: object, screenplay: boolean) => {
  if (screenplay) return blocksFromDoc(content).map((b) => (b.el === 'scene' ? `\n${b.text.toUpperCase()}` : b.text)).join('\n');
  const walk = (n: PMNode): string => n.text ?? (n.content ?? []).map(walk).join(n.type === 'doc' || n.type.endsWith('List') ? '\n' : '');
  return walk(content as PMNode);
};

function HistoryPanel({ doc, session }: { doc: DocumentData; session: DocumentSession }) {
  const { data: me } = useMe();
  const { confirm } = useUi();
  const key = ['doc', doc.id, 'versions'];
  const base = `/documents/${doc.id}/versions`;
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api.get<{ id: string; label: string; authorName: string; createdAt: string }[]>(base), staleTime: 0 });
  const [preview, setPreview] = useState<{ id: string; text: string; when: string } | null>(null);
  const create = useAction(async (label: string) => { await session.save(); return api.post(base, { label }); }, [key], 'Version saved');
  const restore = useAction(async (id: string) => { await session.save(); await api.post(`${base}/${id}/restore`); await session.load(); }, [key], 'Version restored');

  return (
    <div className="space-y-2">
      {session.canEdit && (
        <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); const input = e.currentTarget.elements.namedItem('label') as HTMLInputElement; create.mutate(input.value.trim() || 'Saved version', { onSuccess: () => (input.value = '') }); }}>
          <input name="label" className="input py-1" placeholder="Name this version" />
          <button className="btn-outline py-1">Save</button>
        </form>
      )}
      {isLoading && <Spinner />}
      {data?.length === 0 && <p className="text-sm text-muted">Versions are kept automatically as you work.</p>}
      {data?.map((v) => (
        <button
          key={v.id}
          className="block w-full rounded-lg border border-line p-2 text-left text-sm hover:border-accent"
          onClick={async () => {
            const full = await api.get<{ contentJson: object }>(`${base}/${v.id}`);
            setPreview({ id: v.id, when: formatDateTime(v.createdAt, me?.workspace?.timezone), text: plainText(full.contentJson, doc.kind === 'SCREENPLAY') });
          }}
        >
          <div className="font-medium">{v.label || 'Autosave'}</div>
          <div className="text-xs text-muted">{formatDateTime(v.createdAt, me?.workspace?.timezone)} · {v.authorName}</div>
        </button>
      ))}
      {preview && (
        <Modal
          wide
          title={`Version from ${preview.when}`}
          onClose={() => setPreview(null)}
          footer={session.canEdit && (
            <button
              className="btn-primary"
              onClick={async () => {
                const id = preview.id;
                setPreview(null);
                if (await confirm({ title: 'Restore this version?', message: 'Your current text is saved to history first.', confirmLabel: 'Restore', danger: false })) restore.mutate(id);
              }}
            >
              Restore this version
            </button>
          )}
        >
          <pre className="whitespace-pre-wrap font-script text-sm">{preview.text || '(empty)'}</pre>
        </Modal>
      )}
    </div>
  );
}

/** Right-hand panel plus the toolbar buttons that open it. */
export function useSidePanel(editor: Editor | null, doc: DocumentData, session: DocumentSession) {
  const [tab, setTab] = useState<'comments' | 'history' | null>(null);
  const [pending, setPending] = useState<{ from: number; to: number; quote: string } | null>(null);
  const { toast } = useUi();

  const addComment = () => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    if (from === to) return toast('Select the text you want to comment on first.', 'error');
    setPending({ from, to, quote: editor.state.doc.textBetween(from, to, ' ') });
    setTab('comments');
  };

  const buttons = (
    <>
      {session.canEdit && <button type="button" className="tool" title="Add comment" aria-label="Add comment" onMouseDown={(e) => e.preventDefault()} onClick={addComment}><MessageSquare className="h-4 w-4" />+</button>}
      <button type="button" className={`tool ${tab === 'comments' ? 'on' : ''}`} title="Comments" aria-label="Comments" onClick={() => setTab(tab === 'comments' ? null : 'comments')}><MessageSquare className="h-4 w-4" /></button>
      <button type="button" className={`tool ${tab === 'history' ? 'on' : ''}`} title="Version history" aria-label="Version history" onClick={() => setTab(tab === 'history' ? null : 'history')}><History className="h-4 w-4" /></button>
    </>
  );

  const panel = tab && editor && (
    <aside className="card fixed inset-x-0 bottom-0 z-30 max-h-[60vh] overflow-y-auto p-3 xl:sticky xl:inset-auto xl:top-28 xl:z-0 xl:max-h-[calc(100vh-8rem)] xl:w-72 xl:shrink-0">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold">{tab === 'comments' ? 'Comments' : 'Version history'}</h2>
        <button className="tool" aria-label="Close panel" onClick={() => setTab(null)}><X className="h-4 w-4" /></button>
      </div>
      {tab === 'comments' ? <CommentsPanel editor={editor} doc={doc} session={session} pending={pending} clearPending={() => setPending(null)} /> : <HistoryPanel doc={doc} session={session} />}
    </aside>
  );
  return { buttons, panel };
}
