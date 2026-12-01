import { useEffect, useMemo } from 'react';
import { ArrowRight, BookOpen, CheckCircle2, Sigma, X } from 'lucide-react';
import { RichContent } from './RichContent';
import type { StudyGuideSummary } from '../types/quiz';
import { containsArabic, detectDominantDirection } from '../utils/mathAndText';

interface StudyGuideModalProps {
  title: string;
  studyGuide: StudyGuideSummary;
  onClose: () => void;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
  subtitleNote?: string;
}

interface ParsedSummaryLine {
  kind: 'heading' | 'bullet' | 'paragraph';
  text: string;
}

function stripMarkdownBoldOutsideMath(text: string): string {
  const parts = text.split(/(\$\$[\s\S]*?\$\$|\$(?:[^$\n]|\n(?!\s*\n))+?\$)/g);
  return parts
    .map((part, idx) => (idx % 2 === 1 ? part : part.replace(/\*\*/g, '')))
    .join('');
}

function parseStructuredSummary(overview: string): ParsedSummaryLine[] {
  const lines = overview
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return lines.map((line) => {
    const cleanBoldHeading = line.replace(/^#{1,4}\s*/, '');
    if (/^#{1,4}\s+/.test(line)) {
      return { kind: 'heading', text: stripMarkdownBoldOutsideMath(cleanBoldHeading).trim() };
    }
    if (/^\*\*[^*]{3,90}\*\*:?$/.test(line)) {
      return {
        kind: 'heading',
        text: stripMarkdownBoldOutsideMath(line).replace(/:$/, '').trim(),
      };
    }
    if (/^[-*•]\s+/.test(line)) {
      return {
        kind: 'bullet',
        text: stripMarkdownBoldOutsideMath(line.replace(/^[-*•]\s+/, '')).trim(),
      };
    }
    if (/^(?:\d+|[\u0660-\u0669]+)\.\s+/.test(line) && line.length <= 95 && !/[.،؛؟]$/.test(line)) {
      return { kind: 'heading', text: stripMarkdownBoldOutsideMath(line).trim() };
    }
    return { kind: 'paragraph', text: stripMarkdownBoldOutsideMath(line) };
  });
}

export function StudyGuideModal({
  title,
  studyGuide,
  onClose,
  primaryActionLabel,
  onPrimaryAction,
  subtitleNote = 'Ringkasan ini hanya ditampilkan sebelum ujian dimulai agar latihan tetap objektif.',
}: StudyGuideModalProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const hasFormulas = studyGuide.formulas.length > 0;
  const parsedLines = useMemo(
    () => (studyGuide.overview ? parseStructuredSummary(studyGuide.overview) : []),
    [studyGuide.overview]
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="study-guide-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-[2px] sm:items-center sm:p-4 no-print"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl sm:rounded-2xl"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-4 sm:px-6">
          <div className="min-w-0 flex-1">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {hasFormulas ? 'Ringkasan Materi & Rumus Singkat' : 'Ringkasan Materi Lengkap'}
              </span>
            </div>
            <h2
              id="study-guide-modal-title"
              dir={detectDominantDirection(title)}
              className="mt-2 text-start text-base font-bold leading-relaxed text-[var(--text-primary)] sm:text-lg"
            >
              <RichContent text={title} inline />
            </h2>
            <p className="mt-0.5 text-xs font-normal text-[var(--text-secondary)]">
              {subtitleNote}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup ringkasan materi"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5 sm:px-6 sm:py-5">
          {(parsedLines.length > 0 || studyGuide.keyPoints.length > 0) && (
            <section aria-label="Ringkasan materi lengkap">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Ringkasan Materi
              </h3>
              <div className="mt-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4 space-y-3">
                {parsedLines.map((item, idx) => {
                  const lineDir = detectDominantDirection(item.text);
                  const lineHasArabic = containsArabic(item.text);

                  if (item.kind === 'heading') {
                    return (
                      <h4
                        key={`line-${idx}`}
                        dir={lineDir}
                        className={`pt-2 first:pt-0 text-start text-sm font-bold text-[var(--text-primary)] ${
                          lineHasArabic ? 'leading-[1.9] border-b border-[var(--border-hairline)]/60 pb-1.5' : 'leading-relaxed'
                        }`}
                      >
                        <RichContent text={item.text} inline forcedDir={lineDir} />
                      </h4>
                    );
                  }
                  if (item.kind === 'bullet') {
                    return (
                      <div
                        key={`line-${idx}`}
                        dir={lineDir}
                        className={`flex items-start gap-2.5 text-sm font-normal text-[var(--text-primary)] ${
                          lineDir === 'rtl' ? 'pr-1' : 'pl-1'
                        } ${lineHasArabic ? 'leading-[1.95]' : 'leading-relaxed'}`}
                      >
                        <CheckCircle2
                          className="mt-1.5 h-3.5 w-3.5 text-[var(--accent-text)] shrink-0"
                          aria-hidden="true"
                        />
                        <RichContent
                          text={item.text}
                          inline
                          forcedDir={lineDir}
                          className="flex-1 min-w-0 text-start"
                        />
                      </div>
                    );
                  }
                  return (
                    <div
                      key={`line-${idx}`}
                      dir={lineDir}
                      className={`text-start text-sm font-normal text-[var(--text-primary)] ${
                        lineHasArabic ? 'leading-[1.95]' : 'leading-[1.75]'
                      }`}
                    >
                      <RichContent text={item.text} forcedDir={lineDir} />
                    </div>
                  );
                })}

                {studyGuide.keyPoints.length > 0 && (
                  <div
                    className={
                      parsedLines.length > 0
                        ? 'border-t border-[var(--border-hairline)] pt-3 space-y-2.5'
                        : 'space-y-2.5'
                    }
                  >
                    {parsedLines.length > 0 && (
                      <p className="text-xs font-semibold text-[var(--text-secondary)]">
                        Rangkuman Poin Inti:
                      </p>
                    )}
                    <ul className="space-y-2.5">
                      {studyGuide.keyPoints.map((point, idx) => {
                        const pointDir = detectDominantDirection(point);
                        const pointHasArabic = containsArabic(point);
                        return (
                          <li
                            key={`kp-${idx}`}
                            dir={pointDir}
                            className={`flex items-start gap-2.5 text-sm font-normal text-[var(--text-primary)] ${
                              pointHasArabic ? 'leading-[1.95]' : 'leading-relaxed'
                            }`}
                          >
                            <CheckCircle2
                              className="mt-1.5 h-3.5 w-3.5 text-[var(--accent-text)] shrink-0"
                              aria-hidden="true"
                            />
                            <RichContent
                              text={point}
                              inline
                              forcedDir={pointDir}
                              className="flex-1 min-w-0 text-start"
                            />
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </section>
          )}

          {hasFormulas && (
            <section aria-label="Rumus dan persamaan terkait">
              <div className="flex items-center gap-1.5">
                <Sigma className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Rumus Terkait
                </h3>
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {studyGuide.formulas.map((item, idx) => {
                  const labelDir = detectDominantDirection(item.label);
                  const formulaDir = detectDominantDirection(item.formula);
                  const noteDir = item.note ? detectDominantDirection(item.note) : 'ltr';
                  return (
                    <div
                      key={idx}
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5"
                    >
                      <p
                        dir={labelDir}
                        className="text-start text-xs font-semibold leading-relaxed text-[var(--text-primary)]"
                      >
                        <RichContent text={item.label} inline forcedDir={labelDir} />
                      </p>
                      <div
                        dir={formulaDir}
                        className="mt-1.5 rounded-lg border border-[var(--accent-border)]/40 bg-[var(--bg-surface)] px-3 py-2 text-start text-sm font-semibold leading-relaxed text-[var(--accent-text)] overflow-x-auto break-words"
                      >
                        <RichContent text={item.formula} inline forcedDir={formulaDir} />
                      </div>
                      {item.note && (
                        <div
                          dir={noteDir}
                          className="mt-1.5 text-start text-xs font-normal leading-relaxed text-[var(--text-secondary)]"
                        >
                          <RichContent text={item.note} inline forcedDir={noteDir} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col-reverse gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3.5 pb-safe sm:flex-row sm:items-center sm:justify-end sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
          >
            Tutup
          </button>
          {onPrimaryAction && primaryActionLabel && (
            <button
              type="button"
              onClick={onPrimaryAction}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95"
            >
              <span>{primaryActionLabel}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
