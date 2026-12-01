import { useEffect, useRef } from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';
import {
  playCountdownCue,
  stopCountdownAudio,
} from '../utils/countdownAudio';

interface CountdownOverlayProps {
  open: boolean;
  phaseId: string;
  secondsLeft: number;
  totalSeconds: number;
  title: string;
  subtitle: string;
  soundEnabled: boolean;
  allowCancel?: boolean;
  cancelLabel?: string;
  onCancel?: () => void;
}

export function CountdownOverlay({
  open,
  phaseId,
  secondsLeft,
  totalSeconds,
  title,
  subtitle,
  soundEnabled,
  allowCancel = false,
  cancelLabel = 'Batalkan',
  onCancel,
}: CountdownOverlayProps) {
  const lastSpokenKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open || secondsLeft <= 0) return;
    const key = `${phaseId}:${secondsLeft}`;
    if (lastSpokenKeyRef.current === key) return;
    lastSpokenKeyRef.current = key;
    if (soundEnabled) {
      playCountdownCue(secondsLeft);
    }
  }, [open, phaseId, secondsLeft, soundEnabled]);

  useEffect(() => {
    if (!open) {
      lastSpokenKeyRef.current = null;
      stopCountdownAudio();
    }
  }, [open]);

  useEffect(() => {
    return () => {
      stopCountdownAudio();
    };
  }, []);

  if (!open || secondsLeft <= 0) return null;

  const displayDigit = Math.max(1, Math.min(totalSeconds, Math.ceil(secondsLeft)));
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const ratio = totalSeconds > 0 ? Math.max(0, Math.min(1, displayDigit / totalSeconds)) : 0;
  const strokeOffset = circumference * (1 - ratio);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="assertive"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-sm rounded-3xl border border-[var(--accent-border)] bg-[var(--bg-surface)] p-6 text-center shadow-2xl">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
          {soundEnabled ? (
            <>
              <Volume2 className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              <span>Suara hitung mundur aktif</span>
            </>
          ) : (
            <>
              <VolumeX className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <span>Mode tanpa suara</span>
            </>
          )}
        </div>

        <div className="relative mx-auto mt-5 flex h-32 w-32 items-center justify-center">
          <svg
            className="h-32 w-32 -rotate-90"
            viewBox="0 0 120 120"
            aria-hidden="true"
          >
            <circle
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              stroke="var(--border-hairline)"
              strokeWidth="8"
            />
            <circle
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeOffset}
              className="transition-all duration-300 ease-out"
            />
          </svg>
          <span className="absolute font-mono text-5xl font-extrabold tracking-tight text-[var(--accent-text)] tabular-nums">
            {displayDigit}
          </span>
        </div>

        <h2 className="mt-4 text-lg font-bold tracking-tight text-[var(--text-primary)]">
          {title}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
          {subtitle}
        </p>

        {allowCancel && onCancel && (
          <button
            type="button"
            onClick={() => {
              stopCountdownAudio();
              onCancel();
            }}
            className="mt-5 min-h-[42px] w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--danger-border)] hover:text-[var(--danger)] sm:text-sm"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>{cancelLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
}
