import assert from 'node:assert/strict';
import test from 'node:test';
import { markPopupShown, nextPopup, popupDue, resetAnnouncementTimer } from '../src/utils/popupTiming';
import { inboxRows, type ChatThread } from '../src/utils/adminChat';
import type { UserProfile } from '../src/types';

test('each popup has an independent rolling 24-hour cooldown, including across midnight', t => {
  const start = Date.parse('2026-12-19T23:59:00+06:00');
  const day = 24 * 60 * 60 * 1000;
  t.mock.method(Date, 'now', () => start);
  assert.equal(nextPopup(false, false), null);
  assert.equal(nextPopup(false, true), 'install');
  assert.equal(nextPopup(true, true), 'announcement');
  markPopupShown('announcement');
  assert.equal(nextPopup(true, false), null);
  assert.equal(nextPopup(true, true), 'install');
  markPopupShown('install', start + 90_000);
  assert.equal(popupDue('announcement', start + 120_000), false);
  assert.equal(popupDue('announcement', start + day - 1), false);
  assert.equal(popupDue('announcement', start + day), true);
  assert.equal(popupDue('install', start + day), false);
  assert.equal(popupDue('install', start + day + 90_000), true);
  resetAnnouncementTimer();
  assert.equal(popupDue('announcement', start + 120_000), true);
  assert.equal(popupDue('install', start + 120_000), false);
});

test('inbox keeps conversation order and only finds new recipients via search', () => {
  const students: UserProfile[] = ['Sami', 'Mia', 'Samir', 'Staff'].map(username => ({
    uid: username, username, email: username.toLowerCase() + '@example.com', photoURL: '',
    role: username === 'Staff' ? 'super_admin' : 'user', uploadCount: 0, likesReceived: 0, createdAt: ''
  }));
  const threads: ChatThread[] = ['Samir', 'Mia'].map((studentId, i) => ({
    studentId, lastId: 'message' + i, seenId: '',
    latest: { text: 'Hello', fromAdmin: !i, kind: i ? 'message' : 'warning',
      senderId: i ? studentId : 'Staff', createdAt: null }
  }));
  const ids = (term: string) => inboxRows(threads, students, term).map(row => row.student.uid);
  assert.deepEqual(inboxRows([], students, ''), []);
  assert.deepEqual(ids(''), ['Samir', 'Mia']);
  assert.deepEqual(ids(' @ '), ['Samir', 'Mia']);
  assert.deepEqual(ids('@SAM'), ['Samir', 'Sami']);
  assert.deepEqual(ids('SAMI@EXAMPLE.COM'), ['Sami']);
  assert.deepEqual(ids('Staff'), []);
  assert.equal(inboxRows(threads, students, 'Sami')[1].thread, undefined);
  assert.deepEqual(ids(''), ['Samir', 'Mia']);
});
