import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore,
  serverTimestamp, setDoc, setLogLevel, updateDoc, writeBatch } from 'firebase/firestore';
import { sendChatMessage, markChatSeen, isUnread, type ChatThread } from '../src/utils/adminChat.js';

// Run only against a local emulator. No production project or credentials are used.
test('private admin conversations, warnings, receipts and role boundaries', async t => {
  setLogLevel('silent');
  const id = Date.now().toString();
  const studentId = 'student' + id;
  function client(uid: string, email = uid + '@example.com', verified = true) {
    const app = initializeApp({ projectId: 'demo-uu-chat', apiKey: 'demo' }, uid);
    t.after(() => deleteApp(app));
    const db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', 8187, uid === 'guest' ? {} : {
      mockUserToken: { sub: uid, email, email_verified: verified }
    });
    return db;
  }
  const admin = client('admin' + id, 'mr074770@gmail.com');
  const student = client(studentId);
  const other = client('other' + id);
  const guest = client('guest');
  const fake = client('fake' + id, 'mr074770@gmail.com', false);
  const denied = (p: Promise<unknown>) => assert.rejects(p, { code: 'permission-denied' });
  const ref = (db: typeof admin) => doc(db, 'adminChats', studentId);
  const history = (db: typeof admin) => collection(ref(db), 'messages');
  const profile = doc(student, 'users', studentId);
  const user = { uid: studentId, email: studentId + '@example.com', role: 'user' };
  await denied(setDoc(profile, { ...user, role: 'super_admin' }));
  await setDoc(profile, user);
  await denied(updateDoc(profile, { role: 'super_admin' }));
  await updateDoc(profile, { photoURL: 'https://example.com/image' });
  await setDoc(doc(admin, 'users', 'admin' + id), { uid: 'admin' + id, email: 'mr074770@gmail.com', role: 'super_admin' });
  await setDoc(doc(other, 'users', 'other' + id), { uid: 'other' + id, role: 'user', email: 'other' + id + '@example.com' });
  await updateDoc(doc(admin, 'users', 'other' + id), { role: 'moderator' });
  await sendChatMessage(student, studentId, studentId, false, 'message', 'Please help\nwith this paper');
  const thread = async (): Promise<ChatThread> => ({ studentId, ...(await getDoc(ref(admin))).data() } as ChatThread);
  const first = await thread();
  assert.equal(isUnread(first, true), true);
  await denied(getDocs(collection(student, 'adminChats')));
  for (const db of [other, guest, fake]) {
    await denied(getDoc(ref(db)));
    await denied(getDocs(history(db)));
  }
  await denied(sendChatMessage(other, studentId, 'other' + id, false, 'message', 'cross account'));
  await denied(sendChatMessage(student, studentId, studentId, true, 'warning', 'spoof'));
  await denied(sendChatMessage(student, studentId, studentId, false, 'warning', 'spoof'));
  await denied(sendChatMessage(student, studentId, 'other', false, 'message', 'spoof'));
  await denied(markChatSeen(student, first));
  await markChatSeen(admin, first);
  assert.equal(isUnread(await thread(), true), false);
  await sendChatMessage(admin, studentId, 'admin' + id, true, 'warning', 'Check your upload');
  const warning = await thread();
  assert.equal(warning.latest.kind, 'warning');
  assert.equal(isUnread(warning, false), true);
  await denied(updateDoc(doc(history(student), warning.lastId), { text: 'edited' }));
  await denied(updateDoc(ref(student), { 'latest.text': 'edited' }));
  await denied(setDoc(doc(history(student)), { ...first.latest, createdAt: serverTimestamp() }));
  for (const text of ['  ', 'x'.repeat(2001)]) {
    const batch = writeBatch(student);
    const msg = doc(history(student));
    const latest = { ...first.latest, text, createdAt: serverTimestamp() };
    batch.set(msg, latest).set(ref(student), { latest, lastId: msg.id, seenId: '' });
    await denied(batch.commit());
  }
  await sendChatMessage(admin, studentId, 'admin' + id, true, 'message', 'Follow-up');
  await denied(markChatSeen(student, warning));
  await markChatSeen(student, await thread());
  assert.equal(isUnread(await thread(), false), false);
  await sendChatMessage(student, studentId, studentId, false, 'message', 'Thanks');
  assert.equal((await getDocs(history(student))).size, 4);
  assert.ok((await getDocs(collection(admin, 'adminChats'))).size > 0);
});
