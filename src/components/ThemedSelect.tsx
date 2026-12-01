import { useEffect, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';

export interface ThemedSelectOption {
  value: string;
  label: string;
  meta?: string;
}

interface ThemedSelectProps {
  id?: string;
  label: string;
  modalTitle?: string;
  value: string;
  options: ThemedSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

export function ThemedSelect({
  id,
  label,
  modalTitle,
  value,
  options,
  placeholder = 'Pilih salah satu...',
  disabled = false,
  onChange,
}: ThemedSelectProps) {
  const [isOpen, setIsOpen] = useState(false);

  const selectedOption = options.find((opt) => opt.value === value) || options[0] || null;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled || options.length === 0}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(true)}
        className="mt-1.5 min-h-[46px] flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-left transition-colors duration-150 hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface-subtle)]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <div className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.meta && (
            <span className="mt-0.5 block truncate text-[11px] font-normal text-[var(--text-secondary)] tabular-nums">
              {selectedOption.meta}
            </span>
          )}
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-[var(--accent-text)]' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={modalTitle || label}
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 backdrop-blur-[2px] sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl sm:rounded-2xl pb-safe sm:pb-0"
          >
            {/* Mobile Drag Handle */}
            <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />

            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3 sm:px-5 sm:py-3.5">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-bold text-[var(--text-primary)] sm:text-base">
                  {modalTitle || label}
                </h3>
                <p className="text-[11px] font-normal text-[var(--text-secondary)] tabular-nums">
                  {options.length} pilihan tersedia
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Tutup daftar pilihan"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Option List */}
            <div
              role="listbox"
              aria-label={label}
              className="flex-1 space-y-2 overflow-y-auto overscroll-contain p-3 sm:p-4"
            >
              {options.map((opt) => {
                const isSelected = opt.value === (selectedOption?.value ?? value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(opt.value);
                      setIsOpen(false);
                    }}
                    className={`min-h-[50px] flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-all duration-150 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                      isSelected
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/50 hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-subtle)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm leading-snug ${
                          isSelected
                            ? 'font-semibold text-[var(--accent-text)]'
                            : 'font-medium text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.label}
                      </p>
                      {opt.meta && (
                        <p className="mt-0.5 text-xs font-normal text-[var(--text-secondary)] tabular-nums">
                          {opt.meta}
                        </p>
                      )}
                    </div>

                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        isSelected
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                      }`}
                      aria-hidden="true"
                    >
                      {isSelected && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
