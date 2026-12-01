import type {
  AiUsageStatus,
  BattleHistoryEntry,
  BattleRoomClientView,
  DifficultyLevel,
  LanguageMode,
  PracticeDraft,
  QuizSessionResult,
  ReceivedSharedPackage,
  SharedQuizPayload,
  StagedExamPackage,
  StudyMode,
} from '../types/quiz';

const HISTORY_STORAGE_KEY = 'aksara_latih_history_v1';
const BATTLE_HISTORY_STORAGE_KEY = 'aksara_latih_battle_history_v1';
const DRAFT_STORAGE_KEY = 'aksara_latih_draft_v1';
const STAGED_EXAMS_STORAGE_KEY = 'aksara_latih_staged_exams_v1';
const WEEKLY_TARGET_STORAGE_KEY = 'aksara_latih_weekly_target_v1';
const CLIENT_ID_STORAGE_KEY = 'aksara_latih_client_id_v1';
export const DAILY_USAGE_STORAGE_KEY = 'aksara_latih_daily_usage_v1';
const RECEIVED_PACKAGES_STORAGE_KEY = 'aksara_latih_received_packages_v1';
const AI_ALIAS_STORAGE_KEY = 'aksara_latih_ai_alias_v1';
const USER_NAME_STORAGE_KEY = 'aksara_latih_user_name_v1';
const ADMIN_TOKEN_STORAGE_KEY = 'aksara_latih_admin_token_v1';

export function loadUserName(): string {
  try {
    return (localStorage.getItem(USER_NAME_STORAGE_KEY) || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
  } catch {
    return '';
  }
}

export function saveUserName(name: string): string {
  const cleaned = name.replace(/\s+/g, ' ').trim().slice(0, 40);
  try {
    if (cleaned) {
      localStorage.setItem(USER_NAME_STORAGE_KEY, cleaned);
      localStorage.setItem(AI_ALIAS_STORAGE_KEY, cleaned.slice(0, 30));
    } else {
      localStorage.removeItem(USER_NAME_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  return cleaned;
}

export function clearUserName(): void {
  try {
    localStorage.removeItem(USER_NAME_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadAdminToken(): string | null {
  try {
    const raw = (localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || '').trim();
    return raw.length >= 16 ? raw : null;
  } catch {
    return null;
  }
}

export function saveAdminToken(token: string | null): void {
  try {
    const cleaned = (token || '').trim();
    if (cleaned.length >= 16) {
      localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadSavedAiAlias(): string {
  try {
    return (localStorage.getItem(AI_ALIAS_STORAGE_KEY) || '').trim().slice(0, 30);
  } catch {
    return '';
  }
}

export function saveAiAlias(alias: string): void {
  try {
    const cleaned = alias.trim().slice(0, 30);
    if (cleaned) {
      localStorage.setItem(AI_ALIAS_STORAGE_KEY, cleaned);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getOrCreateClientId(): string {
  try {
    const existing = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `aksara_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'aksara_fallback_client';
  }
}

export const DAILY_GENERATION_LIMIT = 5;

function resolveEffectiveLimit(_candidateLimit?: unknown, _fallback = DAILY_GENERATION_LIMIT): number {
  return DAILY_GENERATION_LIMIT;
}

export function getDefaultAiUsageStatus(): AiUsageStatus {
  const tomorrow = new Date();
  tomorrow.setHours(24, 0, 0, 0);
  return {
    dateKey: getTodayDateKey(),
    used: 0,
    limit: DAILY_GENERATION_LIMIT,
    remaining: DAILY_GENERATION_LIMIT,
    resetAt: tomorrow.toISOString(),
  };
}

export function loadLocalAiUsage(): AiUsageStatus {
  const todayKey = getTodayDateKey();
  const defaults = getDefaultAiUsageStatus();
  try {
    const raw = localStorage.getItem(DAILY_USAGE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AiUsageStatus> & { sessionsToday?: number };
    if (!parsed || parsed.dateKey !== todayKey) {
      return defaults;
    }
    const limit = resolveEffectiveLimit(parsed.limit, DAILY_GENERATION_LIMIT);
    const rawUsed =
      typeof parsed.sessionsToday === 'number'
        ? parsed.sessionsToday
        : Math.max(0, parsed.used || 0);
    const used = Math.min(limit, Math.max(0, Math.floor(rawUsed)));

    return {
      dateKey: todayKey,
      used,
      limit,
      remaining: Math.max(0, limit - used),
      resetAt: parsed.resetAt || defaults.resetAt,
    };
  } catch {
    return defaults;
  }
}

export function saveLocalAiUsage(usage: AiUsageStatus): void {
  try {
    const limit = resolveEffectiveLimit(usage.limit, DAILY_GENERATION_LIMIT);
    const used = Math.min(limit, Math.max(0, Math.floor(usage.used || 0)));
    const normalized: AiUsageStatus = {
      ...usage,
      limit,
      used,
      remaining: Math.max(0, limit - used),
    };
    localStorage.setItem(DAILY_USAGE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage errors
  }
}

export function reconcileAiUsageStatus(
  prev: AiUsageStatus,
  incoming: Partial<AiUsageStatus>
): AiUsageStatus {
  const todayKey = getTodayDateKey();
  const targetDateKey =
    typeof incoming.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(incoming.dateKey)
      ? incoming.dateKey
      : todayKey;
  const stored = loadLocalAiUsage();
  const defaults = getDefaultAiUsageStatus();

  if (incoming.unlimited) {
    return {
      dateKey: targetDateKey,
      used: typeof incoming.used === 'number' ? Math.max(0, Math.floor(incoming.used)) : stored.used,
      limit: DAILY_GENERATION_LIMIT,
      remaining: DAILY_GENERATION_LIMIT,
      resetAt:
        typeof incoming.resetAt === 'string' && incoming.resetAt
          ? incoming.resetAt
          : defaults.resetAt,
      unlimited: true,
    };
  }

  const prevUsedSameDay = prev.dateKey === targetDateKey ? Math.max(0, prev.used || 0) : 0;
  const storedUsedSameDay = stored.dateKey === targetDateKey ? Math.max(0, stored.used || 0) : 0;
  const incomingUsed = typeof incoming.used === 'number' ? Math.max(0, Math.floor(incoming.used)) : 0;
  const limit = resolveEffectiveLimit(
    incoming.limit,
    resolveEffectiveLimit(prev.limit, stored.limit || DAILY_GENERATION_LIMIT)
  );
  const mergedUsed = Math.min(limit, Math.max(prevUsedSameDay, storedUsedSameDay, incomingUsed));

  const next: AiUsageStatus = {
    dateKey: targetDateKey,
    used: mergedUsed,
    limit,
    remaining: Math.max(0, limit - mergedUsed),
    resetAt:
      typeof incoming.resetAt === 'string' && incoming.resetAt
        ? incoming.resetAt
        : prev.dateKey === targetDateKey
          ? prev.resetAt
          : defaults.resetAt,
  };
  saveLocalAiUsage(next);
  return next;
}

export function recordLocalAiGeneration(current: AiUsageStatus): AiUsageStatus {
  const todayKey = getTodayDateKey();
  const stored = loadLocalAiUsage();
  const limit = resolveEffectiveLimit(
    current.limit,
    resolveEffectiveLimit(stored.limit, DAILY_GENERATION_LIMIT)
  );
  const currentUsed = current.dateKey === todayKey ? Math.max(0, current.used || 0) : 0;
  const storedUsed = stored.dateKey === todayKey ? Math.max(0, stored.used || 0) : 0;
  const baseUsed = Math.max(currentUsed, storedUsed);
  const nextUsed = Math.min(limit, baseUsed + 1);
  const tomorrow = new Date();
  tomorrow.setHours(24, 0, 0, 0);
  const next: AiUsageStatus = {
    dateKey: todayKey,
    used: nextUsed,
    limit,
    remaining: Math.max(0, limit - nextUsed),
    resetAt: current.dateKey === todayKey ? current.resetAt : tomorrow.toISOString(),
  };
  saveLocalAiUsage(next);
  return next;
}

export function loadHistory(): QuizSessionResult[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSessionToHistory(session: QuizSessionResult): QuizSessionResult[] {
  const existing = loadHistory().filter((item) => item.id !== session.id);
  const updated = [session, ...existing].slice(0, 50);
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors cleanly
  }
  return updated;
}

export function deleteHistoryItem(id: string): QuizSessionResult[] {
  const updated = loadHistory().filter((item) => item.id !== id);
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}

export function clearAllHistory(): QuizSessionResult[] {
  try {
    localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function createBattleHistoryEntry(
  room: BattleRoomClientView,
  clientId: string
): BattleHistoryEntry | null {
  if (room.status !== 'finished' || !room.myRole || !room.quiz) {
    return null;
  }
  const finishedIso = room.finishedAtMs
    ? new Date(room.finishedAtMs).toISOString()
    : new Date().toISOString();
  const stamp = room.startedAtMs ?? room.finishedAtMs ?? Date.now();
  return {
    id: `${room.code}_${stamp}`,
    code: room.code,
    finishedAt: finishedIso,
    durationMinutes: room.durationMinutes,
    title: room.title,
    topicSummary: room.topicSummary,
    questionCount: room.questionCount,
    difficulty: room.difficulty,
    myClientId: clientId,
    myRole: room.myRole,
    winnerClientId: room.winnerClientId,
    winReason: room.winReason,
    participants: room.participants,
    quiz: room.quiz,
    ...(room.config ? { config: room.config } : {}),
  };
}

export function loadBattleHistory(): BattleHistoryEntry[] {
  try {
    const raw = localStorage.getItem(BATTLE_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveBattleToHistory(entry: BattleHistoryEntry): BattleHistoryEntry[] {
  const existing = loadBattleHistory().filter(
    (item) => item.id !== entry.id && item.code !== entry.code
  );
  const updated = [entry, ...existing].slice(0, 50);
  try {
    localStorage.setItem(BATTLE_HISTORY_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors cleanly
  }
  return updated;
}

export function deleteBattleHistoryItem(id: string): BattleHistoryEntry[] {
  const updated = loadBattleHistory().filter((item) => item.id !== id);
  try {
    localStorage.setItem(BATTLE_HISTORY_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}

export function clearAllBattleHistory(): BattleHistoryEntry[] {
  try {
    localStorage.removeItem(BATTLE_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function loadPracticeDraft(): PracticeDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PracticeDraft;
    if (!parsed || !parsed.quiz || !Array.isArray(parsed.quiz.questions) || !parsed.config) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function savePracticeDraft(draft: PracticeDraft): void {
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPracticeDraft(): void {
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadStagedExams(): StagedExamPackage[] {
  try {
    const raw = localStorage.getItem(STAGED_EXAMS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is StagedExamPackage =>
          Boolean(
            item &&
              typeof item === 'object' &&
              item.quiz &&
              Array.isArray(item.quiz.questions) &&
              item.quiz.questions.length > 0 &&
              item.config
          )
      )
      .map((item, idx) => ({
        ...item,
        id:
          typeof item.id === 'string' && item.id
            ? item.id
            : `staged_${Date.now()}_${idx}`,
        createdAt:
          typeof item.createdAt === 'string' && item.createdAt
            ? item.createdAt
            : new Date().toISOString(),
        config: {
          ...item.config,
          focusMode: item.config.focusMode || 'santai',
        },
      }));
  } catch {
    return [];
  }
}

export function saveStagedExams(items: StagedExamPackage[]): StagedExamPackage[] {
  const capped = items.slice(0, 20);
  try {
    localStorage.setItem(STAGED_EXAMS_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage quota errors cleanly
  }
  return capped;
}

export function addStagedExam(
  pkg: Omit<StagedExamPackage, 'id' | 'createdAt'> & {
    id?: string;
    createdAt?: string;
  }
): { items: StagedExamPackage[]; added: StagedExamPackage } {
  const current = loadStagedExams();
  const firstPrompt = pkg.quiz.questions[0]?.question || '';

  // For retakes or re-opening shared packages, avoid creating exact duplicates if already queued
  const duplicate =
    pkg.source && pkg.source !== 'generated'
      ? current.find(
          (item) =>
            item.quiz.title === pkg.quiz.title &&
            item.quiz.questions.length === pkg.quiz.questions.length &&
            (item.quiz.questions[0]?.question || '') === firstPrompt
        )
      : undefined;

  if (duplicate) {
    const refreshed: StagedExamPackage = {
      ...duplicate,
      config: {
        ...pkg.config,
        focusMode: pkg.config.focusMode || 'santai',
      },
      ...(pkg.sharedFrom ? { sharedFrom: pkg.sharedFrom } : {}),
    };
    const reordered = saveStagedExams([
      refreshed,
      ...current.filter((item) => item.id !== duplicate.id),
    ]);
    return { items: reordered, added: refreshed };
  }

  const created: StagedExamPackage = {
    id:
      pkg.id ||
      `staged_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: pkg.createdAt || new Date().toISOString(),
    quiz: pkg.quiz,
    config: {
      ...pkg.config,
      focusMode: pkg.config.focusMode || 'santai',
    },
    ...(pkg.sharedFrom ? { sharedFrom: pkg.sharedFrom } : {}),
    ...(pkg.source ? { source: pkg.source } : {}),
  };

  const updated = saveStagedExams([created, ...current]);
  return { items: updated, added: created };
}

export function removeStagedExam(id: string): StagedExamPackage[] {
  const updated = loadStagedExams().filter((item) => item.id !== id);
  return saveStagedExams(updated);
}

export function loadWeeklyTarget(): number {
  try {
    const raw = localStorage.getItem(WEEKLY_TARGET_STORAGE_KEY);
    if (!raw) return 3;
    const num = Number(raw);
    if (!Number.isFinite(num)) return 3;
    return Math.min(14, Math.max(1, Math.round(num)));
  } catch {
    return 3;
  }
}

export function saveWeeklyTarget(target: number): number {
  const clamped = Math.min(14, Math.max(1, Math.round(target)));
  try {
    localStorage.setItem(WEEKLY_TARGET_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage errors
  }
  return clamped;
}

export function loadReceivedPackages(): ReceivedSharedPackage[] {
  try {
    const raw = localStorage.getItem(RECEIVED_PACKAGES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveReceivedPackage(payload: SharedQuizPayload): ReceivedSharedPackage[] {
  const existing = loadReceivedPackages().filter(
    (item) =>
      !(
        item.payload.quiz.title === payload.quiz.title &&
        item.payload.exportedAt === payload.exportedAt
      )
  );
  const entry: ReceivedSharedPackage = {
    id: `pkg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    receivedAt: new Date().toISOString(),
    payload,
  };
  const updated = [entry, ...existing].slice(0, 30);
  try {
    localStorage.setItem(RECEIVED_PACKAGES_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors cleanly
  }
  return updated;
}

export function deleteReceivedPackage(id: string): ReceivedSharedPackage[] {
  const updated = loadReceivedPackages().filter((item) => item.id !== id);
  try {
    localStorage.setItem(RECEIVED_PACKAGES_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}

export function clearReceivedPackages(): ReceivedSharedPackage[] {
  try {
    localStorage.removeItem(RECEIVED_PACKAGES_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatReadableDurationId(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} jam`);
  if (minutes > 0) parts.push(`${minutes} menit`);
  if (seconds > 0 && hours === 0) parts.push(`${seconds} detik`);
  return parts.length > 0 ? parts.join(' ') : '0 detik';
}

export function formatDurationLabel(minutes: number): string {
  if (minutes <= 0) return 'Tanpa Batas Waktu';
  return `${minutes} Menit`;
}

export function formatDifficultyLabel(level: DifficultyLevel): string {
  switch (level) {
    case 'dasar':
      return 'Dasar';
    case 'menengah':
      return 'Menengah';
    case 'sulit':
      return 'Sulit / HOTS';
    case 'campuran':
      return 'Campuran Adaptif';
  }
}

export function formatLanguageLabel(mode: LanguageMode): string {
  switch (mode) {
    case 'otomatis':
      return 'Otomatis';
    case 'id':
      return 'Bahasa Indonesia';
    case 'en_id':
      return 'Soal Inggris · Pembahasan Indonesia';
    case 'jv_mix':
      return 'Bahasa Jawa (Latin & Aksara Jawa)';
    case 'jv_latin':
      return 'Bahasa Jawa (Latin)';
    case 'jv_aksara':
      return 'Bahasa Jawa (Aksara Jawa)';
    case 'ar_full':
      return 'Full Bahasa Arab';
    case 'ar_id':
    case 'ar_mix':
      return 'Campuran Indonesia–Arab';
    default:
      return 'Bahasa Indonesia';
  }
}

export function formatStudyModeLabel(mode: StudyMode): string {
  return mode === 'ujian' ? 'Mode Ujian (Pembahasan Akhir)' : 'Mode Belajar (Cek Langsung)';
}

export function formatDateId(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
