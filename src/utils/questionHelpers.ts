import type {
  GeneratedQuiz,
  QuestionItem,
  QuestionType,
  QuizAnswerValue,
  QuizConfig,
  QuizSessionResult,
  StagedExamPackage,
} from '../types/quiz.ts';

export const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

export function getQuestionType(question: QuestionItem): QuestionType {
  if (question.questionType === 'pg_kompleks') return 'pg_kompleks';
  if (question.questionType === 'benar_salah') return 'benar_salah';
  return 'pg_tunggal';
}

export function getQuestionTypeLabel(type: QuestionType): string {
  switch (type) {
    case 'pg_kompleks':
      return 'PG Kompleks';
    case 'benar_salah':
      return 'Benar / Salah';
    default:
      return 'Pilihan Ganda A–E';
  }
}

export function getCorrectIndices(question: QuestionItem): number[] {
  const type = getQuestionType(question);
  if (type === 'pg_kompleks') {
    const raw =
      Array.isArray(question.correctIndices) && question.correctIndices.length > 0
        ? question.correctIndices
        : [question.correctIndex];
    const maxOpt = Math.max(1, question.options.length - 1);
    const cleaned = Array.from(
      new Set(
        raw
          .map((n) => Math.round(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= 0 && n <= maxOpt)
      )
    ).sort((a, b) => a - b);
    return cleaned.length > 0 ? cleaned : [Math.max(0, Math.min(maxOpt, question.correctIndex || 0))];
  }
  const safeMax = type === 'benar_salah' ? 1 : Math.max(0, question.options.length - 1);
  return [Math.max(0, Math.min(safeMax, Math.round(Number(question.correctIndex) || 0)))];
}

export function getSelectedIndices(
  question: QuestionItem,
  answer: QuizAnswerValue | undefined
): number[] {
  const type = getQuestionType(question);
  if (type === 'pg_kompleks') {
    if (Array.isArray(answer)) {
      return Array.from(
        new Set(answer.filter((n) => typeof n === 'number' && Number.isFinite(n)))
      ).sort((a, b) => a - b);
    }
    if (typeof answer === 'number' && Number.isFinite(answer)) {
      return [answer];
    }
    return [];
  }

  if (typeof answer === 'number' && Number.isFinite(answer)) {
    return [answer];
  }
  if (Array.isArray(answer) && answer.length > 0 && typeof answer[0] === 'number') {
    return [answer[0]];
  }
  return [];
}

export function isQuestionAnswered(
  question: QuestionItem,
  answer: QuizAnswerValue | undefined
): boolean {
  return getSelectedIndices(question, answer).length > 0;
}

export function isAnswerCorrect(
  question: QuestionItem,
  answer: QuizAnswerValue | undefined
): boolean {
  const selected = getSelectedIndices(question, answer);
  if (selected.length === 0) return false;
  const correct = getCorrectIndices(question);
  if (selected.length !== correct.length) return false;
  return selected.every((val, idx) => val === correct[idx]);
}

export function formatOptionLabel(question: QuestionItem, optionIndex: number): string {
  const type = getQuestionType(question);
  if (type === 'benar_salah') {
    return optionIndex === 0 ? 'Benar' : 'Salah';
  }
  return OPTION_LETTERS[optionIndex] || String(optionIndex + 1);
}

export function formatAnswerSummary(
  question: QuestionItem,
  answer: QuizAnswerValue | undefined
): string {
  const selected = getSelectedIndices(question, answer);
  if (selected.length === 0) return '-';
  return selected.map((idx) => formatOptionLabel(question, idx)).join(', ');
}

export function formatCorrectKeySummary(question: QuestionItem): string {
  const correct = getCorrectIndices(question);
  return correct.map((idx) => formatOptionLabel(question, idx)).join(', ');
}

const KNOWN_SUBJECTS_PATTERN =
  'Matematika(?:\\s+(?:Peminatan|Wajib|Lanjut|Tingkat Lanjut))?|Koding dan Kecerdasan Artifisial(?:\\s*\\(KKA\\))?|KKA|Informatika|Ekonomi|Akuntansi|Fisika|Kimia|Biologi|Sejarah(?:\\s+Indonesia)?|Geografi|Sosiologi|Pendidikan Pancasila|PPKn|PKn|Bahasa Indonesia|Bahasa Inggris|Bahasa Arab|Bahasa Jawa|Pendidikan Agama Islam|PAI|IPA|IPS|Seni Budaya|PJOK|Prakarya(?: dan Kewirausahaan)?|PKWU';

export function formatShortQuizName(title: string, fallbackKeyword?: string): string {
  let raw = (title || '').replace(/\s+/g, ' ').trim();
  if (!raw && fallbackKeyword) {
    raw = fallbackKeyword.replace(/\s+/g, ' ').trim();
  }
  if (!raw) return 'Paket Soal';

  // Condense common Indonesian curriculum & exam boilerplate
  raw = raw
    .replace(/Koding\s+(?:dan|&)\s+Kecerdasan\s+Artifisial\s*\(?KKA\)?/gi, 'KKA')
    .replace(/Prakarya\s+(?:dan|&)\s+Kewirausahaan/gi, 'PKWU')
    .replace(/Asesmen\s+Sumatif\s+Akhir\s+Semester/gi, 'ASAS')
    .replace(/Asesmen\s+Sumatif\s+Tengah\s+Semester/gi, 'ASTS')
    .replace(/Penilaian\s+Akhir\s+Semester/gi, 'PAS')
    .replace(/Penilaian\s+Tengah\s+Semester/gi, 'PTS')
    .replace(/\bAsas\b/g, 'ASAS');

  // Remove verbose leading packaging prefixes (may stack, run up to 2 passes)
  const prefixRegex =
    /^(?:paket\s+soal\s+latihan|paket\s+latihan\s+soal|paket\s+soal|paket\s+latihan|soal\s+latihan|latihan\s+soal|evaluasi\s+komprehensif|evaluasi\s+materi|evaluasi\s+bab|uji\s+kompetensi|ulangan\s+harian|kuis\s+latihan|simulasi\s+ujian|persiapan\s+ujian|latihan|evaluasi|simulasi)\s+/i;
  raw = raw.replace(prefixRegex, '').replace(prefixRegex, '').trim();

  // Strip noisy grade/semester/school-level tags if substantial content remains
  const strippedGrade = raw
    .replace(/\bKelas\s+(?:X{1,3}I{0,3}|[1-9]|1[0-2])\b/gi, '')
    .replace(/\bSemester\s+(?:Gasal|Ganjil|Genap)\b/gi, '')
    .replace(/\b(?:SMA|SMK|SMP|MA|MTs|Kurikulum Merdeka)\b/gi, '')
    .replace(/\s*([:\-|])\s*(?=$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (strippedGrade.length >= 4) {
    raw = strippedGrade;
  }

  // Handle explicit "Left: Right" or "Left - Right"
  const colonMatch = raw.match(/^([^:\-|]+?)\s*[:|\-–—]\s*(.+)$/);
  if (colonMatch) {
    let left = colonMatch[1].trim();
    let right = colonMatch[2].trim();

    // Flip if exam tag precedes subject on the left (e.g. "ASAS 1 KKA" -> "KKA - ASAS 1")
    const leftExamMatch = left.match(
      /^(ASAS(?:\s+\d+)?|ASTS(?:\s+\d+)?|PAS(?:\s+\d+)?|PTS(?:\s+\d+)?|UAS(?:\s+\d+)?|UTS(?:\s+\d+)?)\s+(.+)$/i
    );
    if (leftExamMatch) {
      left = leftExamMatch[2].trim();
    }

    right = right
      .replace(/\s+(?:hingga|sampai(?:\s+dengan)?|s\.d\.)\s+/gi, ' & ')
      .replace(/^(?:Bab|Materi|Topik)\s+/i, '')
      .trim();

    raw = `${left} - ${right}`;
  } else {
    // Flip "<ExamTag> <Subject/Topic>" -> "<Subject> - <ExamTag>"
    const examFirstMatch = raw.match(
      /^(ASAS(?:\s+\d+)?|ASTS(?:\s+\d+)?|PAS(?:\s+\d+)?|PTS(?:\s+\d+)?|UAS(?:\s+\d+)?|UTS(?:\s+\d+)?|Ujian\s+Harian|Bab\s+\d+)\s+(.+)$/i
    );
    if (examFirstMatch) {
      raw = `${examFirstMatch[2].trim()} - ${examFirstMatch[1].trim()}`;
    } else {
      // Split "<KnownSubject> <Topic>" -> "<KnownSubject> - <Topic>"
      const subjRegex = new RegExp(`^(${KNOWN_SUBJECTS_PATTERN})\\s+(.+)$`, 'i');
      const subjMatch = raw.match(subjRegex);
      if (subjMatch) {
        const subject = subjMatch[1].trim();
        const topic = subjMatch[2].replace(/^(?:tentang|materi|bab)\s+/i, '').trim();
        if (topic) {
          raw = `${subject} - ${topic}`;
        }
      }
    }
  }

  raw = raw
    .replace(/\s*-\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[-\s:]+|[-\s:]+$/g, '')
    .trim();

  if (raw.length > 50) {
    const sliced = raw.slice(0, 49);
    const lastSpace = sliced.lastIndexOf(' ');
    raw = `${(lastSpace > 24 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
  }

  return raw || 'Paket Soal';
}

export type FocusedDrillMode = 'incorrect' | 'flagged';

export function buildFocusedDrillPackage(
  session: QuizSessionResult,
  mode: FocusedDrillMode
): { quiz: GeneratedQuiz; config: QuizConfig } | null {
  const flaggedSet = new Set(session.flagged || []);
  const matching = session.quiz.questions.filter((q) => {
    if (mode === 'flagged') {
      return flaggedSet.has(q.id);
    }
    return !isAnswerCorrect(q, session.answers[q.id]);
  });

  if (matching.length === 0) {
    return null;
  }

  const renumbered: QuestionItem[] = matching.map((q, idx) => ({
    ...q,
    id: idx + 1,
  }));

  const cleanBaseTitle = (session.quiz.title || 'Paket Latihan')
    .replace(/^(?:Perbaikan Soal Salah|Latih Soal Ditandai):\s*/i, '')
    .trim();

  const prefix = mode === 'flagged' ? 'Latih Soal Ditandai' : 'Perbaikan Soal Salah';
  const originalCount = Math.max(1, session.quiz.questions.length);
  const nextDuration =
    session.config.durationMinutes <= 0
      ? 0
      : Math.max(
          3,
          Math.ceil((session.config.durationMinutes * renumbered.length) / originalCount)
        );

  const quiz: GeneratedQuiz = {
    title: `${prefix}: ${cleanBaseTitle}`.slice(0, 140),
    topicSummary:
      mode === 'flagged'
        ? `Latihan terarah untuk ${renumbered.length} soal yang sebelumnya Anda tandai dari "${cleanBaseTitle}".`
        : `Latihan perbaikan tanpa kuota AI untuk ${renumbered.length} soal yang sebelumnya belum tepat dari "${cleanBaseTitle}".`,
    ...(session.quiz.studyGuide ? { studyGuide: session.quiz.studyGuide } : {}),
    questions: renumbered,
  };

  const config: QuizConfig = {
    ...session.config,
    questionCount: renumbered.length,
    durationMinutes: nextDuration,
    allowComplexMcq: renumbered.some((q) => getQuestionType(q) === 'pg_kompleks'),
    allowTrueFalse: renumbered.some((q) => getQuestionType(q) === 'benar_salah'),
  };

  return { quiz, config };
}

export interface AvoidQuestionSignature {
  question: string;
  answer: string;
  conceptTag: string;
}

function getSignatureTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
}

function computeTopicMatchScore(
  config: QuizConfig,
  candidateConfig?: QuizConfig,
  candidateTitle?: string
): number {
  let score = 0;
  const targetKw = (config.keyword || '').trim().toLowerCase();
  const candKw = (candidateConfig?.keyword || '').trim().toLowerCase();
  const candTitle = (candidateTitle || '').trim().toLowerCase();

  if (targetKw && candKw) {
    if (targetKw === candKw) {
      score += 5;
    } else {
      const targetToks = getSignatureTokens(targetKw);
      const candToks = getSignatureTokens(`${candKw} ${candTitle}`);
      for (const t of targetToks) {
        if (candToks.has(t)) score += 1.5;
      }
    }
  } else if (targetKw && candTitle) {
    const targetToks = getSignatureTokens(targetKw);
    const titleToks = getSignatureTokens(candTitle);
    for (const t of targetToks) {
      if (titleToks.has(t)) score += 1.2;
    }
  }

  const targetFiles = new Set(
    (config.blueprintFileNames || []).map((f) => f.trim().toLowerCase()).filter(Boolean)
  );
  const candFiles = (candidateConfig?.blueprintFileNames || [])
    .map((f) => f.trim().toLowerCase())
    .filter(Boolean);
  for (const f of candFiles) {
    if (targetFiles.has(f)) score += 4;
  }

  const targetBp = (config.blueprintText || '').trim().slice(0, 120).toLowerCase();
  const candBp = (candidateConfig?.blueprintText || '').trim().slice(0, 120).toLowerCase();
  if (targetBp && candBp && targetBp === candBp) {
    score += 4;
  }

  return score;
}

function questionToAvoidSignature(q: QuestionItem): AvoidQuestionSignature | null {
  const stem = String(q.question || '').trim().replace(/\s+/g, ' ').slice(0, 180);
  if (!stem) return null;

  const qType = getQuestionType(q);
  let answer = '';
  if (qType === 'benar_salah') {
    answer = q.correctIndex === 1 ? 'Salah' : 'Benar';
  } else {
    const indices = getCorrectIndices(q);
    answer = indices
      .map((i) => String(q.options?.[i] || '').trim())
      .filter(Boolean)
      .join(' | ')
      .slice(0, 100);
  }

  const conceptTag = String(q.conceptTag || q.chapterTag || '').trim().slice(0, 60);
  return {
    question: stem,
    answer,
    conceptTag,
  };
}

export function collectAvoidQuestionSignatures(
  config: QuizConfig,
  history: QuizSessionResult[],
  stagedExams: StagedExamPackage[],
  maxItems = 45
): AvoidQuestionSignature[] {
  interface RankedSource {
    score: number;
    timestamp: number;
    questions: QuestionItem[];
  }

  const sources: RankedSource[] = [];
  for (const item of stagedExams) {
    if (!item?.quiz?.questions?.length) continue;
    sources.push({
      score: computeTopicMatchScore(config, item.config, item.quiz.title),
      timestamp: Date.parse(item.createdAt || '') || 0,
      questions: item.quiz.questions,
    });
  }
  for (const h of history) {
    if (!h?.quiz?.questions?.length) continue;
    sources.push({
      score: computeTopicMatchScore(config, h.config, h.quiz.title),
      timestamp: Date.parse(h.createdAt || '') || 0,
      questions: h.quiz.questions,
    });
  }

  sources.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.timestamp - a.timestamp;
  });

  const result: AvoidQuestionSignature[] = [];
  const seenStems = new Set<string>();

  for (const src of sources) {
    // Only include same/overlapping topic sources so unrelated history does not bloat the payload
    if (src.score <= 0 && result.length >= 10) break;
    for (const q of src.questions) {
      const sig = questionToAvoidSignature(q);
      if (!sig) continue;
      const normKey = sig.question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (!normKey || seenStems.has(normKey)) continue;
      seenStems.add(normKey);
      result.push(sig);
      if (result.length >= maxItems) {
        return result;
      }
    }
  }

  return result;
}


