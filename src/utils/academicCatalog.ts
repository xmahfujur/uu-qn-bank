import type { Batch, Department, Semester } from '../types';
import { sortDepartmentsAlphabetically } from './departmentSort';
import { sortSemestersDescending } from './semesterSort';

export const normalized = (value: string) => (value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function departmentConflict(departments: Department[], name: string, code: string, exceptId?: string) {
  return departments.find(d => d.id !== exceptId &&
    (normalized(d.code) === normalized(code) || normalized(d.name) === normalized(name)));
}

// Keep the original document ID even when Firestore returns a newer copy first.
// Child names are only equivalent inside the same resolved parent.
function group<T extends { id: string; createdAt: string }>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T>();
  const ids = new Map<string, string>();
  for (const row of [...rows].sort((a, b) =>
    String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id.localeCompare(b.id))) {
    const k = key(row);
    const original = groups.get(k) ?? row;
    groups.set(k, original);
    ids.set(row.id, original.id);
  }
  return {
    rows: [...groups.values()],
    resolve: (id: string) => ids.get(id) ?? id,
    members: (id: string) => [...ids].filter(([, original]) => original === id).map(([key]) => key)
  };
}

export function academicCatalog(departments: Department[], batches: Batch[] = [], semesters: Semester[] = []) {
  const depts = group(departments, d => JSON.stringify([normalized(d.code), normalized(d.name)]));
  const classes = group(batches.map(b => ({ ...b, departmentId: depts.resolve(b.departmentId) })),
    b => JSON.stringify([b.departmentId, normalized(b.name)]));
  const terms = group(semesters.map(s => ({ ...s, batchId: classes.resolve(s.batchId) })),
    s => JSON.stringify([s.batchId, normalized(s.name)]));

  return {
    departments: sortDepartmentsAlphabetically(depts.rows),
    batches: classes.rows,
    semesters: sortSemestersDescending(terms.rows),
    departmentId: depts.resolve,
    departmentMembers: depts.members,
    batchId: classes.resolve,
    batchMembers: classes.members,
    semesterId: terms.resolve,
    semesterMembers: terms.members,
    resolvePaper<T extends { departmentId: string; batchId: string; semesterId: string }>(paper: T): T {
      return { ...paper, departmentId: depts.resolve(paper.departmentId),
        batchId: classes.resolve(paper.batchId), semesterId: terms.resolve(paper.semesterId) };
    }
  };
}
