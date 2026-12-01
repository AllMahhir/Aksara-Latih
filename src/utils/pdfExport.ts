import { jsPDF } from 'jspdf';
import type { QuizSessionResult } from '../types/quiz';
import { computeConceptStats, computeSessionBreakdown } from './analytics';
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
} from './questionHelpers';
import { formatDateId, formatDifficultyLabel, formatSeconds } from './storage';
import {
  ARABIC_CHAR_REGEX,
  JAVANESE_CHAR_REGEX,
  detectDominantDirection,
  formatTextWithReadableFormulas,
} from './mathAndText';

interface NativePrintWindow extends Window {
  AndroidPrint?: {
    print?: () => void;
    printPage?: () => void;
  };
  Android?: {
    print?: () => void;
    printPage?: () => void;
    openExternal?: (url: string) => void;
  };
  AksaraNative?: {
    print?: (payload?: string) => void;
    openExternal?: (url: string) => void;
  };
  ReactNativeWebView?: {
    postMessage?: (message: string) => void;
  };
}

/**
 * Normalizes common Unicode punctuation and math symbols into standard Latin/ASCII
 * sequences supported cleanly by jsPDF built-in Helvetica fonts.
 */
function sanitizePdfText(input: string): string {
  const readable = formatTextWithReadableFormulas(input || '');
  const converted = readable
    .replace(/\u00a0/g, ' ')
    .replace(/[·•●]/g, '-')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/≠/g, '!=')
    .replace(/≈/g, '~=')
    .replace(/×/g, 'x')
    .replace(/÷/g, '/')
    .replace(/±/g, '+/-')
    .replace(/⁰/g, '^0')
    .replace(/¹/g, '^1')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/⁵/g, '^5')
    .replace(/⁶/g, '^6')
    .replace(/⁷/g, '^7')
    .replace(/⁸/g, '^8')
    .replace(/⁹/g, '^9')
    .replace(/⁺/g, '^+')
    .replace(/⁻/g, '^-')
    .replace(/ⁿ/g, '^n')
    .replace(/ᵢ/g, '_i')
    .replace(/₀/g, '0')
    .replace(/₁/g, '1')
    .replace(/₂/g, '2')
    .replace(/₃/g, '3')
    .replace(/₄/g, '4')
    .replace(/₅/g, '5')
    .replace(/₆/g, '6')
    .replace(/₇/g, '7')
    .replace(/₈/g, '8')
    .replace(/₉/g, '9')
    .replace(/∫/g, 'integral ')
    .replace(/∑/g, 'sigma ')
    .replace(/Δ/g, 'Delta ')
    .replace(/δ/g, 'delta ')
    .replace(/θ/g, 'theta')
    .replace(/λ/g, 'lambda')
    .replace(/α/g, 'alpha')
    .replace(/β/g, 'beta')
    .replace(/γ/g, 'gamma')
    .replace(/μ/g, 'mu')
    .replace(/ρ/g, 'rho')
    .replace(/σ/g, 'sigma')
    .replace(/ω/g, 'omega')
    .replace(/Ω/g, 'Ohm')
    .replace(/φ/g, 'phi')
    .replace(/°/g, ' deg')
    .replace(/√/g, 'akar ')
    .replace(/π/g, 'pi')
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/↔/g, '<->')
    .replace(/⇒/g, '=>')
    .replace(/⇔/g, '<=>')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '');

  return converted;
}

function buildSafeFilename(title: string): string {
  const slug = (title || 'aksara-latih')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `Aksara-Latih-${slug || 'hasil'}.pdf`;
}

export function buildSummaryPlainText(session: QuizSessionResult): string {
  const { quiz, config, answers, elapsedSeconds, score } = session;
  const breakdown = computeSessionBreakdown(session);
  const conceptStats =
    session.conceptStats && session.conceptStats.length > 0
      ? session.conceptStats
      : computeConceptStats(quiz, answers);

  const lines: string[] = [
    '========================================',
    'AKSARA LATIH - RINGKASAN HASIL & PEMBAHASAN',
    '========================================',
    `Judul     : ${quiz.title}`,
    `Topik     : ${config.keyword}`,
    `Kesulitan : ${formatDifficultyLabel(config.difficulty)}`,
    `Tanggal   : ${formatDateId(session.createdAt)}`,
    '----------------------------------------',
    `Skor Akhir: ${score} / 100`,
    `Rincian   : ${breakdown.correctCount} Benar | ${breakdown.incorrectCount} Salah | ${breakdown.unansweredCount} Kosong`,
    `Waktu     : ${formatSeconds(elapsedSeconds)}`,
  ];

  if (session.focusMode === 'fokus') {
    lines.push(
      `Mode Ujian: Mode Fokus (${session.focusExitCount || 0} kali keluar layar)`
    );
  }

  if (conceptStats.length > 0) {
    lines.push('', 'Penguasaan Sub-Konsep:');
    for (const stat of conceptStats) {
      lines.push(`- ${stat.concept}: ${stat.correct}/${stat.total} (${stat.percentage}%)`);
    }
  }

  lines.push('', '========================================', 'KUNCI JAWABAN & PEMBAHASAN', '========================================');

  for (const q of quiz.questions) {
    const qType = getQuestionType(q);
    const userAns = answers[q.id];
    const answered = isQuestionAnswered(q, userAns);
    const correct = isAnswerCorrect(q, userAns);
    const correctIndices = getCorrectIndices(q);
    const selectedIndices = getSelectedIndices(q, userAns);
    const keyText = formatCorrectKeySummary(q);
    const userText = formatAnswerSummary(q, userAns);
    const statusLabel = !answered ? 'Tidak Dijawab' : correct ? 'Benar' : 'Salah';

    lines.push(
      '',
      `Soal ${q.id} [${getQuestionTypeLabel(qType)}] (${q.conceptTag} - ${q.difficultyLabel}) [${statusLabel}]`,
      q.passage ? `Teks: ${formatTextWithReadableFormulas(q.passage)}` : '',
      `Pertanyaan: ${formatTextWithReadableFormulas(q.question)}`,
      ...q.options.map((opt, idx) => {
        const isKey = correctIndices.includes(idx);
        const isPick = selectedIndices.includes(idx);
        const mark =
          isKey && isPick
            ? ' [KUNCI - PILIHAN ANDA]'
            : isKey
              ? ' [KUNCI]'
              : isPick
                ? ' [PILIHAN ANDA]'
                : '';
        const prefix = qType === 'benar_salah' ? '-' : `${formatOptionLabel(q, idx)}.`;
        return `  ${prefix} ${formatTextWithReadableFormulas(opt)}${mark}`;
      }),
      `Jawaban Anda: ${formatTextWithReadableFormulas(userText)} | Kunci: ${formatTextWithReadableFormulas(keyText)}`,
      `Pembahasan: ${formatTextWithReadableFormulas(q.explanation)}`
    );
  }

  return lines.filter((line) => line !== undefined).join('\n');
}

export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below for restricted WebViews / HTTP origins
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function getSafeExternalUrl(): string | null {
  try {
    const href = window.location.href;
    if (/^https?:\/\//i.test(href)) {
      return href;
    }
  } catch {
    // Ignore restricted location access
  }
  return null;
}

export function hasNativeBridgeAvailable(): boolean {
  const win = window as NativePrintWindow;
  return Boolean(
    win.AndroidPrint?.printPage ||
      win.AndroidPrint?.print ||
      win.Android?.printPage ||
      win.Android?.print ||
      win.AksaraNative?.print ||
      win.ReactNativeWebView?.postMessage
  );
}

export function tryOpenExternalViaBridge(url: string): boolean {
  const win = window as NativePrintWindow;
  try {
    if (typeof win.Android?.openExternal === 'function') {
      win.Android.openExternal(url);
      return true;
    }
    if (typeof win.AksaraNative?.openExternal === 'function') {
      win.AksaraNative.openExternal(url);
      return true;
    }
  } catch {
    // Ignore bridge errors
  }
  return false;
}

function hasComplexUnicodeScript(text: string): boolean {
  if (!text) return false;
  if (ARABIC_CHAR_REGEX.test(text) || JAVANESE_CHAR_REGEX.test(text)) {
    return true;
  }
  const readable = formatTextWithReadableFormulas(text);
  // Check if non-Latin-1 characters would be dropped by sanitizePdfText
  return /[^\x09\x0A\x0D\x20-\xFF]/.test(
    readable
      .replace(/[·•●–—“”‘’…≤≥≠≈×÷±⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿᵢ₀₁₂₃₄₅₆₇₈₉∫∑ΔδθλμρσωΩφ°√π→←↔⇒⇔]/g, '')
  );
}

function wrapTextToCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidthPx: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  const splitLongWord = (word: string): string[] => {
    const clusters: string[] = [];
    for (const ch of Array.from(word)) {
      const isCombining = /[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\uA980-\uA983\uA9B3-\uA9C0]/.test(
        ch
      );
      if (isCombining && clusters.length > 0) {
        clusters[clusters.length - 1] += ch;
      } else {
        clusters.push(ch);
      }
    }
    const parts: string[] = [];
    let chunk = '';
    for (const cluster of clusters) {
      const next = chunk + cluster;
      if (chunk && ctx.measureText(next).width > maxWidthPx) {
        parts.push(chunk);
        chunk = cluster;
      } else {
        chunk = next;
      }
    }
    if (chunk) parts.push(chunk);
    return parts;
  };

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidthPx) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = '';
    }

    if (ctx.measureText(word).width <= maxWidthPx) {
      current = word;
    } else {
      const broken = splitLongWord(word);
      if (broken.length > 1) {
        lines.push(...broken.slice(0, -1));
      }
      current = broken[broken.length - 1] || '';
    }
  }

  if (current) {
    lines.push(current);
  }
  return lines;
}

export async function downloadQuizResultPdf(session: QuizSessionResult): Promise<boolean> {
  try {
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise<void>((resolve) => window.setTimeout(resolve, 1600)),
      ]);
    }

    const { quiz, config, answers, elapsedSeconds, score } = session;
    const breakdown = computeSessionBreakdown(session);
    const conceptStats =
      session.conceptStats && session.conceptStats.length > 0
        ? session.conceptStats
        : computeConceptStats(quiz, answers);

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 16;
    const marginTop = 16;
    const marginBottom = 16;
    const contentWidth = pageWidth - marginX * 2;
    let y = marginTop;

    const ensureSpace = (neededMm: number) => {
      if (y + neededMm > pageHeight - marginBottom) {
        doc.addPage();
        y = marginTop;
      }
    };

    const sharedCanvas =
      typeof document !== 'undefined' ? document.createElement('canvas') : null;
    const sharedCtx = sharedCanvas ? sharedCanvas.getContext('2d') : null;
    const PX_PER_MM = 11.5;

    const drawUnicodeParagraphViaCanvas = (
      rawPara: string,
      x: number,
      maxWidthMm: number,
      fontSizePt: number,
      minLineHeightMm: number,
      fontStyle: 'normal' | 'bold' | 'italic',
      color: [number, number, number]
    ): boolean => {
      if (!sharedCanvas || !sharedCtx) return false;
      const readablePara = formatTextWithReadableFormulas(rawPara);
      if (!readablePara.trim()) return true;

      const hasArabic = ARABIC_CHAR_REGEX.test(readablePara);
      const hasJavanese = JAVANESE_CHAR_REGEX.test(readablePara);
      const canvasWidthPx = Math.max(180, Math.round(maxWidthMm * PX_PER_MM));
      const padX = 6;
      const usableWidthPx = Math.max(80, canvasWidthPx - padX * 2);

      // Slightly enlarge Arabic/Javanese inside PDF so diacritics stay crisp
      const effectivePt = hasArabic
        ? fontSizePt * 1.18
        : hasJavanese
          ? fontSizePt * 1.12
          : fontSizePt;
      const fontSizePx = effectivePt * (25.4 / 72) * PX_PER_MM;

      const fontFamily = hasJavanese
        ? '"Noto Sans Javanese", "Javanese Text", "Plus Jakarta Sans", sans-serif'
        : hasArabic
          ? '"Noto Naskh Arabic", "Amiri", "Plus Jakarta Sans", "Geeza Pro", Tahoma, serif'
          : '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
      const fontWeight = fontStyle === 'bold' ? '700' : '500';
      const italicPrefix = fontStyle === 'italic' ? 'italic ' : '';
      const canvasFont = `${italicPrefix}${fontWeight} ${fontSizePx.toFixed(1)}px ${fontFamily}`;

      sharedCtx.font = canvasFont;
      const wrappedLines = wrapTextToCanvasLines(sharedCtx, readablePara, usableWidthPx);
      if (wrappedLines.length === 0) return true;

      const padTopPx = Math.round(fontSizePx * (hasArabic ? 0.5 : 0.36));
      const padBottomPx = Math.round(fontSizePx * (hasArabic ? 0.45 : 0.34));
      const baselineOffsetPx = padTopPx + fontSizePx * 0.98;
      const lineCanvasHeightPx = Math.ceil(baselineOffsetPx + padBottomPx);
      const renderedHeightMm = lineCanvasHeightPx / PX_PER_MM;
      const stepY = Math.max(
        minLineHeightMm,
        renderedHeightMm * (hasArabic ? 0.94 : 0.92)
      );
      const topBaselineOffsetMm = baselineOffsetPx / PX_PER_MM;

      const paraBaseDir = detectDominantDirection(readablePara);
      const colorCss = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;

      for (const line of wrappedLines) {
        ensureSpace(stepY + 1.5);
        sharedCanvas.width = canvasWidthPx;
        sharedCanvas.height = lineCanvasHeightPx;

        sharedCtx.clearRect(0, 0, canvasWidthPx, lineCanvasHeightPx);
        sharedCtx.font = canvasFont;
        sharedCtx.fillStyle = colorCss;
        sharedCtx.textBaseline = 'alphabetic';

        const lineDir = hasArabic ? paraBaseDir : 'ltr';
        sharedCtx.direction = lineDir;
        sharedCtx.textAlign = lineDir === 'rtl' ? 'right' : 'left';
        const drawX = lineDir === 'rtl' ? canvasWidthPx - padX : padX;
        sharedCtx.fillText(line, drawX, baselineOffsetPx);

        const pngData = sharedCanvas.toDataURL('image/png');
        const imgTopY = Math.max(marginTop - 3, y - topBaselineOffsetMm);
        doc.addImage(pngData, 'PNG', x, imgTopY, maxWidthMm, renderedHeightMm);
        y += stepY;
      }

      return true;
    };

    const writeWrappedLines = (
      text: string,
      x: number,
      maxWidth: number,
      fontSize: number,
      lineHeightMm: number,
      fontStyle: 'normal' | 'bold' | 'italic' = 'normal',
      color: [number, number, number] = [30, 41, 59]
    ) => {
      const rawParagraphs = (text || '').split(/\r?\n/);
      for (let i = 0; i < rawParagraphs.length; i++) {
        const rawPara = rawParagraphs[i] || '';
        if (!rawPara.trim()) {
          y += lineHeightMm * 0.6;
          continue;
        }

        if (hasComplexUnicodeScript(rawPara)) {
          const rendered = drawUnicodeParagraphViaCanvas(
            rawPara,
            x,
            maxWidth,
            fontSize,
            lineHeightMm,
            fontStyle,
            color
          );
          if (rendered) {
            continue;
          }
        }

        doc.setFont('helvetica', fontStyle);
        doc.setFontSize(fontSize);
        doc.setTextColor(color[0], color[1], color[2]);

        let para = sanitizePdfText(rawPara);
        if (!para.trim() && rawPara.trim()) {
          para = '[Teks aksara khusus - lihat Tampilan Baca Rapi]';
        }
        const lines: string[] = doc.splitTextToSize(para, maxWidth);
        for (const line of lines) {
          ensureSpace(lineHeightMm + 1);
          doc.text(line, x, y);
          y += lineHeightMm;
        }
      }
    };

    // Top Header
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(29, 78, 216);
    doc.text('AKSARA LATIH - HASIL & PEMBAHASAN LENGKAP', marginX, y);
    y += 6;

    writeWrappedLines(quiz.title, marginX, contentWidth, 16, 6.8, 'bold', [15, 23, 42]);
    y += 1;

    const metaLine = `${config.keyword} | Tingkat: ${formatDifficultyLabel(
      config.difficulty
    )} | ${formatDateId(session.createdAt)}`;
    writeWrappedLines(metaLine, marginX, contentWidth, 9.5, 4.5, 'normal', [71, 85, 105]);
    y += 2;

    if (quiz.topicSummary) {
      writeWrappedLines(quiz.topicSummary, marginX, contentWidth, 9.5, 4.5, 'normal', [71, 85, 105]);
      y += 2;
    }

    // Summary Scorecard Box
    ensureSpace(24);
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(marginX, y, contentWidth, 18, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`Skor Akhir: ${score} / 100`, marginX + 4, y + 7);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Benar: ${breakdown.correctCount}   |   Salah: ${breakdown.incorrectCount}   |   Kosong: ${breakdown.unansweredCount}   |   Waktu: ${formatSeconds(elapsedSeconds)}`,
      marginX + 4,
      y + 13.5
    );
    y += 24;

    // Sub-Concept Breakdown
    if (conceptStats.length > 0) {
      ensureSpace(16);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text('Pemetaan Penguasaan Sub-Konsep:', marginX, y);
      y += 5;

      for (const item of conceptStats) {
        writeWrappedLines(
          `- ${item.concept}: ${item.correct}/${item.total} tepat (${item.percentage}%)`,
          marginX + 2,
          contentWidth - 4,
          9.5,
          4.6,
          'normal',
          [51, 65, 85]
        );
      }
      y += 4;
    }

    // Divider
    ensureSpace(8);
    doc.setDrawColor(203, 213, 225);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 7;

    // Questions + Keys + Explanations
    for (const q of quiz.questions) {
      const qType = getQuestionType(q);
      const userAns = answers[q.id];
      const answered = isQuestionAnswered(q, userAns);
      const isCorrect = isAnswerCorrect(q, userAns);
      const correctIndices = getCorrectIndices(q);
      const selectedIndices = getSelectedIndices(q, userAns);
      const keyText = formatCorrectKeySummary(q);
      const userText = formatAnswerSummary(q, userAns);

      const statusText = !answered
        ? `Tidak Dijawab (Kunci: ${keyText})`
        : isCorrect
          ? `Jawaban Benar (${keyText})`
          : `Jawaban Salah - Pilihan Anda: ${userText} | Kunci: ${keyText}`;

      ensureSpace(24);
      writeWrappedLines(
        `Soal ${q.id} (${getQuestionTypeLabel(qType)}) | ${q.conceptTag} | Tingkat ${q.difficultyLabel}`,
        marginX,
        contentWidth,
        10.5,
        4.8,
        'bold',
        [15, 23, 42]
      );

      const statusColor: [number, number, number] = isCorrect
        ? [4, 120, 87]
        : !answered
          ? [71, 85, 105]
          : [185, 28, 28];
      writeWrappedLines(statusText, marginX, contentWidth, 9.2, 4.8, 'bold', statusColor);
      y += 0.8;

      if (q.passage) {
        writeWrappedLines(
          `[Teks Bacaan]\n${q.passage}`,
          marginX + 2,
          contentWidth - 4,
          9.2,
          4.5,
          'italic',
          [51, 65, 85]
        );
        y += 2;
      }

      writeWrappedLines(q.question, marginX, contentWidth, 10, 4.9, 'bold', [15, 23, 42]);
      y += 1.5;

      q.options.forEach((opt, idx) => {
        const isKey = correctIndices.includes(idx);
        const isPick = selectedIndices.includes(idx);
        let marker = '';
        let color: [number, number, number] = [51, 65, 85];
        let style: 'normal' | 'bold' = 'normal';

        if (isKey && isPick) {
          marker = ' [KUNCI - PILIHAN ANDA]';
          color = [4, 120, 87];
          style = 'bold';
        } else if (isKey) {
          marker = ' [KUNCI]';
          color = [4, 120, 87];
          style = 'bold';
        } else if (isPick) {
          marker = ' [PILIHAN ANDA]';
          color = [185, 28, 28];
          style = 'bold';
        }

        const label = qType === 'benar_salah' ? opt : `${formatOptionLabel(q, idx)}. ${opt}`;
        writeWrappedLines(
          `${label}${marker}`,
          marginX + 3,
          contentWidth - 3,
          9.5,
          4.6,
          style,
          color
        );
      });

      y += 1.5;
      writeWrappedLines(
        `Pembahasan Lengkap (Kunci ${keyText}):`,
        marginX + 2,
        contentWidth - 2,
        9.3,
        4.5,
        'bold',
        [29, 78, 216]
      );
      writeWrappedLines(
        q.explanation,
        marginX + 2,
        contentWidth - 2,
        9.3,
        4.5,
        'normal',
        [30, 41, 59]
      );

      y += 4;
      ensureSpace(4);
      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, y, pageWidth - marginX, y);
      y += 6;
    }

    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text('Aksara Latih', marginX, pageHeight - 8);
      doc.text(
        `Halaman ${i} dari ${totalPages}`,
        pageWidth - marginX,
        pageHeight - 8,
        { align: 'right' }
      );
    }

    doc.save(buildSafeFilename(quiz.title));
    return true;
  } catch {
    return false;
  }
}

export type SafePrintResult = 'bridge' | 'print' | 'unsupported';

/**
 * Safely invokes native Android/RN print bridge (if available) or `window.print()`
 * inside try...catch without using `window.open()`.
 * Detects WebView / sandbox environments where `window.print()` is a no-op or blocked.
 */
export function attemptSafePrint(session: QuizSessionResult): SafePrintResult {
  const win = window as NativePrintWindow;

  // 1. Check native WebView JS bridges first
  try {
    if (typeof win.AndroidPrint?.printPage === 'function') {
      win.AndroidPrint.printPage();
      return 'bridge';
    }
    if (typeof win.AndroidPrint?.print === 'function') {
      win.AndroidPrint.print();
      return 'bridge';
    }
    if (typeof win.Android?.printPage === 'function') {
      win.Android.printPage();
      return 'bridge';
    }
    if (typeof win.Android?.print === 'function') {
      win.Android.print();
      return 'bridge';
    }
    if (typeof win.AksaraNative?.print === 'function') {
      win.AksaraNative.print(
        JSON.stringify({ title: session.quiz.title, score: session.score })
      );
      return 'bridge';
    }
    if (typeof win.ReactNativeWebView?.postMessage === 'function') {
      win.ReactNativeWebView.postMessage(
        JSON.stringify({ type: 'PRINT_QUIZ_RESULT', title: session.quiz.title })
      );
      return 'bridge';
    }
  } catch {
    // Continue to safe window.print() check
  }

  // 2. Detect bare Android WebView ("wv" token) where window.print() is often missing/no-op
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isBareAndroidWebView = /\bwv\b/i.test(ua);

  let beforePrintFired = false;
  const handleBeforePrint = () => {
    beforePrintFired = true;
  };

  if (typeof window.print === 'function' && !isBareAndroidWebView) {
    window.addEventListener('beforeprint', handleBeforePrint);
    try {
      window.print();
    } catch {
      beforePrintFired = false;
    } finally {
      window.removeEventListener('beforeprint', handleBeforePrint);
    }
  }

  return beforePrintFired ? 'print' : 'unsupported';
}
