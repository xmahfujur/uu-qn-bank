import { useEffect, useRef } from 'react';
import { Library, Search, X } from 'lucide-react';

interface Props {
  value: string;
  onChange: (query: string) => void;
}

export default function PaperSearch({ value, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest('input,textarea,select,[role="dialog"]'))) return;
      if (document.querySelector('[aria-modal="true"]') || document.body.style.overflow === 'hidden') return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);

  return (
    <div className="order-last lg:order-none flex items-center gap-2 basis-full lg:basis-0 lg:flex-1 min-w-0">
      <form role="search" className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 pl-3 pr-1.5 dark:border-slate-700 dark:bg-slate-900 focus-within:ring-3 focus-within:ring-indigo-500/15 focus-within:border-indigo-500 transition-colors"
        onSubmit={e => {
          e.preventDefault();
          if (value.trim()) {
            input.current?.blur();
            window.scrollTo({ top: 0, behavior: 'instant' });
          }
        }}>
        <Search aria-hidden className="size-4.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
        <input ref={input} id="global-search-input" type="text" inputMode="search" enterKeyHint="search"
          autoComplete="off" spellCheck={false}
          aria-label="Search question papers by course name, code, teacher, department, or batch"
          placeholder="Search papers"
          onFocus={e => { e.currentTarget.placeholder = e.currentTarget.clientWidth > 330 ? "Course, code, teacher, department or batch" : "Search papers"; }}
          onBlur={e => { e.currentTarget.placeholder = "Search papers"; }}
          className="min-w-0 h-10 flex-1 text-base sm:text-sm bg-transparent outline-none placeholder:text-slate-500 dark:placeholder:text-slate-400"
          value={value} onChange={e => onChange(e.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Escape') return;
            if (value) onChange('');
            else input.current?.blur();
          }} />
        {value ? (
          <button type="button" className="p-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Clear search" onClick={() => { onChange(''); input.current?.focus(); }}>
            <X className="size-4" />
          </button>
        ) : (
          <kbd aria-hidden className="hidden lg:block text-xs rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 px-2 py-1 mr-1">/</kbd>
        )}
      </form>
      <a href="/papers" className="lg:hidden flex items-center justify-center gap-1.5 h-10 px-2.5 text-xs font-semibold rounded-xl text-indigo-700 bg-indigo-50 dark:bg-indigo-950 dark:text-indigo-200">
        <Library className="size-4" /> Course
      </a>
    </div>
  );
}
