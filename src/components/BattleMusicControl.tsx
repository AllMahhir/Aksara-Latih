import { useEffect, useRef, useState } from 'react';
import { Music2, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';

interface BattleMusicControlProps {
  enabled: boolean;
  volume: number; // 0..1
  autoplayBlocked?: boolean;
  trackName?: string;
  titleLabel?: string;
  compact?: boolean;
  popoverAlign?: 'left' | 'right';
  onToggleEnabled: () => void;
  onChangeVolume: (volume: number) => void;
  onUnlockTap?: () => void;
}

const VOLUME_PRESETS = [35, 70, 100] as const;

export function BattleMusicControl({
  enabled,
  volume,
  autoplayBlocked = false,
  trackName,
  titleLabel = 'Volume Musik',
  compact = false,
  popoverAlign = 'right',
  onToggleEnabled,
  onChangeVolume,
  onUnlockTap,
}: BattleMusicControlProps) {
  const [isVolumeOpen, setIsVolumeOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isVolumeOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsVolumeOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsVolumeOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isVolumeOpen]);

  const percent = Math.round(Math.min(1, Math.max(0, volume)) * 100);
  const needsUnlock = enabled && autoplayBlocked;

  const buttonSizeClass = compact
    ? 'min-h-[30px] rounded-lg px-2 py-1 text-[11px]'
    : 'min-h-[40px] rounded-xl px-3 py-1.5 text-xs';

  const sliderButtonSizeClass = compact
    ? 'min-h-[30px] rounded-lg px-2 py-1 text-[11px]'
    : 'min-h-[40px] rounded-xl px-2.5 py-1.5 text-xs';

  const iconSizeClass = compact ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0';

  const popoverAlignClass =
    popoverAlign === 'left'
      ? 'left-0 sm:left-0'
      : 'left-0 sm:left-auto sm:right-0';

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-1">
      <button
        type="button"
        aria-pressed={enabled}
        aria-label={
          needsUnlock
            ? 'Ketuk untuk memutar musik latar'
            : enabled
              ? 'Matikan musik latar'
              : 'Aktifkan musik latar'
        }
        onClick={() => {
          if (needsUnlock && onUnlockTap) {
            onUnlockTap();
            return;
          }
          onToggleEnabled();
        }}
        className={`${buttonSizeClass} inline-flex items-center gap-1 border font-semibold transition-all active:scale-95 whitespace-nowrap ${
          needsUnlock
            ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]'
            : enabled
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:border-[var(--accent)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        {needsUnlock ? (
          <Music2 className={iconSizeClass} aria-hidden="true" />
        ) : enabled ? (
          <Volume2 className={iconSizeClass} aria-hidden="true" />
        ) : (
          <VolumeX className={iconSizeClass} aria-hidden="true" />
        )}
        <span>{needsUnlock ? 'Putar Musik' : enabled ? 'Musik ON' : 'Musik OFF'}</span>
      </button>

      <button
        type="button"
        aria-expanded={isVolumeOpen}
        aria-label={`Atur volume musik (${percent}%)`}
        onClick={() => setIsVolumeOpen((prev) => !prev)}
        className={`${sliderButtonSizeClass} inline-flex items-center gap-1 border font-medium transition-all active:scale-95 whitespace-nowrap ${
          isVolumeOpen
            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
            : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <SlidersHorizontal className={iconSizeClass} aria-hidden="true" />
        <span className="font-mono text-[11px] font-semibold tabular-nums">{percent}%</span>
      </button>

      {isVolumeOpen && (
        <div
          role="dialog"
          aria-label="Pengaturan volume musik"
          className={`absolute top-full z-40 mt-2 w-64 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5 shadow-2xl ${popoverAlignClass}`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="block text-xs font-bold text-[var(--text-primary)]">
                {titleLabel}
              </span>
              {trackName && enabled && (
                <span className="mt-0.5 block truncate text-[11px] text-[var(--text-secondary)]">
                  Trek: {trackName}
                </span>
              )}
            </div>
            <span className="font-mono text-xs font-semibold text-[var(--accent-text)] tabular-nums shrink-0">
              {percent}%
            </span>
          </div>

          <div className="mt-3">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={percent}
              aria-label="Geser volume musik"
              onChange={(e) => {
                const nextPct = Number(e.target.value);
                onChangeVolume(Math.min(1, Math.max(0, nextPct / 100)));
              }}
              className="h-2 w-full cursor-pointer accent-[var(--accent)]"
            />
          </div>

          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {VOLUME_PRESETS.map((preset) => {
              const isSelected = Math.abs(percent - preset) <= 2;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onChangeVolume(preset / 100)}
                  className={`min-h-[32px] rounded-lg border font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                    isSelected
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {preset}%
                </button>
              );
            })}
          </div>

          {!enabled && (
            <p className="mt-2.5 text-[11px] text-[var(--text-muted)]">
              Musik sedang nonaktif. Tekan <strong className="text-[var(--text-primary)]">Musik OFF</strong> untuk mengaktifkan kembali.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
