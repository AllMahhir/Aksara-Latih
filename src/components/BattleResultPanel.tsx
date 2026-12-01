import { useState } from 'react';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  History,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Swords,
  Trophy,
  XCircle,
} from 'lucide-react';
import { QuestionDiagram } from './QuestionDiagram';
import { RichContent } from './RichContent';
import type {
  BattleParticipantSummary,
  BattleWinReason,
  GeneratedQuiz,
} from '../types/quiz';
import {
  formatAnswerSummary,
  formatCorrectKeySummary,
  getCorrectIndices,
  getQuestionType,
  getSelectedIndices,
  isAnswerCorrect,
  OPTION_LETTERS,
} from '../utils/questionHelpers';
import { formatDateId, formatSeconds } from '../utils/storage';
import {
  containsArabic,
  detectDominantDirection,
  stripRedundantBenarSalahPrompt,
} from '../utils/mathAndText';
import { stripInlineSvgMarkup } from '../utils/svgSanitizer';

interface BattleResultPanelProps {
  code: string;
  title?: string;
  finishedAt?: string;
  myClientId: string;
  winnerClientId: string | null;
  winReason: BattleWinReason | null;
  participants: BattleParticipantSummary[];
  quiz?: GeneratedQuiz;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  backActionLabel?: string;
  onBackAction?: () => void;
}

export function BattleResultPanel({
  code,
  title,
  finishedAt,
  myClientId,
  winnerClientId,
  winReason,
  participants,
  quiz,
  primaryActionLabel,
  onPrimaryAction,
  secondaryActionLabel,
  onSecondaryAction,
  backActionLabel,
  onBackAction,
}: BattleResultPanelProps) {
  const [reviewFilter, setReviewFilter] = useState<'all' | 'incorrect'>('all');

  const me = participants.find((p) => p.clientId === myClientId) || null;
  const opponent = participants.find((p) => p.clientId !== myClientId) || null;
  const winner = winnerClientId
    ? participants.find((p) => p.clientId === winnerClientId) || null
    : null;
  const iWon = Boolean(winner && winner.clientId === myClientId);
  const isDraw = winReason === 'draw';

  const sortedParticipants = [...participants].sort((a, b) => {
    const sDiff = (b.score ?? 0) - (a.score ?? 0);
    if (sDiff !== 0) return sDiff;
    return (a.elapsedSeconds ?? 999999) - (b.elapsedSeconds ?? 999999);
  });

  const verdictTitle = isDraw
    ? 'Hasil Seri Sempurna!'
    : iWon
      ? 'Selamat, Anda Menang Duel 1 vs 1!'
      : `${winner?.name || 'Lawan'} Memenangkan Duel Ini`;

  const verdictReason =
    winReason === 'draw'
      ? 'Kedua peserta memperoleh skor dan kecepatan waktu yang sama persis.'
      : winReason === 'speed'
        ? 'Skor kedua peserta sama — pemenang ditentukan dari waktu penyelesaian paling cepat.'
        : 'Pemenang ditentukan berdasarkan perolehan skor akhir tertinggi.';

  const reviewQuestions = quiz?.questions || [];
  const filteredQuestions = reviewQuestions.filter((q) => {
    if (reviewFilter === 'incorrect') {
      return !isAnswerCorrect(q, me?.answers?.[q.id]);
    }
    return true;
  });

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:py-10">
      {onBackAction && backActionLabel && (
        <div className="mb-4">
          <button
            type="button"
            onClick={onBackAction}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{backActionLabel}</span>
          </button>
        </div>
      )}

      {/* Winner Banner */}
      <section
        className={`rounded-2xl border p-6 sm:p-7 ${
          isDraw
            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
            : iWon
              ? 'border-[var(--success-border)] bg-[var(--success-soft)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
        }`}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <span
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${
                isDraw
                  ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                  : iWon
                    ? 'border-[var(--success)] bg-[var(--success)] text-white'
                    : 'border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-[var(--warning)]'
              }`}
            >
              {isDraw ? (
                <Scale className="h-6 w-6" aria-hidden="true" />
              ) : iWon ? (
                <Trophy className="h-6 w-6" aria-hidden="true" />
              ) : (
                <Award className="h-6 w-6" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Hasil Akhir Tanding 1 vs 1 · {code}
                {finishedAt ? ` · ${formatDateId(finishedAt)}` : ''}
              </p>
              <h1 className="mt-1 text-xl font-bold text-[var(--text-primary)] sm:text-2xl">
                {verdictTitle}
              </h1>
              {title && (
                <p className="mt-1 truncate text-xs font-semibold text-[var(--text-primary)]">
                  <RichContent text={title} inline />
                </p>
              )}
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
                {verdictReason}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {secondaryActionLabel && onSecondaryAction && (
              <button
                type="button"
                onClick={onSecondaryAction}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
              >
                {onBackAction ? (
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <History className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{secondaryActionLabel}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onPrimaryAction}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] whitespace-nowrap"
            >
              <Swords className="h-4 w-4" aria-hidden="true" />
              <span>{primaryActionLabel}</span>
            </button>
          </div>
        </div>
      </section>

      {/* 1 vs 1 Comparison Cards */}
      <section className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {sortedParticipants.map((p, idx) => {
          const isMe = p.clientId === myClientId;
          const isWinnerCard = !isDraw && winner?.clientId === p.clientId;
          return (
            <div
              key={p.clientId}
              className={`rounded-2xl border p-5 ${
                isWinnerCard
                  ? 'border-[var(--success-border)] bg-[var(--bg-surface)] shadow-xs'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[var(--text-secondary)]">
                    #{idx + 1} · {p.role === 'host' ? 'Pembuat Room' : 'Penantang'}
                    {isMe ? ' (Anda)' : ''}
                  </p>
                  <h2 className="mt-0.5 truncate text-lg font-bold text-[var(--text-primary)]">
                    {p.name}
                  </h2>
                </div>
                {isWinnerCard && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--success-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--success)] shrink-0">
                    <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Pemenang</span>
                  </span>
                )}
              </div>

              <div className="mt-4 flex items-baseline justify-between border-t border-[var(--border-hairline)] pt-3.5">
                <div>
                  <p className="text-[11px] text-[var(--text-secondary)]">Skor Akhir</p>
                  <p className="font-mono text-3xl font-bold text-[var(--text-primary)] tabular-nums">
                    {p.score ?? 0}
                    <span className="text-sm font-normal text-[var(--text-muted)]">/100</span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-[var(--text-secondary)]">Waktu Selesai</p>
                  <p className="font-mono text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                    {formatSeconds(p.elapsedSeconds ?? 0)}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
                <span className="font-medium text-[var(--success)]">
                  {p.correctCount ?? 0} benar
                </span>
                <span className="font-medium text-[var(--danger)]">
                  {p.incorrectCount ?? 0} salah
                </span>
                <span className="text-[var(--text-secondary)]">
                  {p.unansweredCount ?? 0} kosong
                </span>
              </div>

              {/* Non-punitive Fairness / Anti-Cheat Summary */}
              {(() => {
                const exitCount = Math.max(0, Number(p.screenExitCount) || 0);
                const copyCount = Math.max(0, Number(p.copyAttemptCount) || 0);
                const totalViolations = exitCount + copyCount;
                return (
                  <div className="mt-3.5 border-t border-[var(--border-hairline)] pt-3">
                    {totalViolations === 0 ? (
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--success)]">
                        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Bermain bersih · 0x indikasi kecurangan</span>
                      </p>
                    ) : (
                      <div>
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--warning)] tabular-nums">
                          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Terdeteksi {totalViolations}x indikasi kecurangan</span>
                        </p>
                        <p className="mt-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {exitCount}x keluar/pindah layar · {copyCount}x percobaan salin soal
                        </p>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </section>

      {/* Summary Honesty Banner Across Both Players */}
      {(() => {
        const anyViolation = sortedParticipants.some((p) => (p.violationCount ?? 0) > 0);
        return (
          <section
            aria-label="Ringkasan kejujuran duel"
            className={`mt-4 flex items-start gap-3 rounded-2xl border p-4 text-xs sm:text-sm ${
              anyViolation
                ? 'border-[var(--warning-border)] bg-[var(--warning-soft)]'
                : 'border-[var(--success-border)] bg-[var(--success-soft)]'
            }`}
          >
            {anyViolation ? (
              <ShieldAlert
                className="mt-0.5 h-4 w-4 text-[var(--warning)] shrink-0"
                aria-hidden="true"
              />
            ) : (
              <ShieldCheck
                className="mt-0.5 h-4 w-4 text-[var(--success)] shrink-0"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 leading-relaxed text-[var(--text-primary)]">
              <p className="font-semibold">
                {anyViolation
                  ? 'Catatan Indikasi Kecurangan Selama Duel'
                  : 'Kedua Peserta Bermain Bersih'}
              </p>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                {sortedParticipants
                  .map((p) => {
                    const exits = p.screenExitCount ?? 0;
                    const copies = p.copyAttemptCount ?? 0;
                    const total = exits + copies;
                    const tag = p.clientId === myClientId ? `${p.name} (Anda)` : p.name;
                    return total > 0
                      ? `${tag}: ${total}x (${exits}x pindah layar, ${copies}x salin)`
                      : `${tag}: 0x bersih`;
                  })
                  .join(' · ')}{' '}
                — Tidak ada hukuman atau pengurangan nilai.
              </p>
            </div>
          </section>
        );
      })()}

      {/* Post-Battle Answer Key & Comparison Review */}
      {reviewQuestions.length > 0 && (
        <section className="mt-8">
          <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-bold text-[var(--text-primary)]">
                Pembahasan &amp; Perbandingan Jawaban
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Bandingkan jawaban Anda dengan lawan dan pelajari pembahasan tiap butir soal.
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1 self-start">
              <button
                type="button"
                onClick={() => setReviewFilter('all')}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  reviewFilter === 'all'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Semua ({reviewQuestions.length})
              </button>
              <button
                type="button"
                onClick={() => setReviewFilter('incorrect')}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  reviewFilter === 'incorrect'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Perlu Dipelajari
              </button>
            </div>
          </div>

          <div className="mt-5 space-y-4">
            {filteredQuestions.map((q) => {
              const qIndex = reviewQuestions.findIndex((item) => item.id === q.id) + 1;
              const myAns = me?.answers?.[q.id];
              const oppAns = opponent?.answers?.[q.id];
              const myRight = isAnswerCorrect(q, myAns);
              const oppRight = isAnswerCorrect(q, oppAns);
              const correctIndices = getCorrectIndices(q);
              const mySelected = getSelectedIndices(q, myAns);

              return (
                <article
                  key={q.id}
                  className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-[var(--text-primary)] tabular-nums">
                      Soal #{qIndex} · <RichContent text={q.conceptTag} inline />
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        myRight ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                      }`}
                    >
                      {myRight ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Anda Benar</span>
                        </>
                      ) : (
                        <>
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Anda Salah / Kosong</span>
                        </>
                      )}
                    </span>
                  </div>

                  {q.passage && (() => {
                    const passageText = stripInlineSvgMarkup(q.passage).cleanText || q.passage;
                    return (
                      <div
                        className={`mt-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5 text-xs sm:text-sm text-[var(--text-primary)] whitespace-pre-line ${
                          containsArabic(passageText) ? 'leading-[1.95]' : 'leading-relaxed'
                        }`}
                      >
                        <RichContent text={passageText} existingDiagramSvg={q.diagramSvg} />
                      </div>
                    );
                  })()}

                  {q.diagramSvg && (
                    <QuestionDiagram svg={q.diagramSvg} caption={q.diagramCaption} />
                  )}

                  {(() => {
                    const rawStem = stripInlineSvgMarkup(q.question).cleanText || q.question;
                    const cleanStem =
                      getQuestionType(q) === 'benar_salah'
                        ? stripRedundantBenarSalahPrompt(rawStem)
                        : rawStem;
                    return (
                      <div
                        dir={detectDominantDirection(cleanStem)}
                        className={`mt-3 text-start text-sm font-semibold text-[var(--text-primary)] sm:text-base ${
                          containsArabic(cleanStem) ? 'leading-[1.9]' : 'leading-relaxed'
                        }`}
                      >
                        <RichContent text={cleanStem} existingDiagramSvg={q.diagramSvg} />
                      </div>
                    );
                  })()}

                  <div className="mt-3 grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3 text-xs sm:grid-cols-3">
                    <div>
                      <span className="text-[var(--text-secondary)]">Jawaban Anda: </span>
                      <span
                        className={`font-mono font-bold ${
                          myRight ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                        }`}
                      >
                        {formatAnswerSummary(q, myAns)}
                      </span>
                    </div>
                    {opponent && (
                      <div>
                        <span className="text-[var(--text-secondary)]">
                          Jawaban {opponent.name}:{' '}
                        </span>
                        <span
                          className={`font-mono font-bold ${
                            oppRight ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                          }`}
                        >
                          {formatAnswerSummary(q, oppAns)}
                        </span>
                      </div>
                    )}
                    <div>
                      <span className="text-[var(--text-secondary)]">Kunci Benar: </span>
                      <span className="font-mono font-bold text-[var(--success)]">
                        {formatCorrectKeySummary(q)}
                      </span>
                    </div>
                  </div>

                  <ul className="mt-3 space-y-1.5 text-xs sm:text-sm">
                    {q.options.map((opt, idx) => {
                      const isKey = correctIndices.includes(idx);
                      const isMine = mySelected.includes(idx);
                      if (!isKey && !isMine) return null;
                      return (
                        <li
                          key={idx}
                          className={`flex items-start gap-2 rounded-lg border px-3 py-2 ${
                            isKey
                              ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--text-primary)]'
                              : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--text-primary)]'
                          }`}
                        >
                          <span className="font-mono font-bold shrink-0">
                            {getQuestionType(q) === 'benar_salah'
                              ? idx === 0
                                ? 'Benar'
                                : 'Salah'
                              : OPTION_LETTERS[idx]}
                            .
                          </span>
                          <span
                            dir={detectDominantDirection(opt)}
                            className={`flex-1 min-w-0 text-start ${
                              containsArabic(opt) ? 'leading-[1.85]' : 'leading-relaxed'
                            }`}
                          >
                            <RichContent text={opt} inline />
                          </span>
                        </li>
                      );
                    })}
                  </ul>

                  {(() => {
                    const expText = stripInlineSvgMarkup(q.explanation).cleanText || q.explanation;
                    return (
                      <div
                        className={`mt-3 border-t border-[var(--border-hairline)] pt-3 text-xs text-[var(--text-secondary)] sm:text-sm whitespace-pre-line ${
                          containsArabic(expText) ? 'leading-[1.95]' : 'leading-relaxed'
                        }`}
                      >
                        <strong className="text-[var(--text-primary)] block mb-1">Pembahasan:</strong>
                        <RichContent text={expText} />
                      </div>
                    );
                  })()}
                </article>
              );
            })}
          </div>
        </section>
      )}
    </main>
  );
}
