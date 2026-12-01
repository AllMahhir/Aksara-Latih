import JSZip from 'jszip';
import type {
  DifficultyLevel,
  GeneratedQuiz,
  LanguageMode,
  QuestionItem,
  QuizConfig,
  QuizSessionResult,
  SharedQuizPayload,
  SharedSenderMeta,
  StudyFormulaItem,
  StudyGuideSummary,
  StudyMode,
} from '../types/quiz';
import { sanitizeDiagramSvg, stripInlineSvgMarkup } from './svgSanitizer';
import {
  normalizeFormulaRichText,
  normalizeLanguageMode,
  validateAndEnrichQuestionWithFormulaFallback,
} from './mathAndText';

const SHARE_TOKEN_PREFIX = 'AKSARA1:';
const MAX_SHARE_URL_LENGTH = 14000;
export const SHORT_SHARE_CODE_PATTERN = /\bAKS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}\b/i;
export const BATTLE_CODE_PATTERN = /\bTND-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}\b/i;

export interface SentShortShareRecord {
  code: string;
  digestKey: string;
  payload: SharedQuizPayload;
  createdAt: string;
  expiresAt: string;
}

export interface BattleHostRecoveryRecord {
  code: string;
  clientId: string;
  hostName: string;
  durationMinutes: number;
  payload: SharedQuizPayload;
  createdAt: string;
  expiresAt: string;
}

const SENT_SHORT_SHARES_STORAGE_KEY = 'aksara_sent_short_shares_v1';
const BATTLE_HOST_RECOVERY_STORAGE_KEY = 'aksara_battle_host_recovery_v1';
const SENT_SHARE_MAX_RECORDS = 25;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function extractShortCodeFromText(raw: string): string | null {
  const match = raw.trim().match(SHORT_SHARE_CODE_PATTERN);
  return match ? match[0].toUpperCase() : null;
}

export function extractBattleCodeFromText(raw: string): string | null {
  const match = raw.trim().match(BATTLE_CODE_PATTERN);
  return match ? match[0].toUpperCase() : null;
}

export function loadSentShortShares(): SentShortShareRecord[] {
  try {
    const raw = localStorage.getItem(SENT_SHORT_SHARES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .filter((item): item is SentShortShareRecord => {
        if (!item || typeof item !== 'object') return false;
        const expMs = Date.parse(String(item.expiresAt || ''));
        return (
          typeof item.code === 'string' &&
          SHORT_CODE_REGEX_CLIENT(item.code) &&
          typeof item.digestKey === 'string' &&
          Boolean(item.payload) &&
          Number.isFinite(expMs) &&
          expMs > now
        );
      })
      .slice(0, SENT_SHARE_MAX_RECORDS);
  } catch {
    return [];
  }
}

function SHORT_CODE_REGEX_CLIENT(code: string): boolean {
  return /^AKS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/.test(code.trim().toUpperCase());
}

export function saveSentShortShare(record: SentShortShareRecord): void {
  try {
    const existing = loadSentShortShares().filter(
      (item) => item.digestKey !== record.digestKey && item.code !== record.code
    );
    const next = [record, ...existing].slice(0, SENT_SHARE_MAX_RECORDS);
    localStorage.setItem(SENT_SHORT_SHARES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadBattleHostRecovery(): BattleHostRecoveryRecord | null {
  try {
    const raw = localStorage.getItem(BATTLE_HOST_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BattleHostRecoveryRecord>;
    if (
      !parsed ||
      typeof parsed.code !== 'string' ||
      !extractBattleCodeFromText(parsed.code) ||
      typeof parsed.clientId !== 'string' ||
      !parsed.payload ||
      typeof parsed.expiresAt !== 'string'
    ) {
      localStorage.removeItem(BATTLE_HOST_RECOVERY_STORAGE_KEY);
      return null;
    }
    const expMs = Date.parse(parsed.expiresAt);
    if (!Number.isFinite(expMs) || expMs <= Date.now()) {
      localStorage.removeItem(BATTLE_HOST_RECOVERY_STORAGE_KEY);
      return null;
    }
    return parsed as BattleHostRecoveryRecord;
  } catch {
    return null;
  }
}

export function saveBattleHostRecovery(record: BattleHostRecoveryRecord): void {
  try {
    localStorage.setItem(BATTLE_HOST_RECOVERY_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearBattleHostRecovery(expectedCode?: string): void {
  try {
    if (expectedCode) {
      const current = loadBattleHostRecovery();
      if (current && current.code !== expectedCode.toUpperCase()) return;
    }
    localStorage.removeItem(BATTLE_HOST_RECOVERY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function createShortShareCode(
  payload: SharedQuizPayload,
  options?: { preferredCode?: string; expiresAt?: string }
): Promise<{ code: string; expiresAt: string }> {
  const response = await fetch('/api/share', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      payload,
      ...(options?.preferredCode ? { preferredCode: options.preferredCode } : {}),
      ...(options?.expiresAt ? { expiresAt: options.expiresAt } : {}),
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    code?: string;
    expiresAt?: string;
    error?: string;
  };

  if (!response.ok || !data.code) {
    throw new Error(data.error || 'Gagal membuat kode berbagi pendek.');
  }

  return {
    code: data.code.toUpperCase(),
    expiresAt: data.expiresAt || new Date(Date.now() + ONE_DAY_MS).toISOString(),
  };
}

export async function restoreBattleHostRoomOnServer<T = unknown>(
  record: BattleHostRecoveryRecord
): Promise<T | null> {
  try {
    const response = await fetch('/api/battle/restore', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Aksara-Client-Id': record.clientId,
      },
      body: JSON.stringify({
        code: record.code,
        hostName: record.hostName,
        durationMinutes: record.durationMinutes,
        payload: record.payload,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
      }),
    });
    if (!response.ok) {
      if (response.status === 409 || response.status === 410) {
        clearBattleHostRecovery(record.code);
      }
      return null;
    }
    const data = (await response.json().catch(() => ({}))) as { room?: T };
    return data.room || null;
  } catch {
    return null;
  }
}

export async function syncSavedSentShortSharesToServer(): Promise<void> {
  const records = loadSentShortShares();
  if (records.length === 0) return;

  for (const item of records.slice(0, 8)) {
    try {
      const checkRes = await fetch(`/api/share/${encodeURIComponent(item.code)}`);
      if (checkRes.ok) continue;
      if (checkRes.status === 404) {
        const res = await createShortShareCode(item.payload, {
          preferredCode: item.code,
          expiresAt: item.expiresAt,
        });
        if (res.code !== item.code || res.expiresAt !== item.expiresAt) {
          saveSentShortShare({
            ...item,
            code: res.code,
            expiresAt: res.expiresAt || item.expiresAt,
          });
        }
      }
    } catch {
      // Stop background sync loop cleanly on network failure
      break;
    }
  }
}

export async function fetchSharedPayloadByCode(code: string): Promise<SharedQuizPayload> {
  const normalized = extractShortCodeFromText(code);
  if (!normalized) {
    throw new Error('Format kode paket tidak valid. Gunakan format seperti AKS-XXXXXX.');
  }

  const response = await fetch(`/api/share/${encodeURIComponent(normalized)}`);
  const data = (await response.json().catch(() => ({}))) as {
    payload?: unknown;
    error?: string;
  };

  if (!response.ok || !data.payload) {
    throw new Error(
      data.error ||
        `Kode paket ${normalized} tidak ditemukan atau sudah kedaluwarsa.`
    );
  }

  return validateAndNormalizePayload(data.payload);
}

function uint8ToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUint8(base64url: string): Uint8Array {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((base64url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sanitizeConfig(raw: Partial<QuizConfig> | undefined, fallbackCount: number): QuizConfig {
  const difficulty: DifficultyLevel = ['dasar', 'menengah', 'sulit', 'campuran'].includes(
    String(raw?.difficulty)
  )
    ? (raw?.difficulty as DifficultyLevel)
    : 'menengah';
  const languageMode: LanguageMode = raw?.languageMode
    ? normalizeLanguageMode(raw.languageMode)
    : 'otomatis';
  const studyMode: StudyMode = ['ujian', 'belajar'].includes(String(raw?.studyMode))
    ? (raw?.studyMode as StudyMode)
    : 'ujian';
  const questionCount = Math.max(1, Math.min(50, Number(raw?.questionCount) || fallbackCount));
  const isExtendedCount = questionCount >= 40 && questionCount <= 50;

  return {
    keyword: String(raw?.keyword || 'Paket Soal Bersama').trim().slice(0, 180),
    questionCount,
    durationMinutes: Math.max(0, Math.min(180, Number(raw?.durationMinutes) || 0)),
    difficulty,
    languageMode,
    studyMode,
    ...(isExtendedCount && raw?.allowComplexMcq ? { allowComplexMcq: true } : {}),
    ...(isExtendedCount && raw?.allowTrueFalse ? { allowTrueFalse: true } : {}),
    ...(typeof raw?.includeDiagrams === 'boolean'
      ? { includeDiagrams: raw.includeDiagrams }
      : {}),
    blueprintFileNames: Array.isArray(raw?.blueprintFileNames)
      ? raw.blueprintFileNames.slice(0, 5).map((n) => String(n))
      : undefined,
  };
}

function sanitizeQuestions(rawQuestions: unknown): QuestionItem[] {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw new Error('Paket soal tidak memiliki daftar pertanyaan yang valid.');
  }

  return rawQuestions.slice(0, 50).map((item, idx) => {
    const q = (item || {}) as Partial<QuestionItem>;
    const qType =
      q.questionType === 'pg_kompleks'
        ? 'pg_kompleks'
        : q.questionType === 'benar_salah'
          ? 'benar_salah'
          : 'pg_tunggal';

    const rawOpts = Array.isArray(q.options)
      ? q.options.map((o) => String(o).trim())
      : [];
    if (qType !== 'benar_salah' && rawOpts.length < 2) {
      throw new Error(`Soal nomor ${idx + 1} tidak memiliki opsi jawaban yang lengkap.`);
    }

    const diffRaw = String(q.difficultyLabel || 'Menengah').toLowerCase();
    let difficultyLabel: 'Dasar' | 'Menengah' | 'Sulit' = 'Menengah';
    if (diffRaw.includes('dasar') || diffRaw.includes('mudah')) {
      difficultyLabel = 'Dasar';
    } else if (diffRaw.includes('sulit') || diffRaw.includes('hots')) {
      difficultyLabel = 'Sulit';
    }

    const passageStripped = stripInlineSvgMarkup(typeof q.passage === 'string' ? q.passage : '');
    const questionStripped = stripInlineSvgMarkup(String(q.question || `Soal ${idx + 1}`));
    const explanationStripped = stripInlineSvgMarkup(
      String(q.explanation || 'Pembahasan tidak tersedia.')
    );

    const cleanChapterTag =
      typeof q.chapterTag === 'string' ? q.chapterTag.trim().slice(0, 120) : '';
    const rawCandidateSvg =
      q.diagramSvg || questionStripped.extractedSvg || passageStripped.extractedSvg;
    const cleanDiagramSvg = sanitizeDiagramSvg(rawCandidateSvg);
    const cleanDiagramCaption =
      cleanDiagramSvg && typeof q.diagramCaption === 'string'
        ? q.diagramCaption.trim().slice(0, 300)
        : '';

    if (qType === 'benar_salah') {
      const safeIdx = Math.round(Number(q.correctIndex) || 0) === 1 ? 1 : 0;
      return validateAndEnrichQuestionWithFormulaFallback({
        id: idx + 1,
        questionType: 'benar_salah',
        passage: passageStripped.cleanText,
        question: questionStripped.cleanText || `Soal ${idx + 1}`,
        options: ['Benar', 'Salah'],
        correctIndex: safeIdx,
        explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia.',
        conceptTag: String(q.conceptTag || 'Umum').trim(),
        ...(cleanChapterTag ? { chapterTag: cleanChapterTag } : {}),
        difficultyLabel,
        ...(cleanDiagramSvg ? { diagramSvg: cleanDiagramSvg } : {}),
        ...(cleanDiagramCaption ? { diagramCaption: cleanDiagramCaption } : {}),
      });
    }

    const padded: string[] = [
      stripInlineSvgMarkup(rawOpts[0] || 'Pilihan A').cleanText || 'Pilihan A',
      stripInlineSvgMarkup(rawOpts[1] || 'Pilihan B').cleanText || 'Pilihan B',
      stripInlineSvgMarkup(rawOpts[2] || 'Pilihan C').cleanText || 'Pilihan C',
      stripInlineSvgMarkup(rawOpts[3] || 'Pilihan D').cleanText || 'Pilihan D',
      stripInlineSvgMarkup(rawOpts[4] || 'Pilihan E').cleanText || 'Pilihan E',
    ];

    if (qType === 'pg_kompleks') {
      const normalizedIndices = Array.from(
        new Set(
          (Array.isArray(q.correctIndices) ? q.correctIndices : [q.correctIndex ?? 0])
            .map((n) => Math.round(Number(n)))
            .filter((n) => Number.isFinite(n) && n >= 0 && n <= 4)
        )
      ).sort((a, b) => a - b);

      const safeIndices = normalizedIndices.length >= 2 ? normalizedIndices : [0, 1];
      return validateAndEnrichQuestionWithFormulaFallback({
        id: idx + 1,
        questionType: 'pg_kompleks',
        passage: passageStripped.cleanText,
        question: questionStripped.cleanText || `Soal ${idx + 1}`,
        options: padded,
        correctIndex: safeIndices[0],
        correctIndices: safeIndices,
        explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia.',
        conceptTag: String(q.conceptTag || 'Umum').trim(),
        ...(cleanChapterTag ? { chapterTag: cleanChapterTag } : {}),
        difficultyLabel,
        ...(cleanDiagramSvg ? { diagramSvg: cleanDiagramSvg } : {}),
        ...(cleanDiagramCaption ? { diagramCaption: cleanDiagramCaption } : {}),
      });
    }

    return validateAndEnrichQuestionWithFormulaFallback({
      id: idx + 1,
      questionType: 'pg_tunggal',
      passage: passageStripped.cleanText,
      question: questionStripped.cleanText || `Soal ${idx + 1}`,
      options: padded,
      correctIndex: Math.max(0, Math.min(4, Math.round(Number(q.correctIndex) || 0))),
      explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia.',
      conceptTag: String(q.conceptTag || 'Umum').trim(),
      ...(cleanChapterTag ? { chapterTag: cleanChapterTag } : {}),
      difficultyLabel,
      ...(cleanDiagramSvg ? { diagramSvg: cleanDiagramSvg } : {}),
      ...(cleanDiagramCaption ? { diagramCaption: cleanDiagramCaption } : {}),
    });
  });
}

function isPlaceholderFormula(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    !normalized ||
    normalized === '-' ||
    normalized === 'n/a' ||
    normalized === 'none' ||
    normalized === 'kosong' ||
    normalized.startsWith('tidak ada rumus') ||
    normalized.startsWith('tidak memiliki rumus') ||
    normalized.startsWith('tidak relevan')
  );
}

function sanitizeStudyGuide(raw: unknown): StudyGuideSummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Partial<StudyGuideSummary>;
  const overview =
    typeof obj.overview === 'string'
      ? normalizeFormulaRichText(obj.overview.trim()).slice(0, 12000)
      : '';
  const keyPoints = Array.isArray(obj.keyPoints)
    ? obj.keyPoints
        .map((p) => normalizeFormulaRichText(String(p ?? '').trim()).slice(0, 500))
        .filter(Boolean)
        .slice(0, 24)
    : [];
  const formulas: StudyFormulaItem[] = Array.isArray(obj.formulas)
    ? obj.formulas
        .map((f): StudyFormulaItem | null => {
          if (!f || typeof f !== 'object') return null;
          const item = f as Partial<StudyFormulaItem>;
          const label = normalizeFormulaRichText(String(item.label ?? '').trim()).slice(0, 160);
          const formula = normalizeFormulaRichText(String(item.formula ?? '').trim()).slice(0, 500);
          const note =
            typeof item.note === 'string'
              ? normalizeFormulaRichText(item.note.trim()).slice(0, 350)
              : '';
          if (isPlaceholderFormula(formula) && isPlaceholderFormula(label)) return null;
          if (isPlaceholderFormula(formula)) return null;
          return {
            label: label || 'Rumus',
            formula,
            ...(note ? { note } : {}),
          };
        })
        .filter((item): item is StudyFormulaItem => item !== null)
        .slice(0, 12)
    : [];

  if (!overview && keyPoints.length === 0 && formulas.length === 0) {
    return undefined;
  }

  return {
    overview,
    keyPoints,
    formulas,
  };
}

function validateAndNormalizePayload(raw: unknown): SharedQuizPayload {
  const parsed = (raw || {}) as Partial<SharedQuizPayload>;
  if (!parsed || typeof parsed !== 'object' || !parsed.quiz) {
    throw new Error('Format paket soal tidak dikenali. Pastikan kode atau file berasal dari Aksara Latih.');
  }

  const questions = sanitizeQuestions(parsed.quiz.questions);
  const config = sanitizeConfig(parsed.config, questions.length);
  const studyGuide = sanitizeStudyGuide(parsed.quiz.studyGuide);

  let sender: SharedSenderMeta | undefined;
  if (parsed.sender && typeof parsed.sender === 'object') {
    const label = String(parsed.sender.senderLabel || '').trim().slice(0, 60);
    const hasScore =
      typeof parsed.sender.senderScore === 'number' &&
      Number.isFinite(parsed.sender.senderScore);
    const hasElapsed =
      typeof parsed.sender.senderElapsedSeconds === 'number' &&
      Number.isFinite(parsed.sender.senderElapsedSeconds);

    if (label || hasScore) {
      sender = {
        ...(label ? { senderLabel: label } : {}),
        ...(hasScore
          ? { senderScore: Math.max(0, Math.min(100, Math.round(parsed.sender.senderScore!))) }
          : {}),
        ...(hasElapsed
          ? { senderElapsedSeconds: Math.max(0, Math.round(parsed.sender.senderElapsedSeconds!)) }
          : {}),
      };
    }
  }

  return {
    version: 1,
    exportedAt:
      typeof parsed.exportedAt === 'string' && parsed.exportedAt
        ? parsed.exportedAt
        : new Date().toISOString(),
    config: {
      ...config,
      questionCount: questions.length,
    },
    quiz: {
      title: String(parsed.quiz.title || `Latihan: ${config.keyword}`).trim(),
      topicSummary: String(
        parsed.quiz.topicSummary || `Paket soal bersama untuk topik ${config.keyword}.`
      ).trim(),
      ...(studyGuide ? { studyGuide } : {}),
      questions,
    },
    ...(sender ? { sender } : {}),
  };
}

export function buildSharedPayloadFromQuiz(
  quiz: GeneratedQuiz,
  config: QuizConfig,
  options?: {
    senderLabel?: string;
    senderScore?: number;
    senderElapsedSeconds?: number;
  }
): SharedQuizPayload {
  const trimmedLabel = options?.senderLabel?.trim().slice(0, 60);
  const hasScore =
    typeof options?.senderScore === 'number' && Number.isFinite(options.senderScore);
  const hasElapsed =
    typeof options?.senderElapsedSeconds === 'number' &&
    Number.isFinite(options.senderElapsedSeconds);

  const sender: SharedSenderMeta | undefined =
    trimmedLabel || hasScore
      ? {
          ...(trimmedLabel ? { senderLabel: trimmedLabel } : {}),
          ...(hasScore
            ? {
                senderScore: Math.max(0, Math.min(100, Math.round(options!.senderScore!))),
                ...(hasElapsed
                  ? {
                      senderElapsedSeconds: Math.max(
                        0,
                        Math.round(options!.senderElapsedSeconds!)
                      ),
                    }
                  : {}),
              }
            : {}),
        }
      : undefined;

  const studyGuide = sanitizeStudyGuide(quiz.studyGuide);

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    config: {
      keyword: config.keyword,
      questionCount: quiz.questions.length,
      durationMinutes: config.durationMinutes,
      difficulty: config.difficulty,
      languageMode: config.languageMode,
      studyMode: config.studyMode,
      ...(config.allowComplexMcq ? { allowComplexMcq: true } : {}),
      ...(config.allowTrueFalse ? { allowTrueFalse: true } : {}),
      ...(typeof config.includeDiagrams === 'boolean'
        ? { includeDiagrams: config.includeDiagrams }
        : {}),
      ...(config.blueprintFileNames?.length
        ? { blueprintFileNames: config.blueprintFileNames }
        : {}),
    },
    quiz: {
      title: quiz.title,
      topicSummary: quiz.topicSummary,
      ...(studyGuide ? { studyGuide } : {}),
      questions: sanitizeQuestions(quiz.questions),
    },
    ...(sender ? { sender } : {}),
  };
}

export function buildSharedPayloadFromSession(
  session: QuizSessionResult,
  options: { senderLabel?: string; includeScore?: boolean }
): SharedQuizPayload {
  const includeScore = options.includeScore !== false;
  return buildSharedPayloadFromQuiz(session.quiz, session.config, {
    senderLabel: options.senderLabel,
    ...(includeScore
      ? {
          senderScore: session.score,
          senderElapsedSeconds: session.elapsedSeconds,
        }
      : {}),
  });
}

export async function encodeSharePayload(payload: SharedQuizPayload): Promise<string> {
  const json = JSON.stringify(payload);
  const zip = new JSZip();
  zip.file('p.json', json);
  const compressed = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  return `${SHARE_TOKEN_PREFIX}${uint8ToBase64Url(compressed)}`;
}

async function decodeCompressedShareToken(rawToken: string): Promise<SharedQuizPayload> {
  const normalizedToken = rawToken.replace(/^AKSARA1%3A/i, SHARE_TOKEN_PREFIX);
  const encodedPart = normalizedToken.slice(SHARE_TOKEN_PREFIX.length);
  try {
    const bytes = base64UrlToUint8(encodedPart);
    const zip = await JSZip.loadAsync(bytes);
    const entry = zip.file('p.json') || Object.values(zip.files)[0];
    if (!entry) {
      throw new Error('Isi paket terkompresi tidak ditemukan.');
    }
    const jsonStr = await entry.async('string');
    return validateAndNormalizePayload(JSON.parse(jsonStr));
  } catch (err) {
    if (err instanceof Error && err.message.includes('Paket soal')) {
      throw err;
    }
    throw new Error(
      'Kode paket tidak lengkap atau rusak. Pastikan seluruh kode AKSARA1:... tersalin utuh.'
    );
  }
}

export async function decodeShareInput(rawInput: string): Promise<SharedQuizPayload> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Tempel kode paket, tautan, atau pilih file paket terlebih dahulu.');
  }

  // 1. Check if rawInput contains a URL with ?kode= and/or ?paket=
  const embeddedUrl = trimmed.match(/https?:\/\/[^\s]+/i)?.[0];
  if (embeddedUrl || trimmed.includes('paket=') || trimmed.includes('kode=')) {
    try {
      const targetUrl = embeddedUrl || `https://example.com/?${trimmed.replace(/^\?/, '')}`;
      const urlObj = new URL(targetUrl);
      const kodeParam = urlObj.searchParams.get('kode');
      const paketParam = urlObj.searchParams.get('paket');

      if (kodeParam) {
        try {
          return await fetchSharedPayloadByCode(kodeParam);
        } catch (kodeErr) {
          if (paketParam) {
            const decodedPaket = decodeURIComponent(paketParam);
            if (/^(?:AKSARA1:|AKSARA1%3A)/i.test(decodedPaket)) {
              return await decodeCompressedShareToken(decodedPaket);
            }
          }
          throw kodeErr;
        }
      }

      if (paketParam) {
        const decodedPaket = decodeURIComponent(paketParam);
        if (/^(?:AKSARA1:|AKSARA1%3A)/i.test(decodedPaket)) {
          return await decodeCompressedShareToken(decodedPaket);
        }
        return await decodeShareInput(decodedPaket);
      }
    } catch (err) {
      if (
        err instanceof Error &&
        (err.message.includes('Kode paket') || err.message.includes('Format kode'))
      ) {
        throw err;
      }
      // Fall through to token / short code / JSON check
    }
  }

  // 2. Check if rawInput contains a share token (raw or URL-encoded, standalone or inside chat message)
  const tokenMatch = trimmed.match(/(?:AKSARA1:|AKSARA1%3A)[A-Za-z0-9_-]+/i);
  if (tokenMatch) {
    return decodeCompressedShareToken(tokenMatch[0]);
  }

  // 3. Check if rawInput contains a short share code (AKS-XXXXXX)
  const shortCode = extractShortCodeFromText(trimmed);
  if (shortCode) {
    return fetchSharedPayloadByCode(shortCode);
  }

  // 4. Check if rawInput is plain JSON (.aksara.json content)
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      return validateAndNormalizePayload(parsed);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Paket soal')) {
        throw err;
      }
      throw new Error('File atau teks JSON paket tidak valid.');
    }
  }

  throw new Error(
    'Format tidak dikenali. Tempel kode pendek (mis. AKS-XXXXXX), tautan paket, kode AKSARA1:..., atau unggah file .aksara.json.'
  );
}

export function buildShortShareUrl(
  shortCode: string,
  fallbackCompressedCode?: string | null
): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const { protocol, origin, pathname } = window.location;
    if (protocol !== 'http:' && protocol !== 'https:') return null;
    const normalized = extractShortCodeFromText(shortCode);
    if (!normalized) return null;
    const baseUrl = `${origin}${pathname}?kode=${encodeURIComponent(normalized)}`;
    if (fallbackCompressedCode) {
      const selfContainedUrl = `${baseUrl}&paket=${encodeURIComponent(fallbackCompressedCode)}`;
      if (selfContainedUrl.length <= MAX_SHARE_URL_LENGTH) {
        return selfContainedUrl;
      }
    }
    return baseUrl;
  } catch {
    return null;
  }
}

export function buildShareUrl(shareCode: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const { protocol, origin, pathname } = window.location;
    if (protocol !== 'http:' && protocol !== 'https:') return null;
    const url = `${origin}${pathname}?paket=${encodeURIComponent(shareCode)}`;
    if (url.length > MAX_SHARE_URL_LENGTH) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function extractShareParamFromCurrentUrl(): {
  shortCode: string | null;
  paket: string | null;
} {
  try {
    if (typeof window === 'undefined') return { shortCode: null, paket: null };
    const params = new URLSearchParams(window.location.search);
    const kode = params.get('kode')?.trim() || '';
    const paket = params.get('paket')?.trim() || '';
    return {
      shortCode: kode ? extractShortCodeFromText(kode) : null,
      paket: paket || null,
    };
  } catch {
    return { shortCode: null, paket: null };
  }
}

export function extractPaketFromCurrentUrl(): string | null {
  return extractShareParamFromCurrentUrl().paket;
}

export function buildBattleUrl(battleCode: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const origin = window.location.origin;
    if (!origin || origin === 'null') return null;
    const pathname = window.location.pathname || '/';
    return `${origin}${pathname}?tanding=${encodeURIComponent(battleCode)}`;
  } catch {
    return null;
  }
}

export function extractBattleCodeFromCurrentUrl(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const tanding = params.get('tanding')?.trim() || '';
    return tanding ? extractBattleCodeFromText(tanding) : null;
  } catch {
    return null;
  }
}

export function clearBattleParamFromCurrentUrl(): void {
  try {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('tanding')) {
      url.searchParams.delete('tanding');
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // Ignore history API restrictions
  }
}

export function clearPaketFromCurrentUrl(): void {
  try {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    let changed = false;
    if (url.searchParams.has('paket')) {
      url.searchParams.delete('paket');
      changed = true;
    }
    if (url.searchParams.has('kode')) {
      url.searchParams.delete('kode');
      changed = true;
    }
    if (changed) {
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // Ignore history API restrictions in sandboxed environments
  }
}

export function downloadShareJsonFile(payload: SharedQuizPayload): boolean {
  try {
    const slug = (payload.quiz.title || 'paket-soal')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 42);
    const fileName = `${slug || 'paket-soal'}.aksara.json`;
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return true;
  } catch {
    return false;
  }
}

export async function tryNativeShare(
  title: string,
  text: string,
  url?: string | null
): Promise<'shared' | 'unsupported' | 'cancelled'> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      return 'unsupported';
    }
    await navigator.share({
      title,
      text,
      ...(url ? { url } : {}),
    });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}
