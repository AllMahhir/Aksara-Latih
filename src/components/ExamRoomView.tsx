import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookmarkPlus,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Coffee,
  Eye,
  FileText,
  FolderOpen,
  History,
  Image as ImageIcon,
  Layers,
  Lock,
  Play,
  Plus,
  Share2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Swords,
  Trash2,
  X,
} from 'lucide-react';
import { CountdownOverlay } from './CountdownOverlay';
import { StudyGuideModal } from './StudyGuideModal';
import { RichContent } from './RichContent';
import { primeBattleMusic } from '../utils/battleMusic';
import { primeCountdownAudio, stopCountdownAudio } from '../utils/countdownAudio';
import type {
  ExamFocusMode,
  GeneratedQuiz,
  PracticeDraft,
  QuizConfig,
  SharedSenderMeta,
  StagedExamPackage,
  StudyMode,
} from '../types/quiz';
import { getQuestionType } from '../utils/questionHelpers';
import {
  formatDateId,
  formatDifficultyLabel,
  formatDurationLabel,
  formatLanguageLabel,
  formatSeconds,
} from '../utils/storage';

export type { StagedExamPackage };

interface ExamRoomViewProps {
  stagedExam: StagedExamPackage | null;
  stagedExams?: StagedExamPackage[];
  activeQuiz: GeneratedQuiz | null;
  activeConfig: QuizConfig | null;
  pendingDraft: PracticeDraft | null;
  soundEnabled: boolean;
  onStartExamWithMode: (
    quiz: GeneratedQuiz,
    config: QuizConfig,
    focusMode: ExamFocusMode,
    studyMode: StudyMode,
    sharedFrom?: SharedSenderMeta
  ) => void;
  onSelectStagedExam?: (id: string) => void;
  onRemoveStagedExam?: (id: string) => void;
  onResumeActiveSession: () => void;
  onResumePendingDraft: () => void;
  onGoToSetup: () => void;
  onGoToHistory: () => void;
  onGoToShare: () => void;
  onShareStagedQuiz?: () => void;
  onBattleStagedQuiz?: () => void;
}

function getPackageStatusLabel(pkg: StagedExamPackage): string {
  if (pkg.sharedFrom) {
    return `Kiriman ${pkg.sharedFrom.senderLabel || 'Teman'}`;
  }
  if (pkg.source === 'retake') {
    return 'Ulang Latihan';
  }
  return 'Siap Dikerjakan';
}

export function ExamRoomView({
  stagedExam,
  stagedExams = [],
  activeQuiz,
  activeConfig,
  pendingDraft,
  soundEnabled,
  onStartExamWithMode,
  onSelectStagedExam,
  onRemoveStagedExam,
  onResumeActiveSession,
  onResumePendingDraft,
  onGoToSetup,
  onGoToHistory,
  onGoToShare,
  onShareStagedQuiz,
  onBattleStagedQuiz,
}: ExamRoomViewProps) {
  const initialFocusMode: ExamFocusMode = stagedExam?.config.focusMode || 'santai';
  const initialStudyMode: StudyMode = stagedExam?.config.studyMode || 'ujian';

  const [selectedFocusMode, setSelectedFocusMode] = useState<ExamFocusMode>(initialFocusMode);
  const [selectedStudyMode, setSelectedStudyMode] = useState<StudyMode>(initialStudyMode);
  const [showStudyGuide, setShowStudyGuide] = useState(false);
  const [isStudyGuidePreviewOpen, setIsStudyGuidePreviewOpen] = useState(false);
  const [showPackagePicker, setShowPackagePicker] = useState(false);
  const [showModeDetail, setShowModeDetail] = useState(false);
  const [startCountdown, setStartCountdown] = useState(0);
  const [startCountdownPhaseId, setStartCountdownPhaseId] = useState('');

  useEffect(() => {
    if (!stagedExam) return;
    setSelectedFocusMode(stagedExam.config.focusMode || 'santai');
    setSelectedStudyMode(stagedExam.config.studyMode || 'ujian');
    setShowStudyGuide(false);
    setIsStudyGuidePreviewOpen(false);
    setStartCountdown(0);
    stopCountdownAudio();
  }, [stagedExam?.id]);

  // Close open bottom sheets on Escape & prevent background scroll
  useEffect(() => {
    if (!showPackagePicker && !showModeDetail) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowPackagePicker(false);
        setShowModeDetail(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showPackagePicker, showModeDetail]);

  const packageCounts = (() => {
    if (!stagedExam) return { pgSingle: 0, pgComplex: 0, trueFalse: 0, diagramCount: 0 };
    let pgSingle = 0;
    let pgComplex = 0;
    let trueFalse = 0;
    let diagramCount = 0;
    for (const q of stagedExam.quiz.questions) {
      const t = getQuestionType(q);
      if (t === 'pg_kompleks') pgComplex += 1;
      else if (t === 'benar_salah') trueFalse += 1;
      else pgSingle += 1;
      if (q.diagramSvg && q.diagramSvg.trim().length > 0) {
        diagramCount += 1;
      }
    }
    return { pgSingle, pgComplex, trueFalse, diagramCount };
  })();

  const hasOpenModal = showPackagePicker || showModeDetail || showStudyGuide || startCountdown > 0;
  const activeModeLabel = selectedFocusMode === 'fokus' ? 'Mode Fokus' : 'Mode Santai';
  const activeReviewLabel = selectedStudyMode === 'ujian' ? 'Pembahasan Akhir' : 'Cek Langsung';

  useEffect(() => {
    if (startCountdown <= 0) return;
    const timer = window.setTimeout(() => {
      if (startCountdown <= 1) {
        setStartCountdown(0);
        if (stagedExam) {
          onStartExamWithMode(
            stagedExam.quiz,
            stagedExam.config,
            selectedFocusMode,
            selectedStudyMode,
            stagedExam.sharedFrom
          );
        }
      } else {
        setStartCountdown((prev) => prev - 1);
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    startCountdown,
    stagedExam,
    selectedFocusMode,
    selectedStudyMode,
    onStartExamWithMode,
  ]);

  const handleStart = () => {
    if (!stagedExam || startCountdown > 0) return;
    primeCountdownAudio();
    primeBattleMusic();
    setStartCountdownPhaseId(`exam_start_${stagedExam.id}_${Date.now()}`);
    setStartCountdown(3);
  };

  return (
    <main className="mx-auto max-w-4xl px-3.5 pt-3.5 pb-24 sm:px-6 sm:pt-5 lg:py-8 lg:pb-10">
      {/* Compact Page Title */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] shrink-0 sm:h-10 sm:w-10">
            <ShieldCheck className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
              Ruang Ujian
            </h1>
            <p className="text-xs text-[var(--text-secondary)] sm:text-sm">
              Pilih paket dan mode pengerjaan
            </p>
          </div>
        </div>
      </div>

      {/* Active Session Banner (only visible when an unlocked Mode Santai session is in progress) */}
      {activeQuiz && activeConfig && (
        <section
          aria-label="Sesi ujian sedang berjalan"
          className="mt-3.5 rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-3 sm:px-4"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[var(--accent-text)]">
                Sesi Aktif ({activeConfig.focusMode === 'fokus' ? 'Mode Fokus' : 'Mode Santai'})
              </p>
              <h2 className="mt-0.5 truncate text-sm font-bold text-[var(--text-primary)] sm:text-base">
                <RichContent text={activeQuiz.title} inline />
              </h2>
              <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                {activeQuiz.questions.length} Soal · {formatDurationLabel(activeConfig.durationMinutes)}
              </p>
            </div>
            <button
              type="button"
              onClick={onResumeActiveSession}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 sm:text-sm"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Kembali ke Ujian</span>
            </button>
          </div>
        </section>
      )}

      {/* Unfinished Draft Card if no staged quiz */}
      {!stagedExam && !activeQuiz && pendingDraft && (
        <section
          aria-label="Draft latihan tersimpan"
          className="mt-3.5 rounded-2xl border border-[var(--accent-border)] bg-[var(--bg-surface)] px-4 py-3.5"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[var(--accent-text)]">
                Sesi Tersimpan Otomatis · {formatDateId(pendingDraft.savedAt)}
              </p>
              <h2 className="mt-0.5 truncate text-sm font-bold text-[var(--text-primary)] sm:text-base">
                <RichContent text={pendingDraft.quiz.title} inline />
              </h2>
              <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                {pendingDraft.quiz.questions.length} Soal ·{' '}
                {pendingDraft.config.durationMinutes > 0
                  ? `Sisa waktu ${formatSeconds(pendingDraft.remainingSeconds)}`
                  : `Waktu berjalan ${formatSeconds(pendingDraft.elapsedSeconds)}`}
                {pendingDraft.config.focusMode === 'fokus' ? ' · Mode Fokus' : ' · Mode Santai'}
              </p>
            </div>
            <button
              type="button"
              onClick={onResumePendingDraft}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 sm:text-sm"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lanjutkan Sesi</span>
            </button>
          </div>
        </section>
      )}

      {stagedExam ? (
        <div className="mt-3.5 space-y-3 sm:mt-4 sm:space-y-3.5">
          {/* 1. UNIFIED SAVED PACKAGE CARD (No duplicate overview card!) */}
          <section
            aria-label="Paket soal tersimpan di Ruang Ujian"
            className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:p-4"
          >
            {/* Card Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FolderOpen
                  className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                  aria-hidden="true"
                />
                <h2 className="truncate text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                  Paket Soal Tersimpan ({stagedExams.length})
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setShowPackagePicker(true)}
                className="min-h-[32px] inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft)] whitespace-nowrap shrink-0"
              >
                <span>{stagedExams.length > 1 ? 'Pilih Paket' : 'Kelola Paket'}</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Active Selected Package Subcard */}
            <div className="mt-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/65 p-3">
              <div className="flex items-start gap-3">
                {/* Compact Package Badge */}
                <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-border)]/50 bg-[var(--accent-soft)] text-[var(--accent-text)]">
                  <FileText className="h-5 w-5" aria-hidden="true" />
                  <span
                    aria-hidden="true"
                    className="absolute -right-1 -bottom-1 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--success)] text-white shadow-xs"
                  >
                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                  </span>
                </div>

                {/* Title, Status & Compact Metadata */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <h3 className="text-sm font-bold leading-snug text-[var(--text-primary)] sm:text-base">
                      <RichContent text={stagedExam.quiz.title} inline />
                    </h3>
                    <span className="rounded-md border border-[var(--success-border)]/40 bg-[var(--success-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--success)] whitespace-nowrap">
                      {getPackageStatusLabel(stagedExam)}
                    </span>
                  </div>

                  {/* Primary Metadata Chips */}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-[var(--text-primary)] tabular-nums">
                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5">
                      <Layers className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                      {stagedExam.quiz.questions.length} soal
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5">
                      <Clock className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                      {formatDurationLabel(stagedExam.config.durationMinutes)}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5">
                      {formatDifficultyLabel(stagedExam.config.difficulty)}
                    </span>

                    {/* Optional Extra Chips (Question Types & Visual Diagrams) */}
                    {packageCounts.diagramCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent-border)]/60 bg-[var(--accent-soft)] px-2 py-0.5 font-semibold text-[var(--accent-text)]">
                        <ImageIcon className="h-3 w-3" aria-hidden="true" />
                        {packageCounts.diagramCount} bergambar
                      </span>
                    )}
                    {packageCounts.pgComplex > 0 && (
                      <span className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5">
                        {packageCounts.pgComplex} PG Kompleks
                      </span>
                    )}
                    {packageCounts.trueFalse > 0 && (
                      <span className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5">
                        {packageCounts.trueFalse} Benar/Salah
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Compact Action Toolbar: Bagikan, Tanding 1 vs 1, Simpan & Buat Soal Baru, Hapus */}
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                {onShareStagedQuiz && (
                  <button
                    type="button"
                    onClick={onShareStagedQuiz}
                    className="min-h-[36px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] whitespace-nowrap"
                  >
                    <Share2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Bagikan</span>
                  </button>
                )}

                {onBattleStagedQuiz && (
                  <button
                    type="button"
                    onClick={onBattleStagedQuiz}
                    className="min-h-[36px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--accent-border)]/70 bg-[var(--accent-soft)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)] whitespace-nowrap"
                  >
                    <Swords className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Tanding 1 vs 1</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onGoToSetup}
                  title="Simpan & Buat Soal Baru"
                  className="min-h-[36px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] whitespace-nowrap"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Simpan &amp; Buat Baru</span>
                </button>

                {onRemoveStagedExam && (
                  <button
                    type="button"
                    onClick={() => onRemoveStagedExam(stagedExam.id)}
                    aria-label={`Hapus paket ${stagedExam.quiz.title}`}
                    title="Hapus paket dari Ruang Ujian"
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--danger-border)] hover:text-[var(--danger)] shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline">Hapus</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* 2. BEKAL SEBELUM UJIAN (Compact Expandable Row + Lihat Ringkasan Materi Button) */}
          {stagedExam.quiz.studyGuide && (
            <section
              aria-label="Bekal Sebelum Ujian"
              className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-3 sm:px-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--accent-border)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)] shrink-0">
                    <BookOpen className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                      Bekal Sebelum Ujian
                    </h2>
                    <p className="truncate text-[11px] text-[var(--text-secondary)]">
                      {stagedExam.quiz.studyGuide.formulas.length > 0
                        ? `Ringkasan materi & ${stagedExam.quiz.studyGuide.formulas.length} rumus tersedia`
                        : 'Ringkasan materi dan rumus tersedia'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowStudyGuide(true)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)] whitespace-nowrap"
                  >
                    <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Lihat Ringkasan Materi</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsStudyGuidePreviewOpen((prev) => !prev)}
                    aria-expanded={isStudyGuidePreviewOpen}
                    aria-label="Buka pratinjau ringkasan materi"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    {isStudyGuidePreviewOpen ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {isStudyGuidePreviewOpen && (
                <div className="mt-2.5 border-t border-[var(--border-hairline)] pt-2.5 text-[13px] leading-[1.8] text-[var(--text-secondary)]">
                  <RichContent text={stagedExam.quiz.topicSummary} />
                  <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                    Ringkasan otomatis disembunyikan selama ujian berlangsung agar simulasi tetap
                    objektif.
                  </p>
                </div>
              )}
            </section>
          )}

          {/* 3. MODE PENGERJAAN (Compact Mode Santai vs Mode Fokus Cards) */}
          <section aria-label="Pilih mode pengerjaan ruang ujian">
            <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-2">
                <SlidersHorizontal
                  className="h-4 w-4 text-[var(--accent-text)]"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Mode Pengerjaan
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowModeDetail(true)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] hover:underline whitespace-nowrap"
              >
                <span>Lihat Detail</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 sm:gap-3">
              {/* Mode Santai */}
              <button
                type="button"
                onClick={() => setSelectedFocusMode('santai')}
                aria-pressed={selectedFocusMode === 'santai'}
                className={`flex flex-col justify-between rounded-2xl border p-3.5 text-left transition-all duration-150 active:scale-[0.99] ${
                  selectedFocusMode === 'santai'
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] shadow-xs'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-xl border shrink-0 ${
                      selectedFocusMode === 'santai'
                        ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--accent-text)]'
                    }`}
                  >
                    <Coffee className="h-4 w-4" aria-hidden="true" />
                  </span>
                  {selectedFocusMode === 'santai' && (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shrink-0">
                      <Check className="h-3 w-3" aria-hidden="true" />
                    </span>
                  )}
                </div>

                <div className="mt-2.5">
                  <p className="text-sm font-bold text-[var(--text-primary)]">Mode Santai</p>
                  <p className="mt-1 text-xs leading-snug text-[var(--text-secondary)]">
                    Navigasi, pengaturan, dan jeda tetap tersedia.
                  </p>
                </div>
              </button>

              {/* Mode Fokus */}
              <div
                className={`flex flex-col justify-between rounded-2xl border p-3.5 text-left transition-all duration-150 ${
                  selectedFocusMode === 'fokus'
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] shadow-xs'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedFocusMode('fokus')}
                  aria-pressed={selectedFocusMode === 'fokus'}
                  className="w-full text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-xl border shrink-0 ${
                        selectedFocusMode === 'fokus'
                          ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--warning)]'
                      }`}
                    >
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    </span>
                    {selectedFocusMode === 'fokus' && (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shrink-0">
                        <Check className="h-3 w-3" aria-hidden="true" />
                      </span>
                    )}
                  </div>

                  <div className="mt-2.5">
                    <p className="text-sm font-bold text-[var(--text-primary)]">Mode Fokus</p>
                    <p className="mt-1 text-xs leading-snug text-[var(--text-secondary)]">
                      Kontrol ujian dikunci untuk mengurangi distraksi.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setShowModeDetail(true)}
                  className="mt-2 inline-flex items-center gap-1 self-start text-[11px] font-semibold text-[var(--accent-text)] hover:underline"
                >
                  <span>Lihat Detail</span>
                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>

          {/* 4. TAMPILAN PEMBAHASAN (Compact Segmented Control) */}
          <section
            aria-label="Konfirmasi metode cek pembahasan"
            className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[var(--text-primary)]">Pembahasan</h2>
              </div>
              <span className="text-[11px] text-[var(--text-secondary)]">
                {selectedStudyMode === 'ujian'
                  ? 'Terbuka di akhir sesi'
                  : 'Cek langsung tiap soal'}
              </span>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1">
              <button
                type="button"
                onClick={() => setSelectedStudyMode('ujian')}
                className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  selectedStudyMode === 'ujian'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Pembahasan Akhir</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedStudyMode('belajar')}
                className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  selectedStudyMode === 'belajar'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Cek Langsung</span>
              </button>
            </div>
          </section>

          {/* 5. DESKTOP SUMMARY & START BAR (Hidden on < lg where sticky mobile footer is active) */}
          <section
            aria-label="Ringkasan dan mulai ujian"
            className="hidden items-center justify-between gap-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 lg:flex"
          >
            <div className="flex items-center gap-3 min-w-0">
              <CheckCircle2
                className="h-5 w-5 shrink-0 text-[var(--success)]"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[var(--text-primary)]">
                  {activeModeLabel} · {activeReviewLabel}
                </p>
                <p className="truncate text-xs text-[var(--text-secondary)] tabular-nums">
                  <RichContent text={stagedExam.quiz.title} inline /> ·{' '}
                  {stagedExam.quiz.questions.length} soal · {getPackageStatusLabel(stagedExam)}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={startCountdown > 0}
              onClick={handleStart}
              className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <span>Mulai Mengerjakan</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </section>

          {/* MOBILE / TABLET STICKY FOOTER SUMMARY & START CTA */}
          <div
            className={`fixed bottom-0 left-0 right-0 z-20 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-3.5 pt-2.5 backdrop-blur-md transition-transform duration-150 lg:hidden pb-safe ${
              hasOpenModal ? 'translate-y-full pointer-events-none' : 'translate-y-0'
            }`}
          >
            <div className="mx-auto flex max-w-2xl items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-[var(--success)]"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[var(--text-primary)]">
                    {activeModeLabel} · {activeReviewLabel}
                  </p>
                  <p className="truncate text-[11px] text-[var(--text-secondary)] tabular-nums">
                    <RichContent text={stagedExam.quiz.title} inline /> ·{' '}
                    {stagedExam.quiz.questions.length} soal · {getPackageStatusLabel(stagedExam)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={startCountdown > 0}
                onClick={handleStart}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-60 whitespace-nowrap shrink-0 sm:text-sm"
              >
                <span>Mulai Mengerjakan</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* STUDY GUIDE MODAL */}
          {showStudyGuide && stagedExam.quiz.studyGuide && (
            <StudyGuideModal
              title={stagedExam.quiz.title}
              studyGuide={stagedExam.quiz.studyGuide}
              onClose={() => setShowStudyGuide(false)}
              primaryActionLabel={`Mulai Mengerjakan (${activeModeLabel})`}
              onPrimaryAction={() => {
                setShowStudyGuide(false);
                handleStart();
              }}
            />
          )}

          {/* BOTTOM SHEET: SAVED PACKAGES PICKER */}
          {showPackagePicker && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Pilih paket soal tersimpan"
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
              onClick={() => setShowPackagePicker(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="max-h-[86vh] w-full overflow-y-auto rounded-t-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pt-3 pb-6 shadow-2xl sm:max-w-lg sm:rounded-2xl sm:p-5"
              >
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />

                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <FolderOpen
                      className="h-4 w-4 text-[var(--accent-text)] shrink-0"
                      aria-hidden="true"
                    />
                    <h3 className="text-base font-bold text-[var(--text-primary)]">
                      Paket Soal Tersimpan ({stagedExams.length})
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPackagePicker(false)}
                    aria-label="Tutup daftar paket"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <p className="mt-2.5 text-xs text-[var(--text-secondary)]">
                  Semua paket yang dibuat tetap aman tersimpan di Ruang Ujian meski Anda membuat
                  paket soal baru.
                </p>

                <div className="mt-3 space-y-2">
                  {stagedExams.map((pkg) => {
                    const isSelected = stagedExam.id === pkg.id;
                    return (
                      <div
                        key={pkg.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border p-3 transition-colors ${
                          isSelected
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectStagedExam?.(pkg.id);
                            setShowPackagePicker(false);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-bold text-[var(--text-primary)]">
                              <RichContent text={pkg.quiz.title} inline />
                            </span>
                            {isSelected && (
                              <span className="rounded-md bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-contrast)] shrink-0">
                                Dipilih
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                            {pkg.quiz.questions.length} Soal ·{' '}
                            {formatDurationLabel(pkg.config.durationMinutes)} ·{' '}
                            {formatDifficultyLabel(pkg.config.difficulty)} ·{' '}
                            {formatLanguageLabel(pkg.config.languageMode)}
                          </p>
                          <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {getPackageStatusLabel(pkg)} · Disimpan {formatDateId(pkg.createdAt)}
                          </p>
                        </button>

                        {onRemoveStagedExam && (
                          <button
                            type="button"
                            onClick={() => onRemoveStagedExam(pkg.id)}
                            aria-label={`Hapus paket ${pkg.quiz.title}`}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--danger-border)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => {
                      setShowPackagePicker(false);
                      onGoToSetup();
                    }}
                    className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Simpan &amp; Buat Soal Baru</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* BOTTOM SHEET: MODE DETAIL (SANTAI & FOKUS RULES) */}
          {showModeDetail && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Detail aturan Mode Santai dan Mode Fokus"
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
              onClick={() => setShowModeDetail(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="max-h-[86vh] w-full overflow-y-auto rounded-t-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pt-3 pb-6 shadow-2xl sm:max-w-lg sm:rounded-2xl sm:p-5"
              >
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />

                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal
                      className="h-4 w-4 text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                    <h3 className="text-base font-bold text-[var(--text-primary)]">
                      Detail Mode Pengerjaan
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowModeDetail(false)}
                    aria-label="Tutup detail mode"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="mt-3.5 space-y-3">
                  {/* Mode Santai rules */}
                  <div
                    className={`rounded-xl border p-3.5 ${
                      selectedFocusMode === 'santai'
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]/50'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Coffee className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                        <p className="text-sm font-bold text-[var(--text-primary)]">Mode Santai</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFocusMode('santai');
                          setShowModeDetail(false);
                        }}
                        className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                      >
                        {selectedFocusMode === 'santai' ? 'Aktif' : 'Pilih Santai'}
                      </button>
                    </div>
                    <ul className="mt-2.5 space-y-1.5 text-xs text-[var(--text-secondary)]">
                      <li className="flex items-start gap-2">
                        <Check
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--success)]"
                          aria-hidden="true"
                        />
                        <span>Menu sidebar &amp; navigasi halaman tetap dapat dibuka kapan saja.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--success)]"
                          aria-hidden="true"
                        />
                        <span>Pengaturan tema dan warna tetap dapat diakses.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--success)]"
                          aria-hidden="true"
                        />
                        <span>Tombol jeda waktu dan kontrol latihan berfungsi penuh.</span>
                      </li>
                    </ul>
                  </div>

                  {/* Mode Fokus rules */}
                  <div
                    className={`rounded-xl border p-3.5 ${
                      selectedFocusMode === 'fokus'
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]/50'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-[var(--warning)]" aria-hidden="true" />
                        <p className="text-sm font-bold text-[var(--text-primary)]">Mode Fokus</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFocusMode('fokus');
                          setShowModeDetail(false);
                        }}
                        className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                      >
                        {selectedFocusMode === 'fokus' ? 'Aktif' : 'Pilih Fokus'}
                      </button>
                    </div>
                    <ul className="mt-2.5 space-y-1.5 text-xs text-[var(--text-secondary)]">
                      <li className="flex items-start gap-2">
                        <Lock
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning)]"
                          aria-hidden="true"
                        />
                        <span>
                          Sidebar tertutup dan tombol menu, navigasi halaman, serta Pengaturan
                          dikunci.
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Lock
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning)]"
                          aria-hidden="true"
                        />
                        <span>Tombol jeda dikunci; keluar dari sesi harus melalui konfirmasi.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <ShieldAlert
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning)]"
                          aria-hidden="true"
                        />
                        <span>
                          Keluar dari layar/tab dicatat di hasil &amp; riwayat tanpa mengurangi
                          nilai atau membatalkan sesi.
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowModeDetail(false)}
                  className="mt-4 min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        !activeQuiz && (
          <section className="mt-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center sm:p-8">
            <ShieldCheck
              className="mx-auto h-9 w-9 text-[var(--accent-text)]"
              aria-hidden="true"
            />
            <h2 className="mt-3 text-base font-bold text-[var(--text-primary)] sm:text-lg">
              Belum Ada Paket Soal di Ruang Ujian
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
              Buat paket soal baru terlebih dahulu, buka paket kiriman teman, atau pilih sesi dari
              Riwayat untuk dikerjakan ulang.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onGoToSetup}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-all hover:bg-[var(--accent-hover)] sm:text-sm"
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                <span>Buat Latihan Baru</span>
              </button>
              <button
                type="button"
                onClick={onGoToHistory}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] sm:text-sm"
              >
                <History className="h-4 w-4" aria-hidden="true" />
                <span>Pilih dari Riwayat</span>
              </button>
              <button
                type="button"
                onClick={onGoToShare}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] sm:text-sm"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                <span>Buka Paket Berbagi</span>
              </button>
            </div>
          </section>
        )
      )}

      {stagedExam && (
        <CountdownOverlay
          open={startCountdown > 0}
          phaseId={startCountdownPhaseId}
          secondsLeft={startCountdown}
          totalSeconds={3}
          title="Ujian Akan Dimulai"
          subtitle={`${activeModeLabel} · ${activeReviewLabel} · ${stagedExam.quiz.questions.length} soal`}
          soundEnabled={soundEnabled}
          allowCancel
          cancelLabel="Batalkan Mulai"
          onCancel={() => {
            setStartCountdown(0);
            stopCountdownAudio();
          }}
        />
      )}
    </main>
  );
}
