import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Flag,
  Info,
  MinusCircle,
  Plus,
  Printer,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Target,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { QuestionDiagram } from './QuestionDiagram';
import { RichContent } from './RichContent';
import { StudyGuideModal } from './StudyGuideModal';
import {
  containsArabic,
  detectDominantDirection,
  stripRedundantBenarSalahPrompt,
} from '../utils/mathAndText';
import { stripInlineSvgMarkup } from '../utils/svgSanitizer';
import type { QuizSessionResult } from '../types/quiz';
import { computeChapterStats, computeConceptStats } from '../utils/analytics';
import {
  attemptSafePrint,
  buildSummaryPlainText,
  copyTextSafely,
  downloadQuizResultPdf,
  getSafeExternalUrl,
  tryOpenExternalViaBridge,
} from '../utils/pdfExport';
import {
  formatAnswerSummary,
  formatCorrectKeySummary,
  formatOptionLabel,
  getCorrectIndices,
  getQuestionType,
  getQuestionTypeLabel,
  getSelectedIndices,
  isAnswerCorrect,
  isQuestionAnswered,
  OPTION_LETTERS,
} from '../utils/questionHelpers';
import {
  formatDateId,
  formatDifficultyLabel,
  formatSeconds,
} from '../utils/storage';

interface ReviewViewProps {
  session: QuizSessionResult;
  onRetakeSameQuiz: () => void;
  onPracticeWrongOnly?: () => void;
  onPracticeFlaggedOnly?: () => void;
  onShareQuiz: () => void;
  onCreateNewQuiz: () => void;
}

type ReviewFilter = 'all' | 'incorrect' | 'correct' | 'flagged';

export function ReviewView({
  session,
  onRetakeSameQuiz,
  onPracticeWrongOnly,
  onPracticeFlaggedOnly,
  onShareQuiz,
  onCreateNewQuiz,
}: ReviewViewProps) {
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [showPrintFallbackModal, setShowPrintFallbackModal] = useState(false);
  const [showPrintableReaderModal, setShowPrintableReaderModal] = useState(false);
  const [showStudyGuideModal, setShowStudyGuideModal] = useState(false);
  const [expandedChapters, setExpandedChapters] = useState<Record<string, boolean>>({});
  const [showAllChapters, setShowAllChapters] = useState(false);

  useEffect(() => {
    setExpandedChapters({});
    setShowAllChapters(false);
  }, [session.id]);

  const { quiz, config, answers, flagged, elapsedSeconds, timedOut, score, correctCount } =
    session;
  const totalQuestions = quiz.questions.length;
  const incorrectCount = quiz.questions.filter((q) => {
    const ans = answers[q.id];
    return isQuestionAnswered(q, ans) && !isAnswerCorrect(q, ans);
  }).length;
  const unansweredCount = totalQuestions - correctCount - incorrectCount;

  const conceptStats = useMemo(() => {
    const list = computeConceptStats(quiz, answers);
    return [...list].sort((a, b) => {
      if (a.percentage !== b.percentage) return a.percentage - b.percentage;
      if (b.total !== a.total) return b.total - a.total;
      return a.concept.localeCompare(b.concept, 'id');
    });
  }, [quiz, answers]);

  const chapterStats = useMemo(
    () => computeChapterStats(quiz, answers, conceptStats, config.keyword),
    [quiz, answers, conceptStats, config.keyword]
  );

  const MAX_DEFAULT_CHAPTERS = 6;
  const hasMoreChapters = chapterStats.length > MAX_DEFAULT_CHAPTERS;
  const visibleChapterStats =
    showAllChapters || !hasMoreChapters
      ? chapterStats
      : chapterStats.slice(0, MAX_DEFAULT_CHAPTERS);

  const toggleChapterExpanded = (chapterName: string) => {
    setExpandedChapters((prev) => ({
      ...prev,
      [chapterName]: !prev[chapterName],
    }));
  };

  const filteredQuestions = useMemo(() => {
    return quiz.questions.filter((q) => {
      const isCorrect = isAnswerCorrect(q, answers[q.id]);
      const isFlagged = flagged.includes(q.id);
      if (filter === 'correct') return isCorrect;
      if (filter === 'incorrect') return !isCorrect;
      if (filter === 'flagged') return isFlagged;
      return true;
    });
  }, [quiz.questions, answers, flagged, filter]);

  const avgSecondsPerQuestion =
    totalQuestions > 0 ? Math.round(elapsedSeconds / totalQuestions) : 0;

  const masteryEvaluation = useMemo(() => {
    const weakConcepts = conceptStats.filter((item) => item.correct < item.total);
    const missedQuestions = quiz.questions.filter(
      (q) => !isAnswerCorrect(q, answers[q.id])
    );

    const tierLabel =
      score === 100
        ? 'Menguasai Penuh'
        : score >= 80
          ? 'Sangat Baik'
          : score >= 60
            ? 'Cukup Paham'
            : unansweredCount === totalQuestions
              ? 'Belum Dikerjakan'
              : 'Perlu Penguatan';

    const tierColorClass =
      score >= 80
        ? 'text-[var(--success)]'
        : score >= 60
          ? 'text-[var(--accent-text)]'
          : unansweredCount === totalQuestions
            ? 'text-[var(--text-secondary)]'
            : 'text-[var(--warning)]';

    if (score === 100 || (weakConcepts.length === 0 && missedQuestions.length === 0)) {
      return {
        tierLabel: 'Menguasai Penuh',
        tierColorClass: 'text-[var(--success)]',
        focusHeadline: 'Semua materi sudah dikuasai',
        actionDetail:
          conceptStats.length > 0
            ? `${conceptStats.length} sub-konsep terjawab tepat. Siap naik ke tingkat lebih sulit.`
            : 'Seluruh butir soal berhasil dijawab dengan benar.',
        hasWeakItems: false,
      };
    }

    const priorityConcepts =
      weakConcepts.length > 0 ? weakConcepts : conceptStats.slice(0, 2);
    const topNames = priorityConcepts.slice(0, 2).map((c) => c.concept);
    const extraCount = Math.max(0, priorityConcepts.length - 2);

    const focusTargetText =
      topNames.length === 0
        ? config.keyword
        : topNames.length === 1
          ? topNames[0]
          : extraCount > 0
            ? `${topNames[0]}, ${topNames[1]} (+${extraCount} materi lain)`
            : `${topNames[0]} & ${topNames[1]}`;

    const focusHeadline =
      unansweredCount === totalQuestions
        ? `Pelajari: ${focusTargetText}`
        : `Perkuat: ${focusTargetText}`;

    const sampleNumbers = missedQuestions
      .slice(0, 3)
      .map((q) => `#${q.id}`)
      .join(', ');
    const moreNumbers =
      missedQuestions.length > 3 ? `, +${missedQuestions.length - 3} soal lain` : '';

    const actionDetail =
      unansweredCount === totalQuestions
        ? 'Belum ada jawaban terkumpul. Buka pembahasan untuk mulai memahami materi.'
        : `Pahami ulang ${missedQuestions.length} soal belum tepat (${sampleNumbers}${moreNumbers}).`;

    return {
      tierLabel,
      tierColorClass,
      focusHeadline,
      actionDetail,
      hasWeakItems: missedQuestions.length > 0,
    };
  }, [
    answers,
    conceptStats,
    config.keyword,
    quiz.questions,
    score,
    totalQuestions,
    unansweredCount,
  ]);

  const handleJumpToIncorrect = () => {
    setFilter('incorrect');
    const el = document.getElementById('review-explanations');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const externalUrl = useMemo(() => getSafeExternalUrl(), []);

  const handlePrintAction = () => {
    const result = attemptSafePrint(session);
    if (result === 'unsupported') {
      setShowPrintFallbackModal(true);
    } else if (result === 'bridge') {
      setPdfNotice('Perintah cetak telah dikirim ke sistem aplikasi.');
    }
  };

  const handleCopySummary = async () => {
    const text = buildSummaryPlainText(session);
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopiedSummary(true);
      setPdfNotice('Ringkasan hasil, kunci jawaban, dan pembahasan berhasil disalin ke clipboard.');
      window.setTimeout(() => setCopiedSummary(false), 2600);
    } else {
      setPdfNotice('Gagal menyalin otomatis. Gunakan Tampilan Baca Rapi untuk menyalin teks secara manual.');
    }
  };

  const handleDownloadPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const ok = await downloadQuizResultPdf(session);
      if (ok) {
        setPdfNotice('File PDF lengkap (termasuk aksara Arab/Jawa) berhasil dibuat. Jika tidak terunduh di WebView, gunakan Salin Hasil atau Tampilan Baca Rapi.');
      } else {
        setPdfNotice('Pengunduhan PDF tidak didukung di tampilan ini. Gunakan Salin Hasil atau Tampilan Baca Rapi.');
      }
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-10">
      {/* Header & Top Actions */}
      <div className="flex flex-col gap-4 border-b border-[var(--border-hairline)] pb-5 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          {/* Metadata row: trailing dot attached to preceding item so it never orphans at start of wrapped lines */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)]">
            <span className="font-medium text-[var(--accent-text)]">
              Hasil &amp; Pembahasan Lengkap
              <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                ·
              </span>
            </span>
            <span>
              <RichContent text={config.keyword} inline />
              <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                ·
              </span>
            </span>
            <span>
              {formatDifficultyLabel(config.difficulty)}
              <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                ·
              </span>
            </span>
            {(config.blueprintFileNames?.length || config.blueprintText) && (
              <span>
                Berbasis Kisi-kisi
                {config.blueprintFileNames?.length
                  ? ` (${config.blueprintFileNames.length} file)`
                  : ''}
                <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                  ·
                </span>
              </span>
            )}
            <span>{formatDateId(session.createdAt)}</span>
          </div>

          <h1 className="mt-1.5 text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            <RichContent text={quiz.title} inline />
          </h1>
          <div className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
            <RichContent text={quiz.topicSummary} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print shrink-0">
          {quiz.studyGuide && (
            <button
              type="button"
              onClick={() => setShowStudyGuideModal(true)}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] whitespace-nowrap"
            >
              <BookOpen className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              <span>
                {quiz.studyGuide.formulas.length > 0 ? 'Ringkasan & Rumus' : 'Ringkasan Materi'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={handlePrintAction}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cetak / PDF</span>
          </button>
          <button
            type="button"
            onClick={handleCopySummary}
            className={`min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              copiedSummary
                ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]'
            }`}
          >
            {copiedSummary ? (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tersalin</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Salin Hasil</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onRetakeSameQuiz}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ulangi Soal Ini</span>
          </button>
          {onPracticeWrongOnly && incorrectCount + unansweredCount > 0 && (
            <button
              type="button"
              onClick={onPracticeWrongOnly}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--warning)] transition-colors hover:opacity-90 whitespace-nowrap"
            >
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Latih Soal Salah ({incorrectCount + unansweredCount})</span>
            </button>
          )}
          {onPracticeFlaggedOnly && flagged.length > 0 && (
            <button
              type="button"
              onClick={onPracticeFlaggedOnly}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:opacity-90 whitespace-nowrap"
            >
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Latih Ditandai ({flagged.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={onShareQuiz}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Bagikan Paket</span>
          </button>
          <button
            type="button"
            onClick={onCreateNewQuiz}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Buat Latihan Baru</span>
          </button>
        </div>
      </div>

      {pdfNotice && (
        <div
          role="status"
          className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-xs sm:text-sm text-[var(--accent-text)] no-print"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{pdfNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setPdfNotice(null)}
            aria-label="Tutup pemberitahuan"
            className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[var(--bg-surface)] shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {timedOut && (
        <div className="mt-5 flex items-center gap-2.5 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-3 text-sm text-[var(--warning)]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Waktu pengerjaan telah berakhir. Jawaban Anda otomatis dikumpulkan dan dinilai.
          </span>
        </div>
      )}

      {/* Balanced 2x2 Mobile / 4-col Desktop Summary Grid */}
      <section
        aria-label="Ringkasan skor latihan"
        className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
      >
        {/* 1. Skor Akhir */}
        <div className="min-w-0 flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
          <p className="text-xs font-medium text-[var(--text-secondary)]">Skor Akhir</p>
          <p className="mt-2 font-mono text-2xl font-bold text-[var(--text-primary)] tabular-nums sm:text-3xl">
            {score}
            <span className="text-sm font-normal text-[var(--text-muted)] sm:text-base">
              {' '}
              / 100
            </span>
          </p>
          <p className="mt-1.5 text-xs text-[var(--text-secondary)] tabular-nums leading-snug">
            {correctCount} dari {totalQuestions} soal tepat
          </p>
        </div>

        {/* 2. Rincian Jawaban (clean wrap on narrow phones so "Salah" never clips) */}
        <div className="min-w-0 flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
          <p className="text-xs font-medium text-[var(--text-secondary)]">Rincian Jawaban</p>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 font-mono text-base font-bold tabular-nums sm:text-xl">
            <span className="text-[var(--success)] whitespace-nowrap">{correctCount} Benar</span>
            <span className="text-[var(--danger)] whitespace-nowrap">{incorrectCount} Salah</span>
          </div>
          <p className="mt-1.5 text-xs text-[var(--text-secondary)] tabular-nums leading-snug">
            {unansweredCount} tidak dijawab
          </p>
        </div>

        {/* 3. Total Waktu Terpakai */}
        <div className="min-w-0 flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
          <p className="text-xs font-medium text-[var(--text-secondary)]">Total Waktu</p>
          <p className="mt-2 flex items-center gap-1.5 font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums sm:text-2xl">
            <Clock className="h-4 w-4 text-[var(--text-muted)] shrink-0 sm:h-5 sm:w-5" aria-hidden="true" />
            <span>{formatSeconds(elapsedSeconds)}</span>
          </p>
          <p className="mt-1.5 text-xs text-[var(--text-secondary)] tabular-nums leading-snug">
            Rata-rata {avgSecondsPerQuestion} dtk / soal
          </p>
        </div>

        {/* 4. Evaluasi Penguasaan */}
        <div className="min-w-0 flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                Evaluasi Penguasaan
              </p>
              <span className={`text-[11px] font-semibold ${masteryEvaluation.tierColorClass}`}>
                {masteryEvaluation.tierLabel}
              </span>
            </div>
            <p className="mt-2 text-sm font-bold leading-snug break-words text-[var(--text-primary)] sm:text-[15px]">
              {masteryEvaluation.focusHeadline}
            </p>
            <p className="mt-1.5 text-xs leading-snug break-words text-[var(--text-secondary)]">
              {masteryEvaluation.actionDetail}
            </p>
          </div>
          {masteryEvaluation.hasWeakItems && (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 no-print">
              <button
                type="button"
                onClick={handleJumpToIncorrect}
                className="text-left text-xs font-semibold text-[var(--accent-text)] transition-colors hover:underline"
              >
                Lihat pembahasan &rarr;
              </button>
              {onPracticeWrongOnly && (
                <button
                  type="button"
                  onClick={onPracticeWrongOnly}
                  className="text-left text-xs font-semibold text-[var(--warning)] transition-colors hover:underline"
                >
                  Latih soal salah saja &rarr;
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Mode Fokus Screen-Exit Recap */}
      {session.focusMode === 'fokus' && (
        <section
          aria-label="Rekap keluar layar Mode Fokus"
          className={`mt-4 rounded-xl border p-4 sm:p-5 ${
            (session.focusExitCount || 0) > 0
              ? 'border-[var(--warning-border)] bg-[var(--warning-soft)]'
              : 'border-[var(--success-border)] bg-[var(--success-soft)]'
          }`}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              {(session.focusExitCount || 0) > 0 ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 text-[var(--warning)] shrink-0" aria-hidden="true" />
              ) : (
                <ShieldCheck className="mt-0.5 h-4 w-4 text-[var(--success)] shrink-0" aria-hidden="true" />
              )}
              <div>
                <p className="text-xs font-semibold text-[var(--text-primary)] sm:text-sm">
                  Rekap Ruang Ujian Mode Fokus
                </p>
                <p className="mt-0.5 text-xs font-normal text-[var(--text-secondary)]">
                  {(session.focusExitCount || 0) === 0
                    ? 'Tidak ada kejadian meninggalkan layar tercatat sepanjang sesi ujian.'
                    : `Tercatat ${session.focusExitCount} kali meninggalkan layar/tab ujian. Catatan ini murni sebagai evaluasi fokus dan tidak mengurangi nilai.`}
                </p>
              </div>
            </div>
            <span className="font-mono text-xs font-bold text-[var(--text-primary)] tabular-nums shrink-0">
              {session.focusExitCount || 0}x keluar layar
            </span>
          </div>

          {session.focusExitEvents && session.focusExitEvents.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
              {session.focusExitEvents.slice(0, 12).map((evt, idx) => (
                <span
                  key={`${evt.timestamp}-${idx}`}
                  className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums"
                >
                  #{idx + 1}{' '}
                  {new Date(evt.timestamp).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Optional Score Comparison Banner for Shared Quizzes */}
      {session.sharedFrom && typeof session.sharedFrom.senderScore === 'number' && (
        <section
          aria-label="Perbandingan skor paket bersama"
          className="mt-4 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-4 sm:p-5"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <UserCheck
                className="mt-0.5 h-4 w-4 text-[var(--accent-text)] shrink-0"
                aria-hidden="true"
              />
              <div>
                <p className="text-xs font-semibold text-[var(--accent-text)]">
                  Perbandingan Skor Paket Bersama
                </p>
                <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)]">
                  {score > session.sharedFrom.senderScore
                    ? `Skor Anda unggul +${score - session.sharedFrom.senderScore} poin`
                    : score === session.sharedFrom.senderScore
                      ? 'Skor Anda imbang dengan pengirim'
                      : `Selisih ${session.sharedFrom.senderScore - score} poin dari skor pengirim`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs tabular-nums">
              <div>
                <span className="text-[var(--text-secondary)]">Skor Anda</span>
                <p className="font-mono text-base font-bold text-[var(--text-primary)]">
                  {score}/100{' '}
                  <span className="text-xs font-normal text-[var(--text-secondary)]">
                    ({formatSeconds(elapsedSeconds)})
                  </span>
                </p>
              </div>
              <div>
                <span className="text-[var(--text-secondary)]">
                  {session.sharedFrom.senderLabel || 'Pengirim'}
                </span>
                <p className="font-mono text-base font-bold text-[var(--text-primary)]">
                  {session.sharedFrom.senderScore}/100
                  {typeof session.sharedFrom.senderElapsedSeconds === 'number' && (
                    <span className="text-xs font-normal text-[var(--text-secondary)]">
                      {' '}
                      ({formatSeconds(session.sharedFrom.senderElapsedSeconds)})
                    </span>
                  )}
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Chapter & Sub-Concept Mastery Breakdown (Grouped by Bab, Accordion Details) */}
      {chapterStats.length > 0 && (
        <section
          aria-label="Pemetaan penguasaan materi berdasarkan bab"
          className="mt-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:mt-6 sm:p-6"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Pemetaan Penguasaan Materi &amp; Sub-Konsep
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                {chapterStats.length} bab · {conceptStats.length} sub-konsep dikelompokkan
                berdasarkan materi utama
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {visibleChapterStats.map((ch) => {
              const isExpanded = Boolean(expandedChapters[ch.chapter]);
              const statusColor =
                ch.statusLabel === 'Kuat'
                  ? 'text-[var(--success)]'
                  : ch.statusLabel === 'Cukup'
                    ? 'text-[var(--accent-text)]'
                    : 'text-[var(--warning)]';
              const barColor =
                ch.statusLabel === 'Kuat'
                  ? 'bg-[var(--success)]'
                  : ch.statusLabel === 'Cukup'
                    ? 'bg-[var(--accent)]'
                    : 'bg-[var(--warning)]';

              return (
                <div
                  key={ch.chapter}
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/60 overflow-hidden"
                >
                  <div className="p-3.5 sm:p-4">
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 className="text-sm font-bold text-[var(--text-primary)] leading-snug">
                            <RichContent text={ch.chapter} inline />
                          </h3>
                          <span className={`text-[11px] font-semibold ${statusColor}`}>
                            {ch.statusLabel}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                          {ch.subConceptCount} sub-konsep · {ch.correct}/{ch.total} soal tepat (
                          {ch.percentage}%)
                        </p>
                      </div>

                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => toggleChapterExpanded(ch.chapter)}
                        className="min-h-[38px] self-start sm:self-auto inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] whitespace-nowrap shrink-0"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Tutup Detail</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Lihat Detail ({ch.subConceptCount})</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                        style={{ width: `${ch.percentage}%` }}
                      />
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 sm:px-4">
                      <div className="divide-y divide-[var(--border-hairline)]">
                        {ch.subConcepts.map((sub) => {
                          const subStatus =
                            sub.percentage >= 75
                              ? 'Kuat'
                              : sub.percentage >= 50
                                ? 'Cukup'
                                : 'Perlu Penguatan';
                          const subStatusColor =
                            sub.percentage >= 75
                              ? 'text-[var(--success)]'
                              : sub.percentage >= 50
                                ? 'text-[var(--accent-text)]'
                                : 'text-[var(--warning)]';
                          const subBarColor =
                            sub.percentage >= 75
                              ? 'bg-[var(--success)]'
                              : sub.percentage >= 50
                                ? 'bg-[var(--accent)]'
                                : 'bg-[var(--warning)]';

                          return (
                            <div key={sub.concept} className="py-2.5">
                              <div className="flex items-start justify-between gap-3 text-xs sm:text-[13px]">
                                <span className="font-medium text-[var(--text-primary)] leading-snug">
                                  <RichContent text={sub.concept} inline />
                                </span>
                                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                  <span className={`text-[11px] font-medium ${subStatusColor}`}>
                                    {subStatus}
                                  </span>
                                  <span className="font-mono font-semibold text-[var(--text-secondary)]">
                                    {sub.correct}/{sub.total} ({sub.percentage}%)
                                  </span>
                                </div>
                              </div>
                              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-subtle)]">
                                <div
                                  className={`h-full rounded-full transition-all duration-200 ${subBarColor}`}
                                  style={{ width: `${sub.percentage}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {hasMoreChapters && (
            <div className="mt-3 flex justify-center border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                aria-expanded={showAllChapters}
                onClick={() => setShowAllChapters((prev) => !prev)}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] whitespace-nowrap"
              >
                {showAllChapters ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tampilkan {MAX_DEFAULT_CHAPTERS} Bab Terlemah</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Lihat Semua Bab ({chapterStats.length} Bab)</span>
                  </>
                )}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Filter Bar for Explanations */}
      <div
        id="review-explanations"
        className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between no-print scroll-mt-20"
      >
        <h2 className="text-lg font-bold text-[var(--text-primary)]">
          Kunci Jawaban &amp; Pembahasan Lengkap
        </h2>

        <div
          role="tablist"
          aria-label="Filter soal pembahasan"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-1"
        >
          {(
            [
              { id: 'all', label: `Semua (${totalQuestions})` },
              { id: 'incorrect', label: `Salah & Kosong (${incorrectCount + unansweredCount})` },
              { id: 'correct', label: `Benar (${correctCount})` },
              { id: 'flagged', label: `Ditandai (${flagged.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs font-semibold'
                  : 'text-[var(--text-secondary)] font-medium hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Questions + Keys + Detailed Explanations */}
      <div className="mt-4 space-y-5 sm:mt-5 sm:space-y-6">
        {filteredQuestions.length === 0 ? (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--text-secondary)]">
            Tidak ada soal pada kategori filter ini.
          </div>
        ) : (
          filteredQuestions.map((q) => {
            const qType = getQuestionType(q);
            const userAns = answers[q.id];
            const isAnswered = isQuestionAnswered(q, userAns);
            const isCorrect = isAnswerCorrect(q, userAns);
            const isUnanswered = !isAnswered;
            const correctIndices = getCorrectIndices(q);
            const selectedIndices = getSelectedIndices(q, userAns);
            const keyText = formatCorrectKeySummary(q);
            const isFlagged = flagged.includes(q.id);

            return (
              <article
                key={q.id}
                className="print-break-inside-avoid rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-7"
              >
                {/* Question Header Metadata */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <span className="rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                      {getQuestionTypeLabel(qType)}
                    </span>
                    <span className="font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums">
                      Soal {q.id}
                      <span aria-hidden="true" className="ml-2 font-normal text-[var(--text-muted)]">
                        ·
                      </span>
                    </span>
                    <span>
                      <RichContent text={q.conceptTag} inline />
                      <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                        ·
                      </span>
                    </span>
                    <span>
                      Tingkat {q.difficultyLabel}
                      {isFlagged && (
                        <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                          ·
                        </span>
                      )}
                    </span>
                    {isFlagged && (
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--warning)]">
                        <Flag className="h-3 w-3" aria-hidden="true" />
                        <span>Ditandai</span>
                      </span>
                    )}
                  </div>

                  {/* Dual-coded status indicator */}
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    {isCorrect ? (
                      <span className="inline-flex items-center gap-1.5 text-[var(--success)]">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Jawaban Benar</span>
                      </span>
                    ) : isUnanswered ? (
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                        <MinusCircle className="h-4 w-4" aria-hidden="true" />
                        <span>Tidak Dijawab · Kunci: {keyText}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[var(--danger)]">
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                        <span>Jawaban Salah · Kunci: {keyText}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Passage if present */}
                {q.passage && (() => {
                  const passageText = stripInlineSvgMarkup(q.passage).cleanText || q.passage;
                  return (
                    <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4">
                      <p className="text-xs font-semibold text-[var(--text-secondary)]">Teks Bacaan</p>
                      <div
                        className={`mt-1.5 text-[15px] font-normal text-[var(--text-primary)] whitespace-pre-line ${
                          containsArabic(passageText) ? 'leading-[1.95]' : 'leading-[1.7]'
                        }`}
                      >
                        <RichContent text={passageText} existingDiagramSvg={q.diagramSvg} />
                      </div>
                    </div>
                  );
                })()}

                {q.diagramSvg && (
                  <QuestionDiagram svg={q.diagramSvg} caption={q.diagramCaption} />
                )}

                {/* Question Text */}
                {(() => {
                  const rawStem = stripInlineSvgMarkup(q.question).cleanText || q.question;
                  const cleanStem =
                    qType === 'benar_salah' ? stripRedundantBenarSalahPrompt(rawStem) : rawStem;
                  return (
                    <h3
                      dir={detectDominantDirection(cleanStem)}
                      className={`mt-4 text-start text-[15.5px] font-semibold text-[var(--text-primary)] sm:text-base ${
                        containsArabic(cleanStem) ? 'leading-[1.9]' : 'leading-[1.65]'
                      }`}
                    >
                      <RichContent
                        text={cleanStem}
                        inline
                        existingDiagramSvg={q.diagramSvg}
                      />
                    </h3>
                  );
                })()}

                {/* Options with Key & User Selection */}
                <div className="mt-4 space-y-2">
                  {q.options.map((opt, idx) => {
                    const isKey = correctIndices.includes(idx);
                    const isUserPick = selectedIndices.includes(idx);

                    let boxClass =
                      'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]';
                    let badgeClass =
                      'border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]';

                    if (isKey) {
                      boxClass =
                        'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--text-primary)]';
                      badgeClass =
                        'border-[var(--success)] bg-[var(--success)] text-white';
                    } else if (isUserPick && !isKey) {
                      boxClass =
                        'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--text-primary)]';
                      badgeClass =
                        'border-[var(--danger)] bg-[var(--danger)] text-white';
                    }

                    return (
                      <div
                        key={idx}
                        className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${boxClass}`}
                      >
                        <span
                          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border font-mono text-xs font-semibold ${badgeClass}`}
                        >
                          {qType === 'benar_salah'
                            ? idx === 0
                              ? 'B'
                              : 'S'
                            : OPTION_LETTERS[idx]}
                        </span>
                        <div className="flex-1">
                          <div
                            dir={detectDominantDirection(opt)}
                            className={`text-start font-medium ${
                              containsArabic(opt) ? 'leading-[1.85]' : 'leading-relaxed'
                            }`}
                          >
                            <RichContent text={opt} inline />
                          </div>
                          {(isKey || isUserPick) && (
                            <p
                              className={`mt-1 text-xs font-semibold ${
                                isKey ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                              }`}
                            >
                              {isKey && isUserPick
                                ? 'Kunci Jawaban · Pilihan Anda'
                                : isKey
                                  ? 'Kunci Jawaban'
                                  : 'Pilihan Anda'}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Detailed Explanation Box */}
                {(() => {
                  const expText = stripInlineSvgMarkup(q.explanation).cleanText || q.explanation;
                  return (
                    <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4 sm:mt-5 sm:p-5">
                      <p className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">
                        Pembahasan Lengkap · Kunci Jawaban {keyText}
                      </p>
                      <div
                        className={`mt-2 text-sm font-normal text-[var(--text-secondary)] whitespace-pre-line ${
                          containsArabic(expText) ? 'leading-[1.95]' : 'leading-[1.65]'
                        }`}
                      >
                        <RichContent text={expText} />
                      </div>
                    </div>
                  );
                })()}
              </article>
            );
          })
        )}
      </div>

      {/* WebView / In-App Print Fallback Modal */}
      {showPrintFallbackModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="print-fallback-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-[1px] no-print"
          onClick={() => setShowPrintFallbackModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-2xl sm:rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 pb-safe sm:p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="print-fallback-title"
                  className="text-base font-bold text-[var(--text-primary)] sm:text-lg"
                >
                  Simpan atau Cetak Hasil Latihan
                </h2>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Pilih cara penyimpanan yang paling nyaman di perangkat Anda.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPrintFallbackModal(false)}
                aria-label="Tutup dialog"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Clear Informational Message */}
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] p-3.5 text-xs leading-relaxed text-[var(--warning)]">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="text-[var(--text-primary)]">
                Fitur cetak langsung belum didukung penuh di tampilan aplikasi ini (APK/WebView).
                Anda tetap dapat menyalin ringkasan hasil, membuka tampilan cetak/baca rapi di dalam
                aplikasi, atau mengunduh dokumen PDF.
              </span>
            </div>

            {/* Fallback Actions */}
            <div className="mt-4 space-y-2.5">
              {/* 1. Salin Ringkasan Hasil */}
              <button
                type="button"
                onClick={handleCopySummary}
                className={`min-h-[48px] flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                  copiedSummary
                    ? 'border-[var(--success-border)] bg-[var(--success-soft)]'
                    : 'border-[var(--accent-border)] bg-[var(--accent-soft)] hover:opacity-95'
                }`}
              >
                <div className="flex items-center gap-3">
                  {copiedSummary ? (
                    <Check className="h-4 w-4 text-[var(--success)] shrink-0" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {copiedSummary ? 'Ringkasan Berhasil Disalin!' : 'Salin Ringkasan Hasil'}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Salin skor, kunci jawaban, dan pembahasan lengkap ke clipboard.
                    </p>
                  </div>
                </div>
              </button>

              {/* 2. Tampilan Ringkasan Rapi Khusus Cetak / Baca */}
              <button
                type="button"
                onClick={() => {
                  setShowPrintFallbackModal(false);
                  setShowPrintableReaderModal(true);
                }}
                className="min-h-[48px] flex w-full items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)]"
              >
                <FileText className="h-4 w-4 text-[var(--text-primary)] shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    Tampilan Cetak / Baca Rapi
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Buka ringkasan bersih berlatar putih agar mudah dibaca atau di-screenshot.
                  </p>
                </div>
              </button>

              {/* 3. Unduh File PDF */}
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => {
                  setShowPrintFallbackModal(false);
                  void handleDownloadPdf();
                }}
                className="min-h-[48px] flex w-full items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)] disabled:opacity-60"
              >
                <Download className="h-4 w-4 text-[var(--text-primary)] shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    {isExportingPdf ? 'Menyiapkan PDF...' : 'Unduh File PDF (.pdf)'}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Simpan dokumen PDF A4 (mendukung huruf Arab &amp; Jawa) di perangkat Anda.
                  </p>
                </div>
              </button>

              {/* 4. Buka di Browser Eksternal (tanpa window.open) */}
              {externalUrl && (
                <a
                  href={externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (tryOpenExternalViaBridge(externalUrl)) {
                      e.preventDefault();
                    }
                  }}
                  className="min-h-[48px] flex w-full items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)]"
                >
                  <ExternalLink
                    className="h-4 w-4 text-[var(--text-secondary)] shrink-0"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      Buka di Browser Eksternal
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Buka halaman ini di Chrome/browser bawaan untuk mencetak langsung.
                    </p>
                  </div>
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Clean In-App Printable / Readable Summary Sheet Modal */}
      {showPrintableReaderModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="printable-reader-title"
          className="fixed inset-0 z-50 flex flex-col bg-slate-100 text-slate-900"
        >
          {/* Sticky Reader Toolbar */}
          <div className="border-b border-slate-200 bg-white px-4 pb-3 pt-safe shadow-xs no-print">
            <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
              <div className="min-w-0">
                <p
                  id="printable-reader-title"
                  className="truncate text-sm font-bold text-slate-900"
                >
                  Tampilan Ringkasan Cetak &amp; Baca
                </p>
                <p className="text-xs text-slate-500">
                  Siap dibaca lengkap, disalin, atau diambil tangkapan layar
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  {copiedSummary ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Salin Teks</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintableReaderModal(false)}
                  className="min-h-[40px] inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tutup</span>
                </button>
              </div>
            </div>
          </div>

          {/* Paper Document Content */}
          <div className="flex-1 overflow-y-auto px-3 py-5 pb-safe sm:px-6">
            <article className="mx-auto max-w-3xl rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-8">
              <p className="text-xs font-bold tracking-wide text-blue-700">
                AKSARA LATIH · LAPORAN HASIL &amp; PEMBAHASAN
              </p>
              <h2 className="mt-1.5 text-xl font-bold text-slate-900 sm:text-2xl">
                <RichContent text={quiz.title} inline />
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                <RichContent text={config.keyword} inline /> · {formatDifficultyLabel(config.difficulty)} ·{' '}
                {formatDateId(session.createdAt)}
              </p>

              {/* Paper Summary Strip */}
              <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-4">
                <div>
                  <p className="text-[11px] font-medium text-slate-500">Skor Akhir</p>
                  <p className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {score}/100
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-slate-500">Benar / Salah</p>
                  <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {correctCount} Benar · {incorrectCount} Salah
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-slate-500">Tidak Dijawab</p>
                  <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {unansweredCount} soal
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-slate-500">Waktu Terpakai</p>
                  <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {formatSeconds(elapsedSeconds)}
                  </p>
                </div>
              </div>

              {chapterStats.length > 0 && (
                <div className="mt-5 border-t border-slate-200 pt-4">
                  <p className="text-xs font-bold text-slate-800">
                    Pemetaan Penguasaan Materi &amp; Sub-Konsep
                  </p>
                  <div className="mt-2.5 space-y-2.5 text-xs text-slate-700">
                    {chapterStats.map((ch) => (
                      <div
                        key={ch.chapter}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900">
                          <span>
                            <RichContent text={ch.chapter} inline /> ({ch.subConceptCount} sub-konsep)
                          </span>
                          <span className="font-mono tabular-nums">
                            {ch.correct}/{ch.total} ({ch.percentage}%) · {ch.statusLabel}
                          </span>
                        </div>
                        <div className="mt-1.5 grid grid-cols-1 gap-1 pl-2 sm:grid-cols-2">
                          {ch.subConcepts.map((stat) => (
                            <div key={stat.concept} className="flex justify-between gap-2">
                              <span className="text-slate-600">
                                <RichContent text={stat.concept} inline />
                              </span>
                              <span className="font-mono font-medium text-slate-800 tabular-nums shrink-0">
                                {stat.correct}/{stat.total} ({stat.percentage}%)
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Compact Paper Q&A List */}
              <div className="mt-6 divide-y divide-slate-200 border-t border-slate-200">
                {quiz.questions.map((q) => {
                  const qType = getQuestionType(q);
                  const userAns = answers[q.id];
                  const answered = isQuestionAnswered(q, userAns);
                  const isCorrect = isAnswerCorrect(q, userAns);
                  const correctIndices = getCorrectIndices(q);
                  const selectedIndices = getSelectedIndices(q, userAns);
                  const keyText = formatCorrectKeySummary(q);
                  const userText = formatAnswerSummary(q, userAns);

                  return (
                    <div key={q.id} className="py-4 print-break-inside-avoid">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-bold text-slate-900">
                          Soal {q.id} ({getQuestionTypeLabel(qType)}) · {q.conceptTag} ({q.difficultyLabel})
                        </span>
                        <span
                          className={`font-semibold ${
                            isCorrect
                              ? 'text-emerald-700'
                              : !answered
                                ? 'text-slate-600'
                                : 'text-red-700'
                          }`}
                        >
                          {isCorrect
                            ? `Benar (${keyText})`
                            : !answered
                              ? `Kosong · Kunci: ${keyText}`
                              : `Salah (${userText}) · Kunci: ${keyText}`}
                        </span>
                      </div>

                      {q.passage && (
                        <div className="mt-2 rounded bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-700 whitespace-pre-line">
                          <RichContent
                            text={stripInlineSvgMarkup(q.passage).cleanText || q.passage}
                            existingDiagramSvg={q.diagramSvg}
                          />
                        </div>
                      )}

                      {q.diagramSvg && (
                        <QuestionDiagram svg={q.diagramSvg} caption={q.diagramCaption} />
                      )}

                      <div className="mt-2 text-sm font-semibold leading-relaxed text-slate-900">
                        <RichContent
                          text={stripInlineSvgMarkup(q.question).cleanText || q.question}
                          existingDiagramSvg={q.diagramSvg}
                        />
                      </div>

                      <ul className="mt-2 space-y-1 text-xs text-slate-700">
                        {q.options.map((opt, idx) => {
                          const isKey = correctIndices.includes(idx);
                          const isPick = selectedIndices.includes(idx);
                          return (
                            <li
                              key={idx}
                              className={
                                isKey
                                  ? 'font-semibold text-emerald-800'
                                  : isPick
                                    ? 'font-semibold text-red-700'
                                    : ''
                              }
                            >
                              {qType !== 'benar_salah' && (
                                <span className="font-mono mr-1">{formatOptionLabel(q, idx)}.</span>
                              )}
                              <RichContent text={opt} inline />
                              {isKey ? ' [Kunci]' : isPick ? ' [Pilihan Anda]' : ''}
                            </li>
                          );
                        })}
                      </ul>

                      <div className="mt-2.5 text-xs leading-relaxed text-slate-700 whitespace-pre-line">
                        <span className="font-semibold text-slate-900">Pembahasan: </span>
                        <RichContent
                          text={stripInlineSvgMarkup(q.explanation).cleanText || q.explanation}
                          inline
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </article>
          </div>
        </div>
      )}
      {showStudyGuideModal && quiz.studyGuide && (
        <StudyGuideModal
          title={quiz.title}
          studyGuide={quiz.studyGuide}
          subtitleNote={
            quiz.studyGuide.formulas.length > 0
              ? 'Ringkasan materi lengkap dan rumus terkait dari paket latihan ini.'
              : 'Ringkasan materi lengkap dari paket latihan ini.'
          }
          onClose={() => setShowStudyGuideModal(false)}
        />
      )}
    </main>
  );
}
