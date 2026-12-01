import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Flag,
  Layers,
  LayoutGrid,
  Lock,
  LogOut,
  MoreVertical,
  Pause,
  Play,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { BattleMusicControl } from './BattleMusicControl';
import { QuestionDiagram } from './QuestionDiagram';
import { RichContent } from './RichContent';
import {
  getCurrentBattleMusicTrackName,
  loadBattleMusicEnabled,
  loadBattleMusicVolume,
  primeBattleMusic,
  saveBattleMusicEnabled,
  saveBattleMusicVolume,
  setBattleMusicVolume,
  startBattleMusic,
  stopBattleMusic,
  subscribeBattleMusicAutoplayBlocked,
  subscribeBattleMusicTrack,
  unlockBattleMusicFromGesture,
} from '../utils/battleMusic';
import {
  containsArabic,
  detectDominantDirection,
  stripRedundantBenarSalahPrompt,
} from '../utils/mathAndText';
import { stripInlineSvgMarkup } from '../utils/svgSanitizer';
import type { GeneratedQuiz, QuizAnswerValue, QuizConfig } from '../types/quiz';
import {
  formatCorrectKeySummary,
  getCorrectIndices,
  getQuestionType,
  getQuestionTypeLabel,
  getSelectedIndices,
  isAnswerCorrect,
  isQuestionAnswered,
  OPTION_LETTERS,
} from '../utils/questionHelpers';
import { formatSeconds } from '../utils/storage';

interface PracticeStageProps {
  config: QuizConfig;
  quiz: GeneratedQuiz;
  answers: Record<number, QuizAnswerValue>;
  flagged: number[];
  checkedQuestions: number[];
  currentIndex: number;
  remainingSeconds: number;
  elapsedSeconds: number;
  isPaused: boolean;
  focusExitCount: number;
  focusReturnWarning: string | null;
  onDismissFocusWarning: () => void;
  onChangeIndex: (index: number) => void;
  onSelectAnswer: (questionId: number, optionIndex: number) => void;
  onToggleFlag: (questionId: number) => void;
  onCheckQuestion: (questionId: number) => void;
  onTogglePause: () => void;
  onExitSession: () => void;
  onFinish: (timedOut: boolean) => void;
}

export function PracticeStage({
  config,
  quiz,
  answers,
  flagged,
  checkedQuestions,
  currentIndex,
  remainingSeconds,
  elapsedSeconds,
  isPaused,
  focusExitCount,
  focusReturnWarning,
  onDismissFocusWarning,
  onChangeIndex,
  onSelectAnswer,
  onToggleFlag,
  onCheckQuestion,
  onTogglePause,
  onExitSession,
  onFinish,
}: PracticeStageProps) {
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [showExitConfirmModal, setShowExitConfirmModal] = useState(false);
  const [showMobileNavSheet, setShowMobileNavSheet] = useState(false);
  const [showMobileActionMenu, setShowMobileActionMenu] = useState(false);
  const [isViewportShrunk, setIsViewportShrunk] = useState(false);

  // Background music preferences (shared across Solo Practice & Battle Mode)
  const [musicEnabled, setMusicEnabled] = useState<boolean>(() => loadBattleMusicEnabled());
  const [musicVolume, setMusicVolume] = useState<number>(() => loadBattleMusicVolume());
  const [musicAutoplayBlocked, setMusicAutoplayBlocked] = useState(false);
  const [activeTrackName, setActiveTrackName] = useState<string>(() =>
    getCurrentBattleMusicTrackName()
  );
  const musicVolumeRef = useRef(musicVolume);
  musicVolumeRef.current = musicVolume;

  const isFocusMode = config.focusMode === 'fokus';
  const shouldPlayPracticeMusic = musicEnabled && !isPaused;

  useEffect(() => {
    const unsubAutoplay = subscribeBattleMusicAutoplayBlocked(setMusicAutoplayBlocked);
    const unsubTrack = subscribeBattleMusicTrack(setActiveTrackName);
    return () => {
      unsubAutoplay();
      unsubTrack();
      stopBattleMusic();
    };
  }, []);

  useEffect(() => {
    if (shouldPlayPracticeMusic) {
      startBattleMusic(musicVolumeRef.current);
    } else {
      stopBattleMusic();
    }
  }, [shouldPlayPracticeMusic]);

  useEffect(() => {
    setBattleMusicVolume(musicVolume);
  }, [musicVolume]);

  const handleToggleMusic = useCallback(() => {
    setMusicEnabled((prev) => {
      const next = saveBattleMusicEnabled(!prev);
      if (next) {
        primeBattleMusic();
        void unlockBattleMusicFromGesture();
      } else {
        stopBattleMusic();
      }
      return next;
    });
  }, []);

  const handleChangeMusicVolume = useCallback((nextVolume: number) => {
    const saved = saveBattleMusicVolume(nextVolume);
    setMusicVolume(saved);
    primeBattleMusic();
    void unlockBattleMusicFromGesture();
  }, []);
  const questions = quiz.questions;
  const currentQuestion = questions[currentIndex] || questions[0];
  const currentType = getQuestionType(currentQuestion);
  const totalQuestions = questions.length;

  const answeredCount = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  const unansweredCount = totalQuestions - answeredCount;
  const flaggedCount = flagged.length;
  const progressPercent =
    totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;

  const isBelajarMode = config.studyMode === 'belajar';
  const checkedSet = new Set(checkedQuestions);
  const wrongCheckedCount = isBelajarMode
    ? questions.filter((q) => checkedSet.has(q.id) && !isAnswerCorrect(q, answers[q.id])).length
    : 0;
  const correctCheckedCount = isBelajarMode
    ? questions.filter((q) => checkedSet.has(q.id) && isAnswerCorrect(q, answers[q.id])).length
    : 0;

  const isCurrentChecked = checkedQuestions.includes(currentQuestion.id);
  const selectedIndices = getSelectedIndices(currentQuestion, answers[currentQuestion.id]);
  const correctIndices = getCorrectIndices(currentQuestion);
  const isCurrentAnswered = selectedIndices.length > 0;
  const isCurrentCorrect = isAnswerCorrect(currentQuestion, answers[currentQuestion.id]);
  const isCurrentFlagged = flagged.includes(currentQuestion.id);

  const hasTimer = config.durationMinutes > 0;
  const isLowTime = hasTimer && remainingSeconds > 0 && remainingSeconds <= 60;

  // Hide mobile sticky navigation bar if virtual keyboard shrinks viewport or any modal/sheet is active
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let maxObservedHeight = Math.max(window.innerHeight, viewport.height);
    const handleResize = () => {
      if (viewport.height > maxObservedHeight) {
        maxObservedHeight = viewport.height;
      }
      setIsViewportShrunk(maxObservedHeight - viewport.height > 150);
    };
    viewport.addEventListener('resize', handleResize);
    return () => viewport.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showMobileActionMenu) {
          setShowMobileActionMenu(false);
          return;
        }
        if (showMobileNavSheet) {
          setShowMobileNavSheet(false);
          return;
        }
      }

      if (showSubmitModal || showExitConfirmModal || showMobileNavSheet || isPaused) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        onChangeIndex(Math.min(totalQuestions - 1, currentIndex + 1));
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onChangeIndex(Math.max(0, currentIndex - 1));
        return;
      }
      if (isCurrentChecked) return;

      if (currentType === 'benar_salah') {
        if (e.key === '1' || e.key === 'b' || e.key === 'B') {
          onSelectAnswer(currentQuestion.id, 0);
        } else if (e.key === '2' || e.key === 's' || e.key === 'S') {
          onSelectAnswer(currentQuestion.id, 1);
        }
        return;
      }

      const keyMap: Record<string, number> = {
        '1': 0,
        a: 0,
        A: 0,
        '2': 1,
        b: 1,
        B: 1,
        '3': 2,
        c: 2,
        C: 2,
        '4': 3,
        d: 3,
        D: 3,
        '5': 4,
        e: 4,
        E: 4,
      };
      if (e.key in keyMap) {
        const chosenIdx = keyMap[e.key];
        if (chosenIdx < currentQuestion.options.length) {
          onSelectAnswer(currentQuestion.id, chosenIdx);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    currentIndex,
    currentQuestion.id,
    currentQuestion.options.length,
    currentType,
    isCurrentChecked,
    isPaused,
    onChangeIndex,
    onSelectAnswer,
    showExitConfirmModal,
    showMobileActionMenu,
    showMobileNavSheet,
    showSubmitModal,
    totalQuestions,
  ]);

  const handleJumpToQuestion = (idx: number) => {
    onChangeIndex(idx);
    setShowMobileNavSheet(false);
  };

  const renderNumberGrid = (colsClass: string) => (
    <div className={`grid ${colsClass} gap-2 max-h-72 overflow-y-auto pr-0.5`}>
      {questions.map((q, idx) => {
        const isActive = idx === currentIndex;
        const isAnswered = isQuestionAnswered(q, answers[q.id]);
        const isFlagged = flagged.includes(q.id);
        const isChecked = isBelajarMode && checkedSet.has(q.id);
        const isWrongChecked = isChecked && !isAnswerCorrect(q, answers[q.id]);
        const isCorrectChecked = isChecked && isAnswerCorrect(q, answers[q.id]);

        let btnStyle =
          'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]';
        if (isActive) {
          btnStyle = `border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)] font-bold shadow-xs${
            isWrongChecked
              ? ' ring-2 ring-[var(--danger)] ring-offset-1 ring-offset-[var(--bg-surface)]'
              : ''
          }`;
        } else if (isWrongChecked) {
          btnStyle =
            'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)] font-semibold';
        } else if (isCorrectChecked) {
          btnStyle =
            'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success)] font-semibold';
        } else if (isFlagged) {
          btnStyle =
            'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)] font-semibold';
        } else if (isAnswered) {
          btnStyle =
            'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold';
        }

        return (
          <button
            key={q.id}
            type="button"
            onClick={() => handleJumpToQuestion(idx)}
            aria-label={`Soal nomor ${idx + 1}${
              isWrongChecked
                ? ', jawaban salah'
                : isCorrectChecked
                  ? ', jawaban benar'
                  : isAnswered
                    ? ', sudah dijawab'
                    : ''
            }${isFlagged ? ', ditandai ragu-ragu' : ''}`}
            className={`relative flex h-11 items-center justify-center rounded-xl border font-mono text-sm tabular-nums transition-all duration-150 active:scale-95 ${btnStyle}`}
          >
            {idx + 1}
            {isFlagged && (
              <Flag
                className={`absolute ${
                  isChecked ? 'left-1 top-1' : 'right-1 top-1'
                } h-2.5 w-2.5 ${
                  isActive ? 'text-[var(--accent-contrast)]' : 'text-[var(--warning)]'
                }`}
                aria-hidden="true"
              />
            )}
            {isWrongChecked && (
              <span
                className={`absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full ${
                  isActive ? 'bg-[var(--danger)] text-white' : 'text-[var(--danger)]'
                }`}
                aria-hidden="true"
              >
                <X className="h-2.5 w-2.5" />
              </span>
            )}
            {isCorrectChecked && !isActive && (
              <Check
                className="absolute right-1 top-1 h-2.5 w-2.5 text-[var(--success)]"
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );

  const renderLegend = () => (
    <div className="mt-3.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-[var(--border-hairline)] pt-3 text-xs font-normal text-[var(--text-secondary)]">
      <div className="flex items-center gap-2">
        <span className="h-3.5 w-3.5 rounded border border-[var(--accent)] bg-[var(--accent)] shrink-0" />
        <span>Soal aktif</span>
      </div>
      {isBelajarMode ? (
        <>
          <div className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded border border-[var(--success-border)] bg-[var(--success-soft)] shrink-0" />
            <span className="tabular-nums">Benar ({correctCheckedCount})</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded border border-[var(--danger-border)] bg-[var(--danger-soft)] shrink-0" />
            <span className="tabular-nums font-medium text-[var(--danger)]">
              Salah ({wrongCheckedCount})
            </span>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] shrink-0" />
          <span className="tabular-nums">Terjawab ({answeredCount})</span>
        </div>
      )}
      <div className="flex items-center gap-2">
        <span className="h-3.5 w-3.5 rounded border border-[var(--warning-border)] bg-[var(--warning-soft)] shrink-0" />
        <span className="tabular-nums">Ragu-ragu ({flaggedCount})</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="h-3.5 w-3.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] shrink-0" />
        <span className="tabular-nums">Kosong ({unansweredCount})</span>
      </div>
    </div>
  );

  const shortcutHint =
    currentType === 'benar_salah'
      ? 'Pintasan: 1 / B (Benar), 2 / S (Salah), panah kiri/kanan'
      : currentType === 'pg_kompleks'
        ? 'Pintasan: A–E pilih/hapus beberapa opsi, panah kiri/kanan'
        : 'Pintasan: A–E pilih opsi, panah kiri/kanan berpindah';

  const hasOpenOverlay =
    showSubmitModal || showExitConfirmModal || showMobileNavSheet || isViewportShrunk;

  return (
    <main className="mx-auto max-w-6xl px-3.5 pt-3 pb-24 sm:px-6 sm:pt-4 lg:py-6 lg:pb-8">
      {/* Return-to-Screen Warning Banner in Mode Fokus */}
      {isFocusMode && focusReturnWarning && (
        <div
          role="alert"
          className="mb-3 flex items-start justify-between gap-2.5 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs sm:text-sm"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert
              className="mt-0.5 h-4 w-4 text-[var(--warning)] shrink-0"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold text-[var(--warning)]">
                Keluar Layar Terdeteksi ({focusExitCount}x)
              </p>
              <p className="mt-0.5 text-xs font-normal leading-snug text-[var(--text-primary)]">
                {focusReturnWarning} Progres dan jawaban Anda tetap aman.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissFocusWarning}
            aria-label="Tutup peringatan fokus"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 1. COMPACT EXAM HEADER */}
      <header className="mb-3 space-y-2 border-b border-[var(--border-hairline)] pb-3 sm:mb-4">
        <div className="flex items-start justify-between gap-2.5">
          {/* Left: Single-line compact metadata + proportional title */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold shrink-0 ${
                  isFocusMode
                    ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]'
                    : 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                }`}
              >
                {isFocusMode ? (
                  <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>{isFocusMode ? 'Mode Fokus' : 'Mode Santai'}</span>
              </span>

              <span aria-hidden="true" className="text-[var(--text-muted)]">
                |
              </span>
              <span className="truncate max-w-[130px] sm:max-w-xs font-semibold text-[var(--text-primary)]">
                <RichContent text={config.keyword} inline />
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                |
              </span>
              <span className="tabular-nums shrink-0">{totalQuestions} Soal</span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                |
              </span>
              <span className="shrink-0">
                {config.studyMode === 'belajar' ? 'Cek Langsung' : 'Pembahasan Akhir'}
              </span>
              {isFocusMode && focusExitCount > 0 && (
                <>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">
                    |
                  </span>
                  <span className="font-mono font-semibold text-[var(--warning)] tabular-nums shrink-0">
                    Keluar: {focusExitCount}x
                  </span>
                </>
              )}
            </div>

            <h1 className="mt-1 truncate text-base font-bold tracking-tight text-[var(--text-primary)] sm:text-xl">
              <RichContent text={quiz.title} inline />
            </h1>
          </div>

          {/* Right: Mobile Daftar Soal chip + Desktop Finish/Exit controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Mobile Daftar Soal button (compact 2-line tile matching mockup) */}
            <button
              type="button"
              onClick={() => setShowMobileNavSheet(true)}
              className="lg:hidden min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)]"
            >
              <LayoutGrid
                className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                aria-hidden="true"
              />
              <span className="leading-tight">
                <span className="block text-[11px] font-semibold text-[var(--text-primary)] whitespace-nowrap">
                  Daftar Soal
                </span>
                <span className="block font-mono text-[11px] font-bold text-[var(--accent-text)] tabular-nums">
                  {answeredCount} / {totalQuestions}
                </span>
              </span>
            </button>

            {/* Mobile Overflow Menu for quick Finish / Focus Exit */}
            <div className="relative lg:hidden">
              <button
                type="button"
                onClick={() => setShowMobileActionMenu((prev) => !prev)}
                aria-expanded={showMobileActionMenu}
                aria-label="Menu aksi ujian"
                className="flex h-[42px] w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <MoreVertical className="h-4 w-4" aria-hidden="true" />
              </button>

              {showMobileActionMenu && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setShowMobileActionMenu(false)}
                  />
                  <div className="absolute right-0 top-12 z-40 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileActionMenu(false);
                        setShowSubmitModal(true);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                      <span>Selesaikan Ujian</span>
                    </button>

                    {isFocusMode && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMobileActionMenu(false);
                          setShowExitConfirmModal(true);
                        }}
                        className="mt-0.5 flex min-h-[40px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                      >
                        <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Keluar dari Mode Fokus</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Desktop Music, Exit & Finish Controls */}
            <div className="hidden lg:flex items-center gap-2">
              <BattleMusicControl
                enabled={musicEnabled}
                volume={musicVolume}
                autoplayBlocked={musicAutoplayBlocked}
                trackName={activeTrackName}
                titleLabel="Musik Latihan"
                onToggleEnabled={handleToggleMusic}
                onChangeVolume={handleChangeMusicVolume}
                onUnlockTap={() => {
                  void unlockBattleMusicFromGesture();
                }}
              />

              {isFocusMode && (
                <button
                  type="button"
                  onClick={() => setShowExitConfirmModal(true)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--danger)] transition-all hover:opacity-90 whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Keluar Sesi</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowSubmitModal(true)}
                className="min-h-[38px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-all hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)] whitespace-nowrap"
              >
                Selesaikan &amp; Pembahasan
              </button>
            </div>
          </div>
        </div>

        {/* 2. SLIM PROGRESS BAR + MOBILE COMPACT UTILITY STRIP (Timer, Pause, Quick Selesaikan) */}
        <div className="flex items-center gap-2.5">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface-subtle)]">
            <div
              className="h-full bg-[var(--accent)] transition-all duration-200"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <span className="font-mono text-xs font-semibold text-[var(--text-secondary)] tabular-nums shrink-0">
            {answeredCount} / {totalQuestions} ({progressPercent}%)
          </span>
        </div>

        {/* Compact Mobile Timer + Pause + Musik + Selesaikan strip */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 lg:hidden">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 ${
                isLowTime
                  ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                  : 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)]'
              }`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold tabular-nums">
                {hasTimer ? formatSeconds(remainingSeconds) : formatSeconds(elapsedSeconds)}
              </span>
            </div>

            <button
              type="button"
              disabled={isFocusMode}
              onClick={() => {
                if (!isFocusMode) onTogglePause();
              }}
              aria-label={
                isFocusMode
                  ? 'Jeda terkunci pada Mode Fokus'
                  : isPaused
                    ? 'Lanjutkan waktu'
                    : 'Jeda waktu'
              }
              className={`min-h-[30px] inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isFocusMode
                  ? 'cursor-not-allowed border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] opacity-75'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              {isFocusMode ? (
                <>
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Terkunci</span>
                </>
              ) : isPaused ? (
                <>
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>Lanjut</span>
                </>
              ) : (
                <>
                  <Pause className="h-3 w-3" aria-hidden="true" />
                  <span>Jeda</span>
                </>
              )}
            </button>

            <BattleMusicControl
              compact
              popoverAlign="left"
              enabled={musicEnabled}
              volume={musicVolume}
              autoplayBlocked={musicAutoplayBlocked}
              trackName={activeTrackName}
              titleLabel="Musik Latihan"
              onToggleEnabled={handleToggleMusic}
              onChangeVolume={handleChangeMusicVolume}
              onUnlockTap={() => {
                void unlockBattleMusicFromGesture();
              }}
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isBelajarMode && wrongCheckedCount > 0 && (
              <span className="text-[11px] font-semibold text-[var(--danger)] tabular-nums">
                {wrongCheckedCount} salah
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowSubmitModal(true)}
              className="min-h-[30px] inline-flex items-center gap-1 rounded-lg border border-[var(--accent-border)]/70 bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)] whitespace-nowrap"
            >
              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Selesaikan</span>
            </button>
          </div>
        </div>
      </header>

      {/* Low Time Mobile Banner */}
      {isLowTime && !isPaused && (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--danger)] lg:hidden">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Waktu tersisa kurang dari 1 menit, segera periksa jawaban Anda.</span>
        </div>
      )}

      {/* Two-Zone Educational Layout */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* 3. QUESTION CARD (10-15% tighter vertical padding, comfortable readable question & options) */}
        <section
          aria-label="Area pengerjaan soal"
          className="lg:col-span-8 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:p-5"
        >
          {isPaused && !isFocusMode ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Pause className="h-8 w-8 text-[var(--text-muted)]" aria-hidden="true" />
              <h2 className="mt-3 text-lg font-bold text-[var(--text-primary)]">
                Latihan Dijeda Sementara
              </h2>
              <p className="mt-1 max-w-md text-sm font-normal text-[var(--text-secondary)]">
                Timer berhenti sementara. Tekan lanjutkan untuk kembali mengerjakan soal nomor{' '}
                <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                  {currentIndex + 1}
                </span>
                .
              </p>
              <button
                type="button"
                onClick={onTogglePause}
                className="mt-5 min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 whitespace-nowrap"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Lanjutkan Latihan</span>
              </button>
            </div>
          ) : (
            <>
              {/* Compact Question Metadata Row */}
              <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                      {getQuestionTypeLabel(currentType)}
                    </span>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">
                      |
                    </span>
                    <span className="rounded-md bg-[var(--bg-surface-subtle)] px-2 py-0.5 font-mono text-xs font-bold text-[var(--text-primary)] tabular-nums">
                      Soal {currentIndex + 1} / {totalQuestions}
                    </span>
                  </div>
                  <p className="mt-1.5 truncate text-xs font-medium text-[var(--text-secondary)]">
                    <RichContent text={currentQuestion.conceptTag} inline />
                    <span aria-hidden="true" className="mx-1.5 text-[var(--text-muted)]">
                      ·
                    </span>
                    <span>Tingkat {currentQuestion.difficultyLabel}</span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onToggleFlag(currentQuestion.id)}
                  aria-pressed={isCurrentFlagged}
                  aria-label={isCurrentFlagged ? 'Hapus tanda ragu-ragu' : 'Tandai ragu-ragu'}
                  className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-all duration-150 active:scale-95 whitespace-nowrap shrink-0 ${
                    isCurrentFlagged
                      ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden min-[380px]:inline">
                    {isCurrentFlagged ? 'Ragu-ragu' : 'Tandai'}
                  </span>
                </button>
              </div>

              {/* Optional Reading Passage / Stimulus */}
              {currentQuestion.passage && (() => {
                const passageText =
                  stripInlineSvgMarkup(currentQuestion.passage).cleanText || currentQuestion.passage;
                const passageArabic = containsArabic(passageText);
                return (
                  <div className="mt-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5 sm:p-4">
                    <p className="text-[11px] font-semibold tracking-wide text-[var(--text-secondary)]">
                      Teks Bacaan / Stimulus
                    </p>
                    <div
                      className={`mt-1.5 space-y-2.5 text-[14.5px] font-normal text-[var(--text-primary)] whitespace-pre-line sm:text-[15px] ${
                        passageArabic ? 'leading-[1.9]' : 'leading-[1.65]'
                      }`}
                    >
                      <RichContent
                        text={passageText}
                        existingDiagramSvg={currentQuestion.diagramSvg}
                      />
                    </div>
                  </div>
                );
              })()}

              {/* Optional Vector SVG Diagram */}
              {currentQuestion.diagramSvg && (
                <QuestionDiagram
                  svg={currentQuestion.diagramSvg}
                  caption={currentQuestion.diagramCaption}
                />
              )}

              {/* Question Stem (Comfortable Readability) */}
              {(() => {
                const rawStem =
                  stripInlineSvgMarkup(currentQuestion.question).cleanText ||
                  currentQuestion.question;
                const cleanStem =
                  currentType === 'benar_salah'
                    ? stripRedundantBenarSalahPrompt(rawStem)
                    : rawStem;
                const stemArabic = containsArabic(cleanStem);
                return (
                  <h2
                    dir={detectDominantDirection(cleanStem)}
                    className={`mt-3 text-start text-[15.5px] font-semibold text-[var(--text-primary)] sm:mt-4 sm:text-[17px] ${
                      stemArabic ? 'leading-[1.9]' : 'leading-[1.6]'
                    }`}
                  >
                    <RichContent
                      text={cleanStem}
                      inline
                      existingDiagramSvg={currentQuestion.diagramSvg}
                    />
                  </h2>
                );
              })()}

              {/* Complex MCQ Hint & Active Selection Counter */}
              {currentType === 'pg_kompleks' && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-xs">
                  <span className="font-medium text-[var(--accent-text)]">
                    Pilih beberapa jawaban yang tepat.
                  </span>
                  <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                    Terpilih: {selectedIndices.length} opsi
                  </span>
                </div>
              )}

              {/* True / False Question Controls */}
              {currentType === 'benar_salah' && (
                <div
                  className="mt-3.5 grid grid-cols-2 gap-2.5 sm:mt-4"
                  role="radiogroup"
                  aria-label="Pilihan Benar atau Salah"
                >
                  {(['Benar', 'Salah'] as const).map((label, idx) => {
                    const isSelected = selectedIndices.includes(idx);
                    const isCorrectOption = correctIndices.includes(idx);

                    let containerClasses =
                      'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/60 text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-subtle)]';
                    let indicatorClasses =
                      'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]';

                    if (isCurrentChecked) {
                      if (isCorrectOption) {
                        containerClasses =
                          'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--text-primary)]';
                        indicatorClasses =
                          'border-[var(--success)] bg-[var(--success)] text-white';
                      } else if (isSelected && !isCorrectOption) {
                        containerClasses =
                          'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--text-primary)]';
                        indicatorClasses = 'border-[var(--danger)] bg-[var(--danger)] text-white';
                      } else {
                        containerClasses =
                          'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]';
                      }
                    } else if (isSelected) {
                      containerClasses =
                        'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)] shadow-xs';
                      indicatorClasses =
                        'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]';
                    }

                    return (
                      <button
                        key={label}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={isCurrentChecked}
                        onClick={() => onSelectAnswer(currentQuestion.id, idx)}
                        className={`min-h-[54px] flex items-center justify-center gap-2 rounded-xl border px-3.5 py-3 text-center font-medium transition-all duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${containerClasses}`}
                      >
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${indicatorClasses}`}
                        >
                          {idx === 0 ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </span>
                        <span className="text-[15px] font-semibold sm:text-base">{label}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Single & Complex MCQ Options (A–E) with ~12% leaner padding, >=46px touch target */}
              {currentType !== 'benar_salah' && (
                <div
                  className="mt-3.5 space-y-2 sm:mt-4"
                  role={currentType === 'pg_kompleks' ? 'group' : 'radiogroup'}
                  aria-label="Pilihan jawaban"
                >
                  {currentQuestion.options.map((optionText, idx) => {
                    const isSelected = selectedIndices.includes(idx);
                    const isCorrectOption = correctIndices.includes(idx);
                    const isComplex = currentType === 'pg_kompleks';

                    let containerClasses =
                      'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/40 text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-subtle)]';
                    let badgeClasses =
                      'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]';

                    if (isCurrentChecked) {
                      if (isCorrectOption) {
                        containerClasses =
                          'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--text-primary)]';
                        badgeClasses = 'border-[var(--success)] bg-[var(--success)] text-white';
                      } else if (isSelected && !isCorrectOption) {
                        containerClasses =
                          'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--text-primary)]';
                        badgeClasses = 'border-[var(--danger)] bg-[var(--danger)] text-white';
                      } else {
                        containerClasses =
                          'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]';
                      }
                    } else if (isSelected) {
                      containerClasses =
                        'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]';
                      badgeClasses =
                        'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]';
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        role={isComplex ? 'checkbox' : 'radio'}
                        aria-checked={isSelected}
                        disabled={isCurrentChecked}
                        onClick={() => onSelectAnswer(currentQuestion.id, idx)}
                        className={`min-h-[46px] flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all duration-150 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${containerClasses}`}
                      >
                        <span
                          className={`mt-0.5 flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-semibold transition-colors ${badgeClasses}`}
                        >
                          {isComplex && isSelected && !isCurrentChecked ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            OPTION_LETTERS[idx]
                          )}
                        </span>
                        <span
                          dir={detectDominantDirection(optionText)}
                          className={`flex-1 text-start text-sm font-medium sm:text-[15px] ${
                            containsArabic(optionText) ? 'leading-[1.85]' : 'leading-[1.55]'
                          }`}
                        >
                          <RichContent text={optionText} inline disableZoom />
                        </span>
                        {isCurrentChecked && isCorrectOption && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--success)] shrink-0">
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            <span className="hidden sm:inline">Kunci</span>
                          </span>
                        )}
                        {isCurrentChecked && isSelected && !isCorrectOption && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--danger)] shrink-0">
                            <XCircle className="h-4 w-4" aria-hidden="true" />
                            <span className="hidden sm:inline">Pilihan Anda</span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Study Mode Instant Check */}
              {isBelajarMode && !isCurrentChecked && currentType === 'pg_kompleks' && (
                <div className="mt-3.5 flex flex-col gap-2 border-t border-[var(--border-hairline)] pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-xs font-normal text-[var(--text-secondary)]">
                    Pilih opsi yang tepat lalu periksa kunci &amp; pembahasannya.
                  </span>
                  <button
                    type="button"
                    disabled={!isCurrentAnswered}
                    onClick={() => onCheckQuestion(currentQuestion.id)}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    <span>Periksa Pilihan</span>
                  </button>
                </div>
              )}

              {isBelajarMode && !isCurrentChecked && currentType !== 'pg_kompleks' && (
                <p className="mt-3 border-t border-[var(--border-hairline)] pt-2.5 text-xs font-normal text-[var(--text-secondary)]">
                  Klik pilihan untuk langsung melihat benar/salah dan pembahasannya.
                </p>
              )}

              {/* Study Mode Revealed Explanation */}
              {config.studyMode === 'belajar' && isCurrentChecked && (
                <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      {isCurrentCorrect ? (
                        <>
                          <CheckCircle2
                            className="h-4 w-4 text-[var(--success)]"
                            aria-hidden="true"
                          />
                          <span className="text-[var(--success)]">Jawaban Anda Tepat</span>
                        </>
                      ) : (
                        <>
                          <XCircle className="h-4 w-4 text-[var(--danger)]" aria-hidden="true" />
                          <span className="text-[var(--danger)]">
                            Kurang Tepat · Kunci: {formatCorrectKeySummary(currentQuestion)}
                          </span>
                        </>
                      )}
                    </div>
                    <span className="text-xs font-normal text-[var(--text-secondary)]">
                      Konsep: <RichContent text={currentQuestion.conceptTag} inline />
                    </span>
                  </div>
                  {(() => {
                    const expText =
                      stripInlineSvgMarkup(currentQuestion.explanation).cleanText ||
                      currentQuestion.explanation;
                    return (
                      <div
                        className={`mt-2.5 text-sm font-normal text-[var(--text-primary)] whitespace-pre-line ${
                          containsArabic(expText) ? 'leading-[1.9]' : 'leading-[1.6]'
                        }`}
                      >
                        <RichContent text={expText} />
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Desktop Inline Bottom Navigation Footer */}
              <div className="mt-5 hidden items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3.5 lg:flex">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => onChangeIndex(Math.max(0, currentIndex - 1))}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-all duration-150 hover:bg-[var(--bg-surface-subtle)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Sebelumnya</span>
                </button>

                <span className="text-xs font-normal text-[var(--text-muted)]">{shortcutHint}</span>

                {currentIndex < totalQuestions - 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeIndex(Math.min(totalQuestions - 1, currentIndex + 1))
                    }
                    className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 whitespace-nowrap shrink-0"
                  >
                    <span>Selanjutnya</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowSubmitModal(true)}
                    className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 whitespace-nowrap shrink-0"
                  >
                    <span>Kumpulkan Jawaban</span>
                  </button>
                )}
              </div>
            </>
          )}
        </section>

        {/* Desktop Right Control & Navigation Deck */}
        <aside className="hidden lg:block lg:col-span-4 space-y-4">
          {/* Timer Card */}
          <div
            className={`rounded-2xl border p-4 ${
              isLowTime
                ? 'border-[var(--danger-border)] bg-[var(--danger-soft)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                <Clock className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                <span>{hasTimer ? 'Sisa Waktu' : 'Waktu Berjalan'}</span>
              </span>
              <button
                type="button"
                disabled={isFocusMode}
                onClick={() => {
                  if (!isFocusMode) onTogglePause();
                }}
                className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isFocusMode
                    ? 'cursor-not-allowed border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] opacity-75'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {isFocusMode ? (
                  <>
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    <span>Jeda Terkunci</span>
                  </>
                ) : isPaused ? (
                  <>
                    <Play className="h-3 w-3" aria-hidden="true" />
                    <span>Lanjut</span>
                  </>
                ) : (
                  <>
                    <Pause className="h-3 w-3" aria-hidden="true" />
                    <span>Jeda</span>
                  </>
                )}
              </button>
            </div>

            <div className="mt-2.5 flex items-baseline justify-between gap-2">
              <span
                className={`font-mono text-2xl font-semibold tracking-tight tabular-nums ${
                  isLowTime ? 'text-[var(--danger)]' : 'text-[var(--text-primary)]'
                }`}
              >
                {hasTimer ? formatSeconds(remainingSeconds) : formatSeconds(elapsedSeconds)}
              </span>
              {!hasTimer && (
                <span className="text-xs font-normal text-[var(--text-muted)]">Tanpa batas</span>
              )}
            </div>

            {isFocusMode && (
              <p className="mt-2 text-[11px] font-normal text-[var(--text-secondary)]">
                Mode Fokus aktif · Keluar layar tercatat ({focusExitCount}x).
              </p>
            )}

            {isLowTime && (
              <div className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--danger)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Waktu hampir habis, segera periksa jawaban Anda</span>
              </div>
            )}
          </div>

          {/* Question Grid Navigation */}
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Daftar Soal</h2>
              <span className="font-mono text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                {answeredCount}/{totalQuestions} terjawab
              </span>
            </div>

            {renderNumberGrid('grid-cols-5')}
            {renderLegend()}
          </div>
        </aside>
      </div>

      {/* 4. STICKY MOBILE / TABLET BOTTOM NAVIGATION BAR */}
      {!isPaused && (
        <div
          className={`fixed bottom-0 left-0 right-0 z-20 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-3.5 pt-2 backdrop-blur-md transition-transform duration-150 lg:hidden pb-safe ${
            hasOpenOverlay ? 'translate-y-full pointer-events-none' : 'translate-y-0'
          }`}
        >
          <div className="mx-auto grid max-w-2xl grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={currentIndex === 0}
              onClick={() => onChangeIndex(Math.max(0, currentIndex - 1))}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)] transition-all duration-150 hover:bg-[var(--bg-surface)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Sebelumnya</span>
            </button>

            {currentIndex < totalQuestions - 1 ? (
              <button
                type="button"
                onClick={() => onChangeIndex(Math.min(totalQuestions - 1, currentIndex + 1))}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 whitespace-nowrap"
              >
                <span>Selanjutnya</span>
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowSubmitModal(true)}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 whitespace-nowrap"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Kumpulkan</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile Slide-up Bottom Sheet for Daftar Soal */}
      {showMobileNavSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-nav-title"
          className="fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
          onClick={() => setShowMobileNavSheet(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pt-3 pb-safe shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]" />

            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 id="mobile-nav-title" className="text-base font-bold text-[var(--text-primary)]">
                  Daftar Soal
                </h2>
                <p className="text-xs font-normal text-[var(--text-secondary)] tabular-nums">
                  Sedang buka #{currentIndex + 1} · {answeredCount}/{totalQuestions} terjawab
                  {isBelajarMode && wrongCheckedCount > 0 ? (
                    <span className="text-[var(--danger)] font-medium">
                      {' '}
                      · {wrongCheckedCount} salah
                    </span>
                  ) : null}
                  {flaggedCount > 0 ? ` · ${flaggedCount} ragu-ragu` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileNavSheet(false)}
                aria-label="Tutup daftar soal"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {renderNumberGrid('grid-cols-5 sm:grid-cols-6')}
            {renderLegend()}

            <div className="mt-4 pt-2 pb-1">
              <button
                type="button"
                onClick={() => {
                  setShowMobileNavSheet(false);
                  setShowSubmitModal(true);
                }}
                className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                Selesaikan &amp; Lihat Pembahasan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Finish Confirmation Modal */}
      {showSubmitModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-xl">
            <h2 id="submit-dialog-title" className="text-lg font-bold text-[var(--text-primary)]">
              Selesaikan Latihan Sekarang?
            </h2>
            <p className="mt-2 text-sm font-normal leading-relaxed text-[var(--text-secondary)]">
              Anda telah menjawab{' '}
              <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                {answeredCount} dari {totalQuestions}
              </span>{' '}
              soal.
              {unansweredCount > 0 && (
                <>
                  {' '}
                  Masih ada{' '}
                  <span className="font-mono font-semibold text-[var(--warning)] tabular-nums">
                    {unansweredCount} soal
                  </span>{' '}
                  yang belum dijawab.
                </>
              )}
              {flaggedCount > 0 && (
                <> ({flaggedCount} soal masih ditandai ragu-ragu.)</>
              )}
            </p>
            <p className="mt-2 text-xs font-normal text-[var(--text-muted)]">
              Setelah dikumpulkan, seluruh kunci jawaban dan pembahasan lengkap akan langsung
              ditampilkan.
            </p>
            <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
              >
                Periksa Kembali
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSubmitModal(false);
                  onFinish(false);
                }}
                className="min-h-[44px] rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                Kumpulkan &amp; Lihat Hasil
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mode Fokus Exit Confirmation Modal */}
      {showExitConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-fokus-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--warning-border)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-xl">
            <h2 id="exit-fokus-title" className="text-lg font-bold text-[var(--text-primary)]">
              Keluar dari Mode Fokus?
            </h2>
            <p className="mt-2 text-sm font-normal leading-relaxed text-[var(--text-secondary)]">
              Anda sedang berada di sesi <strong className="text-[var(--text-primary)]">Mode Fokus</strong>.
              Jawaban yang sudah terisi tetap tersimpan di draft perangkat sehingga dapat
              dilanjutkan kembali, atau Anda bisa langsung mengumpulkan jawaban sekarang.
            </p>
            <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
              <button
                type="button"
                onClick={() => setShowExitConfirmModal(false)}
                className="min-h-[44px] rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                Lanjutkan Ujian
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowExitConfirmModal(false);
                  onExitSession();
                }}
                className="min-h-[44px] rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-2 text-sm font-semibold text-[var(--danger)] transition-colors hover:opacity-90 whitespace-nowrap"
              >
                Keluar ke Ruang Ujian
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
