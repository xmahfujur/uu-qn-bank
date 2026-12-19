import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCheck, Inbox, Loader2, MessageCircle, Search, Send, Shield, X } from 'lucide-react';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from '../firebase/config';
import type { UserProfile } from '../types';
import { CHAT_LIMIT, inboxRows, isUnread, markChatSeen, sendChatMessage, type ChatMessage, type ChatThread, type MessageKind } from '../utils/adminChat';
import UserAvatar from './UserAvatar';

type OpenInbox = (student?: UserProfile, kind?: MessageKind) => void;
type InboxState = { open: OpenInbox; unread: number; warning: boolean; admin: boolean };
const InboxContext = createContext<InboxState>({ open: () => {}, unread: 0, warning: false, admin: false });
export const useInbox = () => useContext(InboxContext);

export function InboxButton({ menu = false }: { menu?: boolean }) {
  const { open, unread, warning, admin } = useInbox();
  const label = admin ? 'Admin inbox' : 'Contact admin';
  return (
    <button type="button" onClick={() => open()} title={label}
      aria-label={unread ? `${label}, ${unread} unread` : label}
      className={menu
        ? 'flex items-center gap-2.5 w-full p-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 cursor-pointer'
        : 'relative grid place-items-center h-10 w-10 rounded-xl border border-slate-200 dark:border-slate-700 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 cursor-pointer'}>
      <MessageCircle className="w-5 h-5" />
      {menu && label}
      {unread > 0 && <span className={`${menu ? 'ml-auto' : 'absolute -top-1.5 -right-1.5'} rounded-full min-w-5 px-1 text-[11px] leading-5 text-white font-bold ${warning ? 'bg-amber-600' : 'bg-rose-600'}`}>
        {warning ? '!' : unread > 99 ? '99+' : unread}
      </span>}
    </button>
  );
}

export function InboxNotice() {
  const { open, unread, admin, warning } = useInbox();
  if (!unread) return null;
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 mt-4">
      <button type="button" onClick={() => open()} className={`flex items-center gap-3 w-full rounded-2xl p-3 sm:px-5 text-sm font-semibold text-left cursor-pointer border ${warning
        ? 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-800'
        : 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950 dark:text-indigo-200 dark:border-indigo-800'}`}>
        {warning ? <AlertTriangle size={18} /> : <MessageCircle size={18} />}
        {admin ? `${unread} unread student conversation${unread === 1 ? '' : 's'}` : warning ? 'New warning from admin' : 'New message from admin'}
        <span className="ml-auto underline underline-offset-2 shrink-0">Open inbox</span>
      </button>
    </div>
  );
}

type Target = { student?: UserProfile; kind: MessageKind };

export function InboxProvider({ user, children }: { user: UserProfile | null; children: React.ReactNode }) {
  const admin = user?.role === 'super_admin';
  const [target, setTarget] = useState<Target | null>(null);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const opened = !!target;
  const uid = user?.uid;

  useEffect(() => {
    if (!uid) return;
    setFailed(false);
    const fail = () => setFailed(true);
    if (!admin) {
      return onSnapshot(doc(db, 'adminChats', uid), snap =>
        setThreads(snap.exists() ? [{ ...snap.data(), studentId: uid } as ChatThread] : []), fail);
    }
    const chats = collection(db, 'adminChats');
    const source = opened ? query(chats, orderBy('latest.createdAt', 'desc')) :
      query(chats, where('seenId', '==', ''), where('latest.fromAdmin', '==', false));
    return onSnapshot(source, snap => setThreads(snap.docs.map(item =>
      ({ ...item.data(), studentId: item.id } as ChatThread))), fail);
  }, [uid, admin, opened, retry]);

  const open: OpenInbox = (student, kind = 'message') => {
    if (user) setTarget(admin ? { student, kind } : { student: user, kind: 'message' });
  };
  const unread = threads.filter(thread => isUnread(thread, admin));
  const warning = !admin && unread[0]?.latest.kind === 'warning';

  return (
    <InboxContext.Provider value={{ open, admin, unread: unread.length, warning }}>
      {children}
      {user && target && (
        <InboxDialog close={() => setTarget(null)}>
          {failed && <button className="text-xs text-red-600 p-2" onClick={() => setRetry(n => n + 1)}>Inbox unavailable. Retry</button>}
          {target.student
            ? <Conversation key={target.student.uid} user={user} student={target.student} initialKind={target.kind}
                thread={threads.find(thread => thread.studentId === target.student!.uid)} back={() => open()} />
            : <StudentList threads={threads} />}
        </InboxDialog>
      )}
    </InboxContext.Provider>
  );
}

function InboxDialog({ close, children }: { close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { admin } = useInbox();
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    return () => { dialog.close(); document.body.style.overflow = previous; };
  }, []);
  return (
    <dialog ref={ref} aria-label={admin ? 'Admin inbox' : 'Contact admin'} onCancel={close}
      className="m-auto p-0 w-full max-w-full sm:max-w-xl h-dvh sm:h-[min(82dvh,720px)] max-h-dvh sm:rounded-3xl backdrop:bg-slate-950/60 bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-2xl">
      <div className="h-full flex flex-col">
        <div className="flex items-center gap-3 p-4 border-b border-slate-200 dark:border-slate-800">
          <span className="p-2.5 rounded-2xl bg-indigo-100 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300"><Inbox size={20} /></span>
          <div>
            <h2 className="font-display font-bold text-lg">{admin ? 'Admin inbox' : 'Contact admin'}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{admin ? 'Private student conversations' : 'Only you and the admins can see this chat.'}</p>
          </div>
          <button type="button" onClick={close} className="ml-auto p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" aria-label="Close inbox"><X size={20} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function StudentList({ threads }: { threads: ChatThread[] }) {
  const { open } = useInbox();
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('Loading students…');
  useEffect(() => onSnapshot(collection(db, 'users'), snapshot => {
    setStudents(snapshot.docs.map(d => ({ ...d.data(), uid: d.id } as UserProfile)));
    setStatus('');
  }, () => setStatus('Could not load students. Reopen the inbox to retry.')), []);
  const rows = inboxRows(threads, students, search);
  const searching = !!search.trim().replace(/^@/, '').trim();
  return (
    <>
      <label className="m-4 px-3 py-2.5 flex items-center gap-2 rounded-xl bg-slate-100 dark:bg-slate-900">
        <Search size={17} className="text-slate-500" />
        <input type="search" aria-label="Search students" placeholder="Search by username or email" value={search}
          onChange={e => setSearch(e.target.value)} className="min-w-0 flex-1 text-base sm:text-sm outline-none" />
      </label>
      <div className="overflow-y-auto min-h-0 pb-4">
        <p role="status" className="px-5 py-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
          {status || (searching ? (rows.length ? 'Search results' : 'No matching students') : 'Conversations')}
        </p>
        {!status && !searching && !rows.length && (
          <div className="text-center px-6 py-12">
            <MessageCircle className="mx-auto mb-3 text-indigo-500" size={30} />
            <p className="font-semibold">No conversations yet</p>
            <p className="text-sm mt-1 text-slate-500 dark:text-slate-400">
              Search for a student above to send a message or warning.
            </p>
          </div>
        )}
        {rows.map(({ student, thread }) => {
          const unread = thread && isUnread(thread, true);
          return (
            <button key={student.uid} type="button" onClick={() => open(student)}
              className="px-5 py-3 w-full flex items-center gap-3 text-left hover:bg-indigo-50 dark:hover:bg-indigo-950/60 cursor-pointer">
              <UserAvatar username={student.username} src={student.photoURL} size="lg" />
              <span className="min-w-0 flex-1">
                <span className="text-sm font-semibold block truncate">@{student.username}</span>
                <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{student.email}</span>
                {thread && <span className={`block truncate text-sm mt-1 ${unread ? 'font-semibold text-indigo-600 dark:text-indigo-300' : 'text-slate-500'}`}>
                  {thread.latest.kind === 'warning' ? 'Warning · ' : thread.latest.fromAdmin ? 'Admin · ' : ''}{thread.latest.text}
                </span>}
              </span>
              {unread ? (
                <span className="bg-indigo-600 text-white font-semibold rounded-full text-xs px-2 py-1">New</span>
              ) : thread ? (
                <MessageCircle size={17} className="text-indigo-500" />
              ) : (
                <span className="rounded-xl px-3 py-2 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200 text-xs font-semibold">Message</span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

function Conversation({ user, student, thread, initialKind, back }: {
  user: UserProfile; student: UserProfile; thread?: ChatThread; initialKind: MessageKind; back: () => void;
}) {
  const { admin } = useInbox();
  const [kind, setKind] = useState(initialKind);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [pageSize, setPageSize] = useState(50);
  const [retry, setRetry] = useState(0);
  const [messages, setMessages] = useState<(ChatMessage & { id: string })[]>();
  const scroll = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [visible, setVisible] = useState(!document.hidden);
  const latest = messages?.at(-1);
  const studentId = student.uid;
  const previousHeight = useRef(0);
  const receiptAttempt = useRef('');

  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);

  useEffect(() => {
    setLoadError(false);
    const history = collection(db, 'adminChats', studentId, 'messages');
    return onSnapshot(query(history, orderBy('createdAt', 'desc'), limit(pageSize)), snap => {
      setMessages(snap.docs.map(d => ({ ...d.data({ serverTimestamps: 'estimate' }), id: d.id } as ChatMessage & { id: string })).reverse());
    }, () => setLoadError(true));
  }, [studentId, pageSize, retry]);

  useEffect(() => {
    const box = scroll.current;
    if (!box) return;
    if (previousHeight.current) {
      box.scrollTop += box.scrollHeight - previousHeight.current;
      previousHeight.current = 0;
    } else if (atBottom || latest?.fromAdmin === admin) {
      box.scrollTop = box.scrollHeight;
    }
  }, [messages, admin]);

  useEffect(() => {
    if (!thread || latest?.id !== thread.lastId || !visible || !atBottom || !isUnread(thread, admin)) return;
    if (receiptAttempt.current === thread.lastId) return;
    const timer = setTimeout(() => {
      receiptAttempt.current = thread.lastId;
      markChatSeen(db, thread).catch(() => setError('Could not update read status. Reopen the chat to retry.'));
    }, 350);
    return () => clearTimeout(timer);
  }, [thread, latest?.id, admin, atBottom, visible]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (pending || !text.trim()) return;
    if (!navigator.onLine) { setError('You are offline. Reconnect and send again.'); return; }
    setError('');
    setPending(true);
    try {
      await sendChatMessage(db, studentId, user.uid, admin, kind, text);
      setText('');
      setKind('message');
    } catch {
      setError('Message not sent. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {admin && (
        <div className="px-4 py-3 flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
          <button className="p-2 cursor-pointer" aria-label="All conversations" onClick={back}><ArrowLeft size={18} /></button>
          <UserAvatar src={student.photoURL} username={student.username} size="md" />
          <div className="min-w-0">
            <p className="text-sm font-bold truncate">@{student.username}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{student.email}</p>
          </div>
        </div>
      )}
      <div ref={scroll} role="log" aria-label="Conversation" aria-live="polite"
        onScroll={e => { const box = e.currentTarget; setAtBottom(box.scrollHeight - box.scrollTop - box.clientHeight < 40); }}
        className="min-h-0 flex-1 overflow-y-auto bg-slate-50 dark:bg-slate-900/70 p-4 space-y-4 [overflow-anchor:none]">
        {loadError ? <button type="button" className="text-sm text-red-600" onClick={() => setRetry(n => n + 1)}>Cannot load messages. Retry</button>
          : !messages ? <Loader2 className="mx-auto animate-spin" />
          : messages.length === 0 ? (
            <div className="h-full grid place-content-center justify-items-center gap-2 text-center">
              <Shield className="text-indigo-500 mb-1" size={30} />
              <p className="font-bold">{admin ? 'Start a conversation' : 'How can we help?'}</p>
              <p className="text-sm max-w-xs text-slate-500 dark:text-slate-400">{admin ? 'Send a private message or an official warning to this student.' : 'Ask about a question paper, report a problem, or send feedback to the admins.'}</p>
            </div>
          ) : null}
        {messages?.length === pageSize && (
          <button type="button" className="mx-auto block text-xs text-indigo-600 dark:text-indigo-300" onClick={() => {
            previousHeight.current = scroll.current?.scrollHeight || 0;
            setPageSize(n => n + 50);
          }}>Load earlier messages</button>
        )}
        {messages?.map(msg => {
          const own = admin === msg.fromAdmin;
          const warning = msg.kind === 'warning';
          const last = msg.id === thread?.lastId;
          return (
            <div key={msg.id} className={`flex flex-col gap-1 ${own ? 'items-end' : 'items-start'}`}>
              <div className={`max-w-[88%] px-4 py-2.5 text-sm rounded-2xl ${own ? 'rounded-br-sm' : 'rounded-bl-sm'} ${warning
                ? 'bg-amber-50 border border-amber-300 text-amber-950 dark:bg-amber-950 dark:text-amber-100 dark:border-amber-700'
                : own ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700'}`}>
                {warning && <strong className="flex items-center gap-1.5 text-xs mb-1"><AlertTriangle size={15} /> Admin warning</strong>}
                <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{msg.text}</p>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1">
                {msg.senderId === user.uid ? 'You' : msg.fromAdmin ? 'Admin' : 'Student'} · {msg.createdAt?.toDate().toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
                {last && own && thread.seenId === msg.id && <><CheckCheck size={14} /><span>Read</span></>}
              </span>
            </div>
          );
        })}
      </div>
      {!atBottom && latest && !loadError && (
        <button type="button" className="py-1 text-xs text-indigo-600 dark:text-indigo-300" onClick={() => {
          if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
        }}>Jump to latest</button>
      )}
      <form onSubmit={send} className="p-4 space-y-2 border-t border-slate-200 dark:border-slate-800">
        {admin && (
          <div role="group" aria-label="Message type" className="flex gap-2">
            {(['message', 'warning'] as const).map(option => (
              <button type="button" key={option} aria-pressed={kind === option} disabled={pending} onClick={() => setKind(option)}
                className={`px-3 py-2 text-xs font-bold rounded-xl flex items-center gap-1 cursor-pointer ${kind !== option
                  ? 'text-slate-500 dark:text-slate-400' : option === 'warning' ? 'bg-amber-100 text-amber-900' : 'bg-indigo-100 text-indigo-800'}`}>
                {option === 'warning' ? <><AlertTriangle size={14} /> Warning</> : <><MessageCircle size={14} /> Message</>}
              </button>
            ))}
          </div>
        )}
        {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        <textarea aria-label="Message text" rows={2} maxLength={CHAT_LIMIT} value={text} disabled={pending}
          onChange={e => setText(e.target.value)} placeholder={kind === 'warning' ? 'Explain what happened and how to fix it…' : 'Write a message…'}
          className="block w-full resize-none rounded-xl p-3 text-base sm:text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus:outline-indigo-500" />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">{text.length} / {CHAT_LIMIT}</span>
          <button disabled={pending || !text.trim() || loadError || !messages} type="submit"
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-white font-semibold text-sm cursor-pointer disabled:opacity-50 ${kind === 'warning' ? 'bg-amber-700' : 'bg-indigo-600'}`}>
            {pending ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}
            {pending ? 'Sending…' : kind === 'warning' ? 'Send warning' : 'Send message'}
          </button>
        </div>
      </form>
    </>
  );
}
