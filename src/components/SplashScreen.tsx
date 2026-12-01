import { useEffect, useState } from 'react';

interface SplashScreenProps {
  onComplete: () => void;
}

export function SplashScreen({ onComplete }: SplashScreenProps) {
  const [isLeaving, setIsLeaving] = useState(false);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const holdMs = prefersReducedMotion ? 220 : 1220;
    const fadeMs = prefersReducedMotion ? 80 : 280;

    const fadeTimer = window.setTimeout(() => {
      setIsLeaving(true);
    }, holdMs);

    const doneTimer = window.setTimeout(() => {
      onComplete();
    }, holdMs + fadeMs);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onComplete]);

  return (
    <div
      role="status"
      aria-label="Memuat Aksara Latih"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-between bg-[var(--bg-canvas)] px-6 py-10 text-[var(--text-primary)] transition-opacity duration-300 pt-safe pb-safe ${
        isLeaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="h-8" aria-hidden="true" />

      <div className="aksara-splash-logo flex w-full max-w-sm flex-col items-center text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] shadow-sm">
          <svg
            viewBox="0 0 48 48"
            className="h-11 w-11 text-[var(--accent)]"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M9 12.5C9 10.567 10.567 9 12.5 9H21.5C22.8807 9 24 10.1193 24 11.5V38.5C24 37.1193 22.8807 36 21.5 36H12.5C10.567 36 9 34.433 9 32.5V12.5Z"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinejoin="round"
            />
            <path
              d="M39 12.5C39 10.567 37.433 9 35.5 9H26.5C25.1193 9 24 10.1193 24 11.5V38.5C24 37.1193 25.1193 36 26.5 36H35.5C37.433 36 39 34.433 39 32.5V12.5Z"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinejoin="round"
            />
            <path
              d="M14 16.5H19.5M14 22H19.5M28.5 16.5H34M28.5 22H32.5"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              d="M28.5 28.5L31 31L35.5 26"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>

        <h1 className="mt-6 text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl">
          Aksara Latih
        </h1>
        <p className="mt-2 text-sm font-normal text-[var(--text-secondary)]">
          Latihan Soal &amp; Evaluasi Terstruktur
        </p>

        <div
          aria-hidden="true"
          className="mt-7 h-1.5 w-48 overflow-hidden rounded-full bg-[var(--bg-surface-subtle)] border border-[var(--border-hairline)]"
        >
          <div className="aksara-splash-bar h-full w-full rounded-full bg-[var(--accent)]" />
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          setIsLeaving(true);
          window.setTimeout(onComplete, 120);
        }}
        className="min-h-[40px] px-4 py-2 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
      >
        Lewati
      </button>
    </div>
  );
}
