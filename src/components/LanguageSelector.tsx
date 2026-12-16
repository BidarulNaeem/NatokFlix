import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { LANGUAGE_OPTIONS } from '../lib/i18n';

export function LanguageSelector({
  placement = 'down',
  buttonClassName = '',
}: {
  placement?: 'down' | 'up';
  buttonClassName?: string;
}) {
  const { language, setLanguage } = useApp();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const current =
    LANGUAGE_OPTIONS.find((opt) => opt.code === language) || LANGUAGE_OPTIONS[0];

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Select site language"
        onClick={() => setOpen((prev) => !prev)}
        className={
          buttonClassName ||
          'min-h-[40px] px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors'
        }
      >
        <Globe className="w-4 h-4 text-zinc-400 shrink-0" />
        <span>{current.nativeLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Site languages"
          className={`absolute right-0 z-50 w-44 rounded-xl bg-[#141418] border border-white/15 shadow-2xl p-1.5 space-y-0.5 ${
            placement === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          {LANGUAGE_OPTIONS.map((opt) => {
            const active = opt.code === language;
            return (
              <button
                key={opt.code}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  setLanguage(opt.code);
                  setOpen(false);
                }}
                className={`w-full min-h-[38px] px-3 py-1.5 rounded-lg text-left text-xs sm:text-sm flex items-center justify-between gap-2 transition-colors ${
                  active
                    ? 'bg-rose-600/20 text-white font-semibold'
                    : 'text-zinc-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span>{opt.nativeLabel}</span>
                  {opt.label !== opt.nativeLabel && (
                    <span className="text-[11px] text-zinc-500">{opt.label}</span>
                  )}
                </span>
                {active && <Check className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
