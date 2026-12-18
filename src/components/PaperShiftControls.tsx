import { Moon, Sun } from 'lucide-react';
import { PAPER_SHIFTS, paperShift, type PaperShift, type ShiftFilter } from '../types';

export function PaperShiftField({ value, onChange }: {
  value: PaperShift;
  onChange: (shift: PaperShift) => void;
}) {
  return (
    <fieldset>
      <legend className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Shift *</legend>
      <div className="grid grid-cols-2 gap-4">
        {PAPER_SHIFTS.map(shift => {
          const Icon = shift === 'Day' ? Sun : Moon;
          return (
            <label key={shift} className={`flex items-center justify-center gap-2 py-2.5 border rounded-xl text-sm font-medium cursor-pointer ${
              value === shift
                ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-200'
                : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}>
              <input type="radio" name="shift" value={shift} required checked={value === shift}
                onChange={() => onChange(shift)} className="accent-indigo-600" />
              <Icon aria-hidden="true" className="w-4 h-4" />
              {shift}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function PaperShiftFilter({ id, value, onChange, className }: {
  id: string;
  value: ShiftFilter;
  onChange: (value: ShiftFilter) => void;
  className?: string;
}) {
  return (
    <select
      id={id}
      aria-label="Filter by shift"
      value={value}
      onChange={e => onChange(e.target.value === 'All' ? 'All' : paperShift(e.target.value))}
      className={className ?? 'px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-700 dark:text-slate-300 cursor-pointer font-semibold'}
    >
      <option value="All">All Shifts</option>
      {PAPER_SHIFTS.map(shift => <option key={shift} value={shift}>{shift}</option>)}
    </select>
  );
}
