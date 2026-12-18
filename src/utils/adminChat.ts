import { collection, doc, serverTimestamp, updateDoc, writeBatch, type Firestore, type Timestamp } from 'firebase/firestore';

export const CHAT_LIMIT = 2000;
export type MessageKind = 'message' | 'warning';
export type ChatMessage = {
  senderId: string;
  fromAdmin: boolean;
  kind: MessageKind;
  text: string;
  createdAt: Timestamp | null;
};
export type ChatThread = {
  studentId: string;
  lastId: string;
  latest: ChatMessage;
  seenId: string;
};

export function isUnread(thread: ChatThread, admin: boolean) {
  return thread.latest.fromAdmin !== admin && thread.seenId !== thread.lastId;
}

export async function sendChatMessage(db: Firestore, studentId: string, senderId: string,
  fromAdmin: boolean, kind: MessageKind, body: string) {
  const text = body.trim();
  if (!text || text.length > CHAT_LIMIT) throw new Error('Invalid message length');
  const thread = doc(db, 'adminChats', studentId);
  const message = doc(collection(thread, 'messages'));
  const latest = { senderId, fromAdmin, kind, text, createdAt: serverTimestamp() };
  const batch = writeBatch(db);
  batch.set(message, latest);
  batch.set(thread, { latest, lastId: message.id, seenId: '' });
  await batch.commit();
}

export function markChatSeen(db: Firestore, thread: ChatThread) {
  // The rules reject stale receipts if a newer message arrived in the meantime.
  return updateDoc(doc(db, 'adminChats', thread.studentId), { seenId: thread.lastId });
}
