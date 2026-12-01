import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Flame,
  History as HistoryIcon,
  RotateCcw,
  Share2,
  Star,
  Swords,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { BattleResultPanel } from './BattleResultPanel';
import { RichContent } from './RichContent';
import type { BattleHistoryEntry, QuizSessionResult } from '../types/quiz';
import { computeHistoryStats, computeSessionBreakdown } from '../utils/analytics';
import { formatDateId } from '../utils/storage';

export type HistorySectionTab = 'solo' | 'battle';

interface HistoryViewProps {
  activeTab: HistorySectionTab;
  onChangeTab: (tab: HistorySectionTab) => void;
  history: QuizSessionResult[];
  battleHistory: BattleHistoryEntry[];
  weeklyTarget?: number;
  onChangeWeeklyTarget?: (target: number) => void;
  onOpenReview: (session: QuizSessionResult) => void;
  onRetakeSession: (session: QuizSessionResult) => void;
  onRetakeIncorrectSession?: (session: QuizSessionResult) => void;
  onShareSession: (session: QuizSessionResult) => void;
  onDeleteSession: (id: string) => void;
  onClearAll: () => void;
  onRetakeBattleSolo: (entry: BattleHistoryEntry) => void;
  onRematchBattle: (entry: BattleHistoryEntry) => void;
  onDeleteBattle: (id: string) => void;
  onClearAllBattle: () => void;
  onCreateNew: () => void;
  onGoToBattle: () => void;
}

export function HistoryView({
  activeTab,
  onChangeTab,
  history,
  battleHistory,
  weeklyTarget = 5,
  onOpenReview,
  onRetakeSession,
  onRetakeIncorrectSession,
  onShareSession,
  onDeleteSession,
  onClearAll,
  onRetakeBattleSolo,
  onRematchBattle,
  onDeleteBattle,
  onClearAllBattle,
  onCreateNew,
  onGoToBattle,
}: HistoryViewProps) {
  const [pendingDeleteSession, setPendingDeleteSession] = useState<QuizSessionResult | null>(null);
  const [pendingDeleteBattle, setPendingDeleteBattle] = useState<BattleHistoryEntry | null>(null);
  const [showClearAllConfirm, setShowClearAllConfirm] = useState<HistorySectionTab | null>(null);
  const [selectedBattle, setSelectedBattle] = useState<BattleHistoryEntry | null>(null);

  useEffect(() => {
    if (!pendingDeleteSession && !pendingDeleteBattle && !showClearAllConfirm) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingDeleteSession(null);
        setPendingDeleteBattle(null);
        setShowClearAllConfirm(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingDeleteSession, pendingDeleteBattle, showClearAllConfirm]);

  useEffect(() => {
    if (activeTab !== 'battle') {
      setSelectedBattle(null);
    }
  }, [activeTab]);

  const stats = useMemo(
    () => computeHistoryStats(history, weeklyTarget),
    [history, weeklyTarget]
  );

  const battleStats = useMemo(() => {
    let scoreSum = 0;
    for (const item of battleHistory) {
      const me = item.participants.find((p) => p.clientId === item.myClientId);
      scoreSum += Math.max(0, Number(me?.score ?? 0));
    }
    const total = battleHistory.length;
    const averageScore = total > 0 ? Math.round(scoreSum / total) : 0;
    return { total, averageScore };
  }, [battleHistory]);

  if (activeTab === 'battle' && selectedBattle) {
    return (
      <BattleResultPanel
        code={selectedBattle.code}
        title={selectedBattle.title}
        finishedAt={selectedBattle.finishedAt}
        myClientId={selectedBattle.myClientId}
        winnerClientId={selectedBattle.winnerClientId}
        winReason={selectedBattle.winReason}
        participants={selectedBattle.participants}
        quiz={selectedBattle.quiz}
        backActionLabel="Kembali ke Riwayat Duel"
        onBackAction={() => setSelectedBattle(null)}
        secondaryActionLabel="Latih Mandiri"
        onSecondaryAction={() => onRetakeBattleSolo(selectedBattle)}
        primaryActionLabel="Tanding Lagi"
        onPrimaryAction={() => onRematchBattle(selectedBattle)}
      />
    );
  }

  const canClearCurrentTab =
    activeTab === 'solo' ? history.length > 0 : battleHistory.length > 0;

  return (
    <main className="mx-auto max-w-4xl px-3.5 py-4 sm:px-6 sm:py-6">
      {/* Compact Page Title */}
      <div className="flex items-center justify-between gap-2 pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="h-5 w-5 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
          <h1 className="truncate text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl">
            Riwayat &amp; Progres Belajar
          </h1>
        </div>

        {canClearCurrentTab && (
          <button
            type="button"
            onClick={() => setShowClearAllConfirm(activeTab)}
            className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--danger-border)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Bersihkan</span>
          </button>
        )}
      </div>

      {/* Primary Metrics Only: Rata-rata Skor, Total Latihan Selesai, Streak Belajar */}
      <section aria-label="Ringkasan progres utama" className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-3 text-center sm:px-4 sm:py-3.5">
          <Star className="h-4 w-4 text-[var(--accent-text)] sm:h-5 sm:w-5" aria-hidden="true" />
          <p className="mt-1.5 text-[11px] font-medium leading-tight text-[var(--text-secondary)] sm:text-xs">
            Rata-rata Skor
          </p>
          <p className="mt-1 font-mono text-lg font-bold text-[var(--text-primary)] tabular-nums sm:text-2xl">
            {stats.averageScore}
            <span className="text-[11px] font-normal text-[var(--text-muted)] sm:text-xs"> / 100</span>
          </p>
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-3 text-center sm:px-4 sm:py-3.5">
          <CheckCircle2 className="h-4 w-4 text-[var(--success)] sm:h-5 sm:w-5" aria-hidden="true" />
          <p className="mt-1.5 text-[11px] font-medium leading-tight text-[var(--text-secondary)] sm:text-xs">
            Total Latihan Selesai
          </p>
          <p className="mt-1 font-mono text-lg font-bold text-[var(--text-primary)] tabular-nums sm:text-2xl">
            {stats.totalSessions}
            <span className="text-[11px] font-normal text-[var(--text-muted)] sm:text-xs"> sesi</span>
          </p>
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-3 text-center sm:px-4 sm:py-3.5">
          <Flame className="h-4 w-4 text-[var(--warning)] sm:h-5 sm:w-5" aria-hidden="true" />
          <p className="mt-1.5 text-[11px] font-medium leading-tight text-[var(--text-secondary)] sm:text-xs">
            Streak Belajar
          </p>
          <p className="mt-1 font-mono text-lg font-bold text-[var(--text-primary)] tabular-nums sm:text-2xl">
            {stats.streakDays}
            <span className="text-[11px] font-normal text-[var(--text-muted)] sm:text-xs"> Hari</span>
          </p>
        </div>
      </section>

      {/* Compact Category Switcher: Latihan Mandiri vs Tanding */}
      <div
        role="tablist"
        aria-label="Kategori riwayat belajar"
        className="mt-3 grid grid-cols-2 gap-2 sm:gap-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'solo'}
          onClick={() => onChangeTab('solo')}
          className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left transition-colors sm:px-4 sm:py-3 ${
            activeTab === 'solo'
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                activeTab === 'solo'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                  : 'bg-[var(--bg-surface-subtle)] text-[var(--accent-text)]'
              }`}
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                Latihan Mandiri
              </p>
              <p className="truncate text-[11px] text-[var(--text-secondary)] tabular-nums">
                {history.length} sesi · {stats.averageScore} rata-rata
              </p>
            </div>
          </div>
          <ChevronRight
            className={`h-4 w-4 shrink-0 ${
              activeTab === 'solo' ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
            }`}
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'battle'}
          onClick={() => onChangeTab('battle')}
          className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left transition-colors sm:px-4 sm:py-3 ${
            activeTab === 'battle'
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                activeTab === 'battle'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                  : 'bg-[var(--bg-surface-subtle)] text-[var(--accent-text)]'
              }`}
            >
              <Swords className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                Tanding 1 vs 1
              </p>
              <p className="truncate text-[11px] text-[var(--text-secondary)] tabular-nums">
                {battleStats.total} kali · {battleStats.averageScore} rata-rata
              </p>
            </div>
          </div>
          <ChevronRight
            className={`h-4 w-4 shrink-0 ${
              activeTab === 'battle' ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* TAB 1: LATIHAN MANDIRI */}
      {activeTab === 'solo' && (
        <section aria-label="Daftar riwayat latihan mandiri" className="mt-4 space-y-2.5">
          {history.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-8 text-center">
              <BookOpen className="mx-auto h-7 w-7 text-[var(--text-muted)]" aria-hidden="true" />
              <h2 className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
                Belum ada riwayat latihan mandiri
              </h2>
              <button
                type="button"
                onClick={onCreateNew}
                className="mt-4 min-h-[40px] rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                Buat Latihan Pertama
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 px-0.5">
                <HistoryIcon className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Riwayat Terbaru
                </h2>
              </div>

              {history.map((item) => {
                const breakdown = computeSessionBreakdown(item);
                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:p-4"
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] min-[380px]:flex">
                        <BookOpen className="h-4 w-4" aria-hidden="true" />
                      </span>

                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-bold text-[var(--text-primary)] sm:text-[15px]">
                          <RichContent text={item.quiz.title} inline />
                        </h3>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                          {formatDateId(item.createdAt)} · Skor:{' '}
                          <span className="font-mono font-bold text-[var(--text-primary)]">
                            {item.score} / 100
                          </span>
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs tabular-nums">
                          <span className="font-medium text-[var(--success)]">
                            {breakdown.correctCount} benar
                          </span>
                          <span aria-hidden="true" className="text-[var(--text-muted)]">
                            ·
                          </span>
                          <span className="font-medium text-[var(--danger)]">
                            {breakdown.incorrectCount} salah
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                      <button
                        type="button"
                        onClick={() => onOpenReview(item)}
                        className="min-h-[36px] flex-1 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-center text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap sm:flex-none sm:px-3.5"
                      >
                        Lihat Pembahasan
                      </button>
                      <button
                        type="button"
                        onClick={() => onRetakeSession(item)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ulangi</span>
                      </button>
                      {onRetakeIncorrectSession &&
                        breakdown.incorrectCount + breakdown.unansweredCount > 0 && (
                          <button
                            type="button"
                            onClick={() => onRetakeIncorrectSession(item)}
                            className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] px-2.5 py-1.5 text-xs font-semibold text-[var(--warning)] transition-colors hover:opacity-90 whitespace-nowrap"
                          >
                            <Target className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              Latih Salah ({breakdown.incorrectCount + breakdown.unansweredCount})
                            </span>
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => onShareSession(item)}
                        aria-label={`Bagikan paket ${item.quiz.title}`}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] whitespace-nowrap"
                      >
                        <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Bagikan</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteSession(item)}
                        aria-label={`Hapus riwayat ${item.quiz.title}`}
                        className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition-colors hover:border-[var(--danger-border)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </>
          )}
        </section>
      )}

      {/* TAB 2: TANDING 1 VS 1 */}
      {activeTab === 'battle' && (
        <section aria-label="Daftar riwayat duel 1 vs 1" className="mt-4 space-y-2.5">
          {battleHistory.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-8 text-center">
              <Swords className="mx-auto h-7 w-7 text-[var(--text-muted)]" aria-hidden="true" />
              <h2 className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
                Belum ada riwayat tanding 1 vs 1
              </h2>
              <button
                type="button"
                onClick={onGoToBattle}
                className="mt-4 min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                <Swords className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mulai Tanding</span>
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 px-0.5">
                <HistoryIcon className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Riwayat Tanding
                </h2>
              </div>

              {battleHistory.map((item) => {
                const me = item.participants.find((p) => p.clientId === item.myClientId);
                const opponent = item.participants.find((p) => p.clientId !== item.myClientId);
                const isDraw = item.winReason === 'draw';
                const iWon = !isDraw && item.winnerClientId === item.myClientId;
                const myScore = me?.score ?? 0;
                const myCorrect = me?.correctCount ?? 0;
                const myIncorrect = me?.incorrectCount ?? 0;
                const resultLabel = isDraw ? 'Seri' : iWon ? 'Menang' : 'Kalah';

                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:p-4"
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] min-[380px]:flex">
                        <Swords className="h-4 w-4" aria-hidden="true" />
                      </span>

                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-bold text-[var(--text-primary)] sm:text-[15px]">
                          <RichContent text={item.title} inline />
                        </h3>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                          {formatDateId(item.finishedAt)} · Skor:{' '}
                          <span className="font-mono font-bold text-[var(--text-primary)]">
                            {myScore} / 100
                          </span>{' '}
                          <span
                            className={`font-semibold ${
                              iWon
                                ? 'text-[var(--success)]'
                                : isDraw
                                  ? 'text-[var(--accent-text)]'
                                  : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            ({resultLabel}
                            {opponent?.name ? ` vs ${opponent.name}` : ''})
                          </span>
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs tabular-nums">
                          <span className="font-medium text-[var(--success)]">
                            {myCorrect} benar
                          </span>
                          <span aria-hidden="true" className="text-[var(--text-muted)]">
                            ·
                          </span>
                          <span className="font-medium text-[var(--danger)]">
                            {myIncorrect} salah
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                      <button
                        type="button"
                        onClick={() => setSelectedBattle(item)}
                        className="min-h-[36px] flex-1 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-center text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap sm:flex-none sm:px-3.5"
                      >
                        Lihat Pembahasan
                      </button>
                      <button
                        type="button"
                        onClick={() => onRetakeBattleSolo(item)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ulangi</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteBattle(item)}
                        aria-label={`Hapus riwayat duel ${item.title}`}
                        className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition-colors hover:border-[var(--danger-border)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </>
          )}
        </section>
      )}

      {/* Modal Konfirmasi Hapus Riwayat Latihan Mandiri Terpilih */}
      {pendingDeleteSession && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-history-title"
          onClick={() => setPendingDeleteSession(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-[2px] sm:items-center sm:p-4 no-print"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 pb-safe shadow-2xl sm:rounded-2xl sm:p-6"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="confirm-delete-history-title"
                    className="text-base font-bold text-[var(--text-primary)]"
                  >
                    Hapus Riwayat Latihan?
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    Riwayat sesi yang dipilih akan dihapus permanen dari perangkat ini.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingDeleteSession(null)}
                aria-label="Tutup dialog konfirmasi"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)] shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
              <p className="text-sm font-semibold text-[var(--text-primary)] line-clamp-2">
                <RichContent text={pendingDeleteSession.quiz.title} inline />
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                {formatDateId(pendingDeleteSession.createdAt)} · Skor {pendingDeleteSession.score}
                /100
              </p>
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setPendingDeleteSession(null)}
                className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetId = pendingDeleteSession.id;
                  setPendingDeleteSession(null);
                  onDeleteSession(targetId);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--danger)] px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 active:scale-95"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Hapus</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Riwayat Duel Terpilih */}
      {pendingDeleteBattle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-battle-title"
          onClick={() => setPendingDeleteBattle(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-[2px] sm:items-center sm:p-4 no-print"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 pb-safe shadow-2xl sm:rounded-2xl sm:p-6"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="confirm-delete-battle-title"
                    className="text-base font-bold text-[var(--text-primary)]"
                  >
                    Hapus Riwayat Duel 1 vs 1?
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    Catatan pertandingan dan pembahasan duel ini akan dihapus permanen dari perangkat.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingDeleteBattle(null)}
                aria-label="Tutup dialog konfirmasi"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)] shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
              <p className="text-sm font-semibold text-[var(--text-primary)] line-clamp-2">
                <RichContent text={pendingDeleteBattle.title} inline />
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                {pendingDeleteBattle.code} · {formatDateId(pendingDeleteBattle.finishedAt)}
              </p>
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setPendingDeleteBattle(null)}
                className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetId = pendingDeleteBattle.id;
                  setPendingDeleteBattle(null);
                  onDeleteBattle(targetId);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--danger)] px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 active:scale-95"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Hapus</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Bersihkan Semua Riwayat (Tab Aktif) */}
      {showClearAllConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-clear-all-title"
          onClick={() => setShowClearAllConfirm(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-[2px] sm:items-center sm:p-4 no-print"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 pb-safe shadow-2xl sm:rounded-2xl sm:p-6"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="confirm-clear-all-title"
                    className="text-base font-bold text-[var(--text-primary)]"
                  >
                    {showClearAllConfirm === 'solo'
                      ? 'Bersihkan Semua Riwayat Latihan Mandiri?'
                      : 'Bersihkan Semua Riwayat Tanding 1 vs 1?'}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {showClearAllConfirm === 'solo'
                      ? `Seluruh ${history.length} sesi latihan mandiri akan dihapus permanen. Riwayat duel 1 vs 1 tetap aman.`
                      : `Seluruh ${battleHistory.length} riwayat duel 1 vs 1 akan dihapus permanen. Riwayat latihan mandiri tetap aman.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowClearAllConfirm(null)}
                aria-label="Tutup dialog konfirmasi"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)] shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setShowClearAllConfirm(null)}
                className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = showClearAllConfirm;
                  setShowClearAllConfirm(null);
                  if (target === 'solo') {
                    onClearAll();
                  } else {
                    onClearAllBattle();
                  }
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--danger)] px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 active:scale-95"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Hapus Semua</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
