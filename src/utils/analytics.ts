import type {
  ChapterStat,
  ConceptStat,
  GeneratedQuiz,
  QuizAnswerValue,
  QuizSessionResult,
} from '../types/quiz';
import { isAnswerCorrect, isQuestionAnswered } from './questionHelpers';
import { formatDateId } from './storage';

export interface SessionBreakdown {
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  totalQuestions: number;
}

export interface TrendPoint {
  id: string;
  title: string;
  keyword: string;
  score: number;
  shortDate: string;
  fullDate: string;
}

export interface HistorySummaryStats {
  totalSessions: number;
  totalQuestionsDone: number;
  averageScore: number;
  highestScore: number;
  weakestConcept: ConceptStat | null;
  recentTrend: TrendPoint[];
  streakDays: number;
  practicedToday: boolean;
  weeklyCompleted: number;
  weeklyTarget: number;
}

export function computeConceptStats(
  quiz: GeneratedQuiz,
  answers: Record<number, QuizAnswerValue>
): ConceptStat[] {
  const map = new Map<
    string,
    { total: number; correct: number; chapterCounts: Map<string, number> }
  >();
  for (const q of quiz.questions) {
    const tag = (q.conceptTag || 'Umum').trim() || 'Umum';
    const chapterTag = typeof q.chapterTag === 'string' ? q.chapterTag.trim() : '';
    const entry = map.get(tag) || { total: 0, correct: 0, chapterCounts: new Map() };
    entry.total += 1;
    if (isAnswerCorrect(q, answers[q.id])) {
      entry.correct += 1;
    }
    if (chapterTag) {
      entry.chapterCounts.set(chapterTag, (entry.chapterCounts.get(chapterTag) || 0) + 1);
    }
    map.set(tag, entry);
  }
  return Array.from(map.entries()).map(([concept, stat]) => {
    let dominantChapter: string | undefined;
    let bestCount = 0;
    for (const [ch, cnt] of stat.chapterCounts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        dominantChapter = ch;
      }
    }
    return {
      concept,
      ...(dominantChapter ? { chapter: dominantChapter } : {}),
      total: stat.total,
      correct: stat.correct,
      percentage: stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0,
    };
  });
}

const LINGUISTIC_STOPWORDS = new Set([
  'dan',
  'yang',
  'dari',
  'pada',
  'dalam',
  'untuk',
  'dengan',
  'atau',
  'serta',
  'terhadap',
  'mengenai',
  'tentang',
  'secara',
  'antara',
  'oleh',
  'sebagai',
  'melalui',
  'berdasarkan',
  'ketika',
  'jika',
  'agar',
  'bab',
  'materi',
  'modul',
  'topik',
  'unit',
  'subbab',
  'subkonsep',
  'konsep',
  'pengertian',
  'definisi',
  'ciri',
  'karakteristik',
  'jenis',
  'macam',
  'bentuk',
  'faktor',
  'dampak',
  'tujuan',
  'peran',
  'kedudukan',
  'umum',
  'dasar',
  'utama',
  'inti',
  'lainnya',
  'pendukung',
  'latihan',
  'soal',
  'paket',
  'ujian',
  'kisi',
  'asas',
  'pas',
  'pts',
  'uas',
  'uts',
  'kelas',
  'semester',
  'pembahasan',
  'ringkasan',
  'penerapan',
  'aplikasi',
  'analisis',
  'bagian',
  'part',
]);

function toTitleCasePhrase(phrase: string): string {
  return phrase
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function cleanChapterDisplayName(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  const stripped = collapsed
    .replace(
      /^(?:bab|materi|modul|topik|unit|bagian|tema|subbab|kisi-?kisi|paket\s+latihan(?:\s+soal)?)\b\s*(?:\d+|[ivxlcdm]+\b)?\s*(?:[:.\-–—]\s*|\s+)?/i,
      ''
    )
    .trim();
  return stripped.length >= 3 ? stripped : collapsed;
}

function extractSignificantTokens(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !LINGUISTIC_STOPWORDS.has(w) && !/^\d+$/.test(w))
    )
  );
}

function extractSignificantBigrams(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !LINGUISTIC_STOPWORDS.has(w) && !/^\d+$/.test(w));

  const bigrams: string[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    bigrams.push(`${words[i]} ${words[i + 1]}`);
  }
  return Array.from(new Set(bigrams));
}

function isSubsetTokens(sub: string[], sup: string[]): boolean {
  if (sub.length === 0 || sub.length > sup.length) return false;
  const supSet = new Set(sup);
  return sub.every((tok) => supSet.has(tok));
}

function consolidateChapterGroups(
  rawGroups: Map<string, ConceptStat[]>
): Map<string, ConceptStat[]> {
  interface GroupNode {
    label: string;
    tokens: string[];
    bigrams: string[];
    items: ConceptStat[];
  }

  // Pass 1: Normalize display names and merge exact normalized key duplicates
  const dedupedByName = new Map<string, GroupNode>();
  for (const [rawName, items] of rawGroups.entries()) {
    const cleanedLabel = cleanChapterDisplayName(rawName) || rawName.trim() || 'Materi Utama';
    const key = cleanedLabel.toLowerCase();
    const existing = dedupedByName.get(key);
    if (existing) {
      existing.items.push(...items);
    } else {
      dedupedByName.set(key, {
        label: cleanedLabel,
        tokens: extractSignificantTokens(cleanedLabel),
        bigrams: extractSignificantBigrams(cleanedLabel),
        items: [...items],
      });
    }
  }

  let nodes = Array.from(dedupedByName.values());

  // Pass 2: Group nodes that share a multi-word bigram (e.g. "persamaan linear")
  // even when neither node is literally just "Persamaan Linear" yet.
  const bigramFreq = new Map<string, number>();
  for (const node of nodes) {
    for (const bg of node.bigrams) {
      bigramFreq.set(bg, (bigramFreq.get(bg) || 0) + 1);
    }
  }

  const sharedBigrams = Array.from(bigramFreq.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
    .map(([bg]) => bg);

  for (const bg of sharedBigrams) {
    const matching = nodes.filter((n) => n.bigrams.includes(bg));
    if (matching.length < 2) continue;

    const exactNode = matching.find((n) => n.tokens.join(' ') === bg);
    const umbrellaLabel = exactNode ? exactNode.label : toTitleCasePhrase(bg);
    const mergedItems = matching.flatMap((n) => n.items);
    const remaining = nodes.filter((n) => !n.bigrams.includes(bg));
    remaining.push({
      label: umbrellaLabel,
      tokens: extractSignificantTokens(umbrellaLabel),
      bigrams: extractSignificantBigrams(umbrellaLabel),
      items: mergedItems,
    });
    nodes = remaining;
  }

  // Pass 3: Merge subset/superset chapter titles (e.g. "Persamaan Linear" absorbs
  // "Sistem Persamaan Linear", "Persamaan Linear Satu Variabel", etc.)
  nodes.sort((a, b) => a.tokens.length - b.tokens.length || a.label.length - b.label.length);

  const consolidated: GroupNode[] = [];
  for (const node of nodes) {
    const parent = consolidated.find((target) => {
      if (target.tokens.length === 0 || node.tokens.length === 0) return false;
      if (target.tokens.length >= 2) {
        return isSubsetTokens(target.tokens, node.tokens);
      }
      // Single-word broad bab (e.g. "Matriks", "Demokrasi") absorbs longer sub-titles containing it
      return target.tokens[0].length >= 5 && node.tokens.includes(target.tokens[0]);
    });

    if (parent) {
      parent.items.push(...node.items);
    } else {
      consolidated.push({ ...node, items: [...node.items] });
    }
  }

  const finalMap = new Map<string, ConceptStat[]>();
  for (const node of consolidated) {
    finalMap.set(node.label, node.items);
  }
  return finalMap;
}

function inferLegacyChapterMap(
  concepts: ConceptStat[],
  fallbackTopic: string
): Map<string, string> {
  const result = new Map<string, string>();
  const cleanTopic = cleanChapterDisplayName(fallbackTopic);
  const topicTokens = extractSignificantTokens(cleanTopic);

  const parsedConcepts = concepts.map((item) => ({
    concept: item.concept,
    tokens: extractSignificantTokens(item.concept),
    bigrams: extractSignificantBigrams(item.concept),
  }));

  // 1. Prefer multi-word bigrams shared by 2+ concepts (e.g. "persamaan linear")
  const bigramFreq = new Map<string, number>();
  for (const entry of parsedConcepts) {
    for (const bg of entry.bigrams) {
      bigramFreq.set(bg, (bigramFreq.get(bg) || 0) + 1);
    }
  }

  const sharedBigrams = Array.from(bigramFreq.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'id'))
    .map(([bg]) => bg);

  const assignedCluster = new Map<string, string>();
  const unassigned: typeof parsedConcepts = [];

  for (const entry of parsedConcepts) {
    const matchedBg = sharedBigrams.find((bg) => entry.bigrams.includes(bg));
    if (matchedBg) {
      assignedCluster.set(entry.concept, toTitleCasePhrase(matchedBg));
    } else {
      unassigned.push(entry);
    }
  }

  // 2. For remaining concepts, match shared unigrams (>= 4 chars) across remaining items
  // OR match into an existing bigram cluster if a distinct core word overlaps cleanly.
  const remainingTokenFreq = new Map<string, number>();
  for (const entry of unassigned) {
    for (const tok of entry.tokens) {
      if (tok.length >= 4) {
        remainingTokenFreq.set(tok, (remainingTokenFreq.get(tok) || 0) + 1);
      }
    }
  }

  const sharedUnigrams = Array.from(remainingTokenFreq.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'id'))
    .map(([tok]) => tok);

  const stillUnassigned: typeof parsedConcepts = [];
  for (const entry of unassigned) {
    const matchedUni = sharedUnigrams.find((tok) => entry.tokens.includes(tok));
    if (matchedUni) {
      assignedCluster.set(entry.concept, toTitleCasePhrase(matchedUni));
    } else {
      stillUnassigned.push(entry);
    }
  }

  // Discover unique cluster names formed so far
  const clusterNames = Array.from(new Set(assignedCluster.values()));
  const topicMatchesSingleCluster =
    clusterNames.length === 1 &&
    topicTokens.length > 0 &&
    isSubsetTokens(
      extractSignificantTokens(clusterNames[0]),
      topicTokens
    );

  // If the entire quiz is focused on one main topic (e.g., "Persamaan Linear"),
  // do NOT create a second "Materi Persamaan Linear" bucket for remaining methods/aspects.
  const dominantLabel =
    clusterNames.length === 1 && (topicMatchesSingleCluster || stillUnassigned.length <= 3)
      ? clusterNames[0]
      : cleanTopic || 'Materi Utama';

  for (const entry of parsedConcepts) {
    const cluster = assignedCluster.get(entry.concept);
    if (cluster) {
      result.set(entry.concept, cluster);
    } else if (clusterNames.length === 0) {
      // No sub-clusters discovered -> unify cleanly under main topic instead of splitting into N 1-item babs
      result.set(entry.concept, cleanTopic || 'Materi Utama');
    } else if (topicMatchesSingleCluster) {
      result.set(entry.concept, dominantLabel);
    } else if (clusterNames.length === 1 && cleanTopic && cleanTopic.toLowerCase() === clusterNames[0].toLowerCase()) {
      result.set(entry.concept, clusterNames[0]);
    } else {
      result.set(
        entry.concept,
        stillUnassigned.length === 1 ? stillUnassigned[0].concept : 'Topik Pendukung'
      );
    }
  }

  return result;
}

export function computeChapterStats(
  quiz: GeneratedQuiz,
  answers: Record<number, QuizAnswerValue>,
  precomputedConcepts?: ConceptStat[],
  fallbackTopic?: string
): ChapterStat[] {
  const baseConcepts =
    precomputedConcepts && precomputedConcepts.length > 0
      ? precomputedConcepts
      : computeConceptStats(quiz, answers);

  if (baseConcepts.length === 0) return [];

  const hasExplicitChapters = baseConcepts.some((c) => Boolean(c.chapter && c.chapter.trim()));
  const legacyMap = hasExplicitChapters
    ? null
    : inferLegacyChapterMap(baseConcepts, fallbackTopic || quiz.title);

  const rawGrouped = new Map<string, ConceptStat[]>();
  for (const item of baseConcepts) {
    const chName =
      (item.chapter && item.chapter.trim()) ||
      legacyMap?.get(item.concept) ||
      'Materi Utama';
    const arr = rawGrouped.get(chName) || [];
    arr.push(item);
    rawGrouped.set(chName, arr);
  }

  const grouped = consolidateChapterGroups(rawGrouped);

  const chapters: ChapterStat[] = Array.from(grouped.entries()).map(
    ([chapter, rawSubConcepts]) => {
      const subConcepts = [...rawSubConcepts].sort((a, b) => {
        if (a.percentage !== b.percentage) return a.percentage - b.percentage;
        if (b.total !== a.total) return b.total - a.total;
        return a.concept.localeCompare(b.concept, 'id');
      });

      const total = subConcepts.reduce((sum, s) => sum + s.total, 0);
      const correct = subConcepts.reduce((sum, s) => sum + s.correct, 0);
      const percentage = total > 0 ? Math.round((correct / total) * 100) : 0;
      const statusLabel: ChapterStat['statusLabel'] =
        percentage >= 75 ? 'Kuat' : percentage >= 50 ? 'Cukup' : 'Perlu Penguatan';

      return {
        chapter,
        subConcepts,
        subConceptCount: subConcepts.length,
        total,
        correct,
        percentage,
        statusLabel,
      };
    }
  );

  return chapters.sort((a, b) => {
    if (a.percentage !== b.percentage) return a.percentage - b.percentage;
    if (b.total !== a.total) return b.total - a.total;
    return a.chapter.localeCompare(b.chapter, 'id');
  });
}

export function computeSessionBreakdown(session: QuizSessionResult): SessionBreakdown {
  const totalQuestions = session.totalQuestions || session.quiz.questions.length;

  if (
    typeof session.incorrectCount === 'number' &&
    typeof session.unansweredCount === 'number'
  ) {
    return {
      correctCount: session.correctCount,
      incorrectCount: session.incorrectCount,
      unansweredCount: session.unansweredCount,
      totalQuestions,
    };
  }

  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;

  for (const q of session.quiz.questions) {
    const ans = session.answers[q.id];
    if (!isQuestionAnswered(q, ans)) {
      unansweredCount += 1;
    } else if (isAnswerCorrect(q, ans)) {
      correctCount += 1;
    } else {
      incorrectCount += 1;
    }
  }

  return {
    correctCount,
    incorrectCount,
    unansweredCount,
    totalQuestions,
  };
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDayId(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function computeHistoryStats(
  history: QuizSessionResult[],
  weeklyTarget: number
): HistorySummaryStats {
  const totalSessions = history.length;
  if (totalSessions === 0) {
    return {
      totalSessions: 0,
      totalQuestionsDone: 0,
      averageScore: 0,
      highestScore: 0,
      weakestConcept: null,
      recentTrend: [],
      streakDays: 0,
      practicedToday: false,
      weeklyCompleted: 0,
      weeklyTarget,
    };
  }

  let scoreSum = 0;
  let highestScore = 0;
  let totalQuestionsDone = 0;

  const conceptAggregator = new Map<string, { total: number; correct: number }>();
  const activeDateKeys = new Set<string>();

  for (const session of history) {
    scoreSum += session.score;
    if (session.score > highestScore) {
      highestScore = session.score;
    }
    totalQuestionsDone += session.totalQuestions || session.quiz.questions.length;

    const d = new Date(session.createdAt);
    if (!Number.isNaN(d.getTime())) {
      activeDateKeys.add(toLocalDateKey(d));
    }

    const stats =
      session.conceptStats && session.conceptStats.length > 0
        ? session.conceptStats
        : computeConceptStats(session.quiz, session.answers);

    for (const item of stats) {
      const prev = conceptAggregator.get(item.concept) || { total: 0, correct: 0 };
      prev.total += item.total;
      prev.correct += item.correct;
      conceptAggregator.set(item.concept, prev);
    }
  }

  const averageScore = Math.round(scoreSum / totalSessions);

  let weakestConcept: ConceptStat | null = null;
  for (const [concept, agg] of conceptAggregator.entries()) {
    const percentage = agg.total > 0 ? Math.round((agg.correct / agg.total) * 100) : 0;
    const candidate: ConceptStat = {
      concept,
      total: agg.total,
      correct: agg.correct,
      percentage,
    };
    if (
      !weakestConcept ||
      candidate.percentage < weakestConcept.percentage ||
      (candidate.percentage === weakestConcept.percentage && candidate.total > weakestConcept.total)
    ) {
      weakestConcept = candidate;
    }
  }

  // Chronological trend for up to last 8 sessions (oldest -> newest)
  const chronological = [...history]
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(-8);

  const recentTrend: TrendPoint[] = chronological.map((item) => ({
    id: item.id,
    title: item.quiz.title,
    keyword: item.config.keyword,
    score: item.score,
    shortDate: formatShortDayId(item.createdAt),
    fullDate: formatDateId(item.createdAt),
  }));

  // Consecutive daily study streak (anchored today if practiced today, otherwise yesterday)
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const practicedToday = activeDateKeys.has(todayKey);

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = toLocalDateKey(yesterday);

  let streakDays = 0;
  let cursor: Date | null = null;
  if (practicedToday) {
    cursor = new Date(now);
  } else if (activeDateKeys.has(yesterdayKey)) {
    cursor = yesterday;
  }

  while (cursor && activeDateKeys.has(toLocalDateKey(cursor))) {
    streakDays += 1;
    const next = new Date(cursor);
    next.setDate(cursor.getDate() - 1);
    cursor = next;
  }

  // Weekly progress (Monday 00:00 local time -> now)
  const dayOfWeek = now.getDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const mondayStart = new Date(now);
  mondayStart.setDate(now.getDate() - diffToMonday);
  mondayStart.setHours(0, 0, 0, 0);

  const weeklyCompleted = history.filter((item) => {
    const t = new Date(item.createdAt).getTime();
    return Number.isFinite(t) && t >= mondayStart.getTime();
  }).length;

  return {
    totalSessions,
    totalQuestionsDone,
    averageScore,
    highestScore,
    weakestConcept,
    recentTrend,
    streakDays,
    practicedToday,
    weeklyCompleted,
    weeklyTarget,
  };
}
