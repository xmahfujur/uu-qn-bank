import { createContext, useContext } from 'react';
import { academicCatalog } from '../utils/academicCatalog';

export const AcademicCatalog = createContext(academicCatalog([]));

// Upload and edit use the same live hierarchy as the dashboard. Old drafts may
// contain IDs for a duplicate department, batch or semester.
export function usePaperOptions(dept: string, batch: string, semester: string) {
  const catalog = useContext(AcademicCatalog);
  const selectedDept = catalog.departmentId(dept);
  const selectedBatch = catalog.batchId(batch);
  const selectedSemester = catalog.semesterId(semester);
  const batches = catalog.batches.filter(b => b.departmentId === selectedDept);
  const semesters = catalog.semesters.filter(s => s.batchId === selectedBatch);
  const validSelection = catalog.departments.some(d => d.id === selectedDept) &&
    batches.some(b => b.id === selectedBatch) && semesters.some(s => s.id === selectedSemester);
  return { departments: catalog.departments, batches, semesters, selectedDept, selectedBatch, selectedSemester, validSelection };
}
