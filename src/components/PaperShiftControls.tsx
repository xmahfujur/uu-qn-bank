import { Layers, Moon, Sun } from 'lucide-react';
import { PAPER_SHIFTS, paperShift, type PaperShift, type ShiftFilter } from '../types';

export function PaperShiftField({ value, onChange }: {
  value: PaperShift;
  onChange: (shift: PaperShift) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">Shift *</legend>
      <div className="grid grid-cols-2 gap-2 sm:gap-4">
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
              <span>{shift}<span className="hidden sm:inline"> Shift</span></span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

interface FilterProps {
  id: string;
  value: ShiftFilter;
  onChange: (value: ShiftFilter) => void;
}

export function PaperShiftButtons({ id, value, onChange }: FilterProps) {
  return (
    <div id={id} role="group" aria-label="Filter by shift"
      className="flex w-full sm:w-fit items-center gap-1 rounded-2xl bg-white dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800 shadow-sm">
      {(['All', ...PAPER_SHIFTS] as const).map(shift => {
        const Icon = shift === 'All' ? Layers : shift === 'Day' ? Sun : Moon;
        return (
          <button key={shift} type="button" aria-pressed={value === shift}
            onClick={() => onChange(shift)}
            className={`flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-1 sm:px-4 min-h-10 rounded-xl cursor-pointer font-semibold text-xs sm:text-sm whitespace-nowrap transition-colors ${
              value === shift
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}>
            <Icon aria-hidden="true" className="w-4 h-4" />
            <span>{shift}<span className="hidden sm:inline">{shift === 'All' ? ' Shifts' : ' Shift'}</span></span>
          </button>
        );
      })}
    </div>
  );
}

export function PaperShiftFilter({ id, value, onChange }: FilterProps) {
  return (
    <select
      id={id}
      aria-label="Filter by shift"
      value={value}
      onChange={e => onChange(e.target.value === 'All' ? 'All' : paperShift(e.target.value))}
      className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-700 dark:text-slate-300 cursor-pointer font-semibold"
    >
      <option value="All">All Shifts</option>
      {PAPER_SHIFTS.map(shift => <option key={shift} value={shift}>{shift}</option>)}
    </select>
  );
}
