import assert from 'node:assert/strict';
import test from 'node:test';
import { academicCatalog, departmentConflict } from '../src/utils/academicCatalog';

const original = { id: 'original', name: 'Business Administration', code: 'BBA', createdAt: '2026-07-05' };
const copy = { id: 'copy', name: ' business   Administration ', code: 'bba ', createdAt: '2026-11-17' };
const other = { id: 'other', name: 'Computer Science', code: 'CSE', createdAt: original.createdAt };

test('departments keep the oldest ID regardless of snapshot order', () => {
  for (const list of [[copy, original, other], [original, other, copy]]) {
    const catalog = academicCatalog(list);
    assert.deepEqual(catalog.departments, [original, other]);
    assert.deepEqual(catalog.departmentMembers(original.id), ['original', 'copy']);
    assert.equal(catalog.departmentId('copy'), 'original');
    assert.equal(catalog.departmentId('unknown'), 'unknown');
  }
});

test('batches and terms merge only under matching parents and preserve unique options', () => {
  const batch = { id: 'b', name: 'Batch 55', departmentId: original.id, createdAt: original.createdAt };
  const semester = { id: 's', batchId: batch.id, name: 'Spring 2026', createdAt: original.createdAt };
  const catalog = academicCatalog([copy, original, other], [
    { ...batch, id: 'copy-b', departmentId: copy.id, createdAt: copy.createdAt },
    batch,
    { ...batch, id: 'extra', departmentId: copy.id, name: 'Batch 56' },
    { ...batch, id: 'other-b', departmentId: other.id }
  ], [
    { ...semester, id: 'copy-s', batchId: 'copy-b', createdAt: copy.createdAt },
    semester,
    { ...semester, id: 'extra-s', batchId: 'copy-b', name: 'Fall 2026' },
    { ...semester, id: 'other-s', batchId: 'other-b' }
  ]);
  assert.equal(catalog.batches.length, 3);
  assert.equal(catalog.semesters.length, 3);
  assert.equal(catalog.batches.find(b => b.id === 'extra')?.departmentId, original.id);
  assert.equal(catalog.semesters.find(s => s.id === 'extra-s')?.batchId, batch.id);
  assert.equal(catalog.batchId('other-b'), 'other-b');
  assert.equal(catalog.semesterId('other-s'), 'other-s');
  const saved = { id: 'paper', departmentId: copy.id, batchId: 'copy-b', semesterId: 'copy-s' };
  assert.deepEqual(catalog.resolvePaper(saved), {
    id: 'paper', departmentId: original.id, batchId: batch.id, semesterId: semester.id
  });
  assert.equal(saved.departmentId, copy.id);
});

test('admin creation and edits reject a reused code or name but allow the current department', () => {
  const list = [original, other];
  assert.equal(departmentConflict(list, 'Different', ' bba '), original);
  assert.equal(departmentConflict(list, copy.name, 'NEW'), original);
  assert.equal(departmentConflict(list, copy.name, copy.code, original.id), undefined);
  assert.equal(departmentConflict(list, 'Different', 'cse', original.id), other);
});
