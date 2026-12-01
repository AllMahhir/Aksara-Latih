import express from 'express';
import http from 'http';
import dotenv from 'dotenv';
import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, ThinkingLevel, Type, type Part } from '@google/genai';
import type {
  AccessAuditEventType,
  AccessAuditLogItem,
  AdminDashboardData,
  AiAccessGrantView,
  AiAccessRequestView,
  AiAccessStatusResponse,
  AiAccessStatusState,
  AiUsageStatus,
  BattleChatMessage,
  BattleParticipantSummary,
  BattleRole,
  BattleRoomClientView,
  BattleStatus,
  BattleViolationEvent,
  BattleViolationType,
  BattleWinReason,
  DifficultyLevel,
  GeneratedQuiz,
  GenerationProgressState,
  GenerationProgressStep,
  LanguageMode,
  QuestionItem,
  QuestionType,
  QuizAnswerValue,
  QuizConfig,
  SharedQuizPayload,
  SharedSenderMeta,
  StudyFormulaItem,
  StudyGuideSummary,
  StudyMode,
} from './src/types/quiz.ts';
import {
  type AvoidQuestionSignature,
  isAnswerCorrect,
  isQuestionAnswered,
} from './src/utils/questionHelpers.ts';
import {
  hasMeaningfulVisualGeometry,
  sanitizeDiagramSvg,
  stripInlineSvgMarkup,
} from './src/utils/svgSanitizer.ts';
import {
  containsArabic,
  containsJavanese,
  normalizeFormulaRichText,
  normalizeLanguageMode,
  safeParseAiJson,
  validateAndEnrichQuestionWithFormulaFallback,
} from './src/utils/mathAndText.ts';
import {
  analyzeMaterialProfile,
  extractBlueprintsFromFiles,
  type MaterialDocumentProfile,
} from './src/utils/documentExtractor.ts';
import {
  buildRagIndex,
  formatRagContextForPrompt,
  retrieveRagContext,
  type RagIndex,
  type RagSourceDocument,
} from './src/utils/ragEngine.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_QUESTIONS = 50;
const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB per file
const MAX_FILES = 5;
const DAILY_AI_LIMIT = 5;
const SHARE_DATA_DIR = path.resolve(__dirname, '.aksara_data');
const DAILY_USAGE_FILE = path.resolve(SHARE_DATA_DIR, 'daily-usage.json');

interface DailyUsageRecord {
  dateKey: string;
  used: number;
}

const dailyUsageStore = new Map<string, DailyUsageRecord>();
let usagePersistQueue: Promise<void> = Promise.resolve();

function getDefaultJakartaDateKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

function resolveClientDateKey(req: express.Request): string {
  const headerDate = String(req.header('x-aksara-date-key') || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(headerDate)) {
    const middayMs = Date.parse(`${headerDate}T12:00:00Z`);
    if (Number.isFinite(middayMs) && Math.abs(middayMs - Date.now()) <= 36 * 60 * 60 * 1000) {
      return headerDate;
    }
  }
  return getDefaultJakartaDateKey();
}

function resolveClientTzOffset(req: express.Request): number {
  const raw = req.header('x-aksara-tz-offset');
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= -840 && parsed <= 840) {
      return Math.round(parsed);
    }
  }
  return -420; // Default Asia/Jakarta (UTC+7 -> getTimezoneOffset() = -420)
}

function resolveClientMinUsed(req: express.Request): number {
  const raw = req.header('x-aksara-client-used');
  if (!raw) return 0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(DAILY_AI_LIMIT, Math.floor(parsed));
}

function getNextMidnightIsoForDateKey(dateKey: string, tzOffsetMinutes = -420): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    const tomorrow = new Date();
    tomorrow.setHours(24, 0, 0, 0);
    return tomorrow.toISOString();
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const nextMidnightUtcMs = Date.UTC(y, m - 1, d + 1, 0, 0, 0) + tzOffsetMinutes * 60_000;
  return new Date(nextMidnightUtcMs).toISOString();
}

function schedulePersistDailyUsage(): void {
  if (!DAILY_USAGE_FILE.startsWith(SHARE_DATA_DIR + path.sep)) {
    return;
  }
  const nowMs = Date.now();
  const entries: Array<[string, DailyUsageRecord]> = [];
  for (const [key, rec] of dailyUsageStore.entries()) {
    const recMs = Date.parse(`${rec.dateKey}T12:00:00Z`);
    if (Number.isFinite(recMs) && nowMs - recMs <= 3 * 24 * 60 * 60 * 1000) {
      entries.push([key, rec]);
    }
  }
  const payload = Object.fromEntries(entries);
  usagePersistQueue = usagePersistQueue
    .then(async () => {
      await fsPromises.mkdir(SHARE_DATA_DIR, { recursive: true });
      const tmpFile = path.resolve(SHARE_DATA_DIR, `daily-usage.${process.pid}.tmp`);
      if (!tmpFile.startsWith(SHARE_DATA_DIR + path.sep)) {
        return;
      }
      await fsPromises.writeFile(tmpFile, JSON.stringify(payload), 'utf8');
      await fsPromises.rename(tmpFile, DAILY_USAGE_FILE);
    })
    .catch((err) => {
      console.warn('Failed to persist daily usage:', err instanceof Error ? err.message : err);
    });
}

function loadDailyUsageFromDisk(): void {
  try {
    if (!DAILY_USAGE_FILE.startsWith(SHARE_DATA_DIR + path.sep)) {
      return;
    }
    if (!fs.existsSync(DAILY_USAGE_FILE)) {
      return;
    }
    const raw = fs.readFileSync(DAILY_USAGE_FILE, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return;

    const nowMs = Date.now();
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue;
      const rec = value as Partial<DailyUsageRecord>;
      if (
        typeof rec.dateKey === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(rec.dateKey) &&
        typeof rec.used === 'number' &&
        Number.isFinite(rec.used)
      ) {
        const recMs = Date.parse(`${rec.dateKey}T12:00:00Z`);
        if (Number.isFinite(recMs) && nowMs - recMs <= 3 * 24 * 60 * 60 * 1000) {
          dailyUsageStore.set(key, {
            dateKey: rec.dateKey,
            used: Math.min(DAILY_AI_LIMIT, Math.max(0, Math.floor(rec.used))),
          });
        }
      }
    }
  } catch (err) {
    console.warn('Could not load saved daily usage:', err instanceof Error ? err.message : err);
  }
}

function resolveClientKey(req: express.Request): string {
  const headerId = String(req.header('x-aksara-client-id') || '').trim();
  if (headerId && /^[a-zA-Z0-9_-]{8,80}$/.test(headerId)) {
    return `cid:${headerId}`;
  }
  return `ip:${req.ip || 'unknown'}`;
}

function getUsageStatus(
  clientKey: string,
  dateKey = getDefaultJakartaDateKey(),
  minKnownUsed = 0,
  tzOffsetMinutes = -420
): AiUsageStatus {
  const limit = DAILY_AI_LIMIT;
  const existing = dailyUsageStore.get(clientKey);
  const existingUsed = existing && existing.dateKey === dateKey ? Math.max(0, existing.used) : 0;
  const reconciledUsed = Math.min(limit, Math.max(existingUsed, minKnownUsed));

  if (!existing || existing.dateKey !== dateKey || existing.used !== reconciledUsed) {
    dailyUsageStore.set(clientKey, { dateKey, used: reconciledUsed });
    if (reconciledUsed > 0) {
      schedulePersistDailyUsage();
    }
  }

  return {
    dateKey,
    used: reconciledUsed,
    limit,
    remaining: Math.max(0, limit - reconciledUsed),
    resetAt: getNextMidnightIsoForDateKey(dateKey, tzOffsetMinutes),
  };
}

function recordUsageSuccess(
  clientKey: string,
  dateKey = getDefaultJakartaDateKey(),
  minKnownUsed = 0,
  tzOffsetMinutes = -420
): AiUsageStatus {
  const limit = DAILY_AI_LIMIT;
  const current = dailyUsageStore.get(clientKey);
  const currentUsed = current && current.dateKey === dateKey ? Math.max(0, current.used) : 0;
  const baseUsed = Math.max(currentUsed, minKnownUsed);
  const nextUsed = Math.min(limit, baseUsed + 1);
  dailyUsageStore.set(clientKey, { dateKey, used: nextUsed });
  schedulePersistDailyUsage();
  return getUsageStatus(clientKey, dateKey, nextUsed, tzOffsetMinutes);
}

function getAdminUnlimitedUsageStatus(
  dateKey = getDefaultJakartaDateKey(),
  tzOffsetMinutes = -420
): AiUsageStatus {
  return {
    dateKey,
    used: 0,
    limit: DAILY_AI_LIMIT,
    remaining: DAILY_AI_LIMIT,
    resetAt: getNextMidnightIsoForDateKey(dateKey, tzOffsetMinutes),
    unlimited: true,
  };
}

// =========================================================
// AI ACCESS CONTROL & ADMIN MANAGEMENT STORE
// =========================================================
const ACCESS_CONTROL_FILE = path.resolve(SHARE_DATA_DIR, 'access-control.json');
const ADMIN_SIGNING_KEY_FILE = path.resolve(SHARE_DATA_DIR, 'admin-signing.key');
const ACCESS_COOKIE_NAME = 'aksara_uid';
const ACCESS_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const REQUEST_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_ADMIN_SESSIONS = 50;
const MAX_REVOKED_ADMIN_TOKENS = 200;
const ADMIN_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_LOGIN_MAX_ATTEMPTS = 5;
const MAX_AUDIT_LOGS = 500;
const BATTLE_COUNTDOWN_MS = 3000;

interface StoredAdminSessionRecord {
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAtMs?: number | null;
}

interface VerifiedAdminSession {
  tokenHash: string;
  version: 1 | 2;
  createdAt: string;
  lastSeenAt: string;
  persistent: true;
}

interface StoredUserSessionRecord {
  sessionId: string;
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
}

interface StoredAccessRequest {
  id: string;
  sessionId: string;
  alias: string;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt?: string;
  rejectionReason?: string;
}

interface StoredAccessGrant {
  sessionId: string;
  requestId: string;
  alias: string;
  initialQuota: number;
  remainingQuota: number;
  generatedCount: number;
  approvedAt: string;
  expiresAt: string;
  revokedAt?: string;
  expiredLoggedAt?: string;
}

interface PersistedAccessControlState {
  adminPasswordHash: string | null;
  overriddenEnvDigest: string | null;
  adminSessions: Record<string, StoredAdminSessionRecord>;
  revokedAdminTokens: string[];
  sessions: Record<string, StoredUserSessionRecord>;
  requests: StoredAccessRequest[];
  grants: Record<string, StoredAccessGrant>;
  auditLogs: AccessAuditLogItem[];
}

const accessState: PersistedAccessControlState = {
  adminPasswordHash: null,
  overriddenEnvDigest: null,
  adminSessions: {},
  revokedAdminTokens: [],
  sessions: {},
  requests: [],
  grants: {},
  auditLogs: [],
};

let cachedAdminSigningKey: Buffer | null = null;
let accessPersistQueue: Promise<void> = Promise.resolve();
const adminLoginAttempts = new Map<
  string,
  { failures: number; firstFailureMs: number; lockedUntilMs: number }
>();
const processedGenNonces = new Map<string, number>();

function writeJsonFileAtomicSync(targetFile: string, prefix: string, data: unknown): void {
  if (!targetFile.startsWith(SHARE_DATA_DIR + path.sep)) return;
  fs.mkdirSync(SHARE_DATA_DIR, { recursive: true });
  const tmpFile = path.resolve(SHARE_DATA_DIR, `${prefix}.${process.pid}.${Date.now()}.tmp`);
  if (!tmpFile.startsWith(SHARE_DATA_DIR + path.sep)) return;
  fs.writeFileSync(tmpFile, JSON.stringify(data), 'utf8');
  fs.renameSync(tmpFile, targetFile);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hashAdminSecretScrypt(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyAdminSecretScrypt(candidate: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(candidate, salt, 64);
    const target = Buffer.from(hexHash, 'hex');
    if (derived.length !== target.length) return false;
    return crypto.timingSafeEqual(derived, target);
  } catch {
    return false;
  }
}

function constantTimeCompareStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function getConfiguredEnvAdminCode(): string {
  return String(process.env.ADMIN_ACCESS_CODE || '').trim();
}

function getAdminTokenSigningKey(): Buffer {
  if (cachedAdminSigningKey) return cachedAdminSigningKey;

  const envSessionSecret = String(process.env.ADMIN_SESSION_SECRET || '').trim();
  const appScope = String(
    process.env.APPLET_ID || process.env.K_SERVICE || 'aksara-latih'
  ).trim();

  if (envSessionSecret) {
    cachedAdminSigningKey = crypto
      .createHmac('sha256', envSessionSecret)
      .update(`aksara-latih:admin-token-v2:${appScope}`, 'utf8')
      .digest();
    return cachedAdminSigningKey;
  }

  const envAdminCode = getConfiguredEnvAdminCode();
  if (envAdminCode) {
    cachedAdminSigningKey = crypto
      .createHmac('sha256', envAdminCode)
      .update(`aksara-latih:admin-token-v2:${appScope}`, 'utf8')
      .digest();
    return cachedAdminSigningKey;
  }

  const geminiKeys = getConfiguredGeminiApiKeys();
  if (geminiKeys.length > 0) {
    cachedAdminSigningKey = crypto
      .createHmac('sha256', geminiKeys[0])
      .update(`aksara-latih:admin-token-v2:${appScope}`, 'utf8')
      .digest();
    return cachedAdminSigningKey;
  }

  try {
    if (ADMIN_SIGNING_KEY_FILE.startsWith(SHARE_DATA_DIR + path.sep)) {
      if (fs.existsSync(ADMIN_SIGNING_KEY_FILE)) {
        const hex = fs.readFileSync(ADMIN_SIGNING_KEY_FILE, 'utf8').trim();
        if (/^[a-f0-9]{64}$/i.test(hex)) {
          cachedAdminSigningKey = Buffer.from(hex, 'hex');
          return cachedAdminSigningKey;
        }
      }
      fs.mkdirSync(SHARE_DATA_DIR, { recursive: true });
      const generated = crypto.randomBytes(32);
      fs.writeFileSync(ADMIN_SIGNING_KEY_FILE, generated.toString('hex'), {
        encoding: 'utf8',
        mode: 0o600,
      });
      cachedAdminSigningKey = generated;
      return cachedAdminSigningKey;
    }
  } catch {
    // Fall back to in-memory key if disk is read-only
  }

  cachedAdminSigningKey = crypto.randomBytes(32);
  return cachedAdminSigningKey;
}

function getActiveAdminPassDigest(): string {
  const envCode = getConfiguredEnvAdminCode();
  const envDigest = envCode ? sha256Hex(envCode) : null;

  if (
    accessState.adminPasswordHash &&
    (!envDigest || accessState.overriddenEnvDigest === envDigest)
  ) {
    return sha256Hex(`hash:${accessState.adminPasswordHash}`).slice(0, 24);
  }
  if (envDigest) {
    return sha256Hex(`env:${envDigest}`).slice(0, 24);
  }
  if (accessState.adminPasswordHash) {
    return sha256Hex(`hash:${accessState.adminPasswordHash}`).slice(0, 24);
  }
  return 'unconfigured';
}

function isAdminSetupNeeded(): boolean {
  const envCode = getConfiguredEnvAdminCode();
  return !envCode && !accessState.adminPasswordHash;
}

function verifyAdminPasscode(candidate: string): boolean {
  const cleanCandidate = String(candidate || '');
  if (!cleanCandidate) return false;
  const envCode = getConfiguredEnvAdminCode();
  const envDigest = envCode ? sha256Hex(envCode) : null;

  // If an in-app stored hash exists and either no env override changed since it was set, use stored hash.
  if (
    accessState.adminPasswordHash &&
    (!envDigest || accessState.overriddenEnvDigest === envDigest)
  ) {
    return verifyAdminSecretScrypt(cleanCandidate, accessState.adminPasswordHash);
  }

  // Otherwise validate against configured backend env secret
  if (envCode) {
    return constantTimeCompareStrings(cleanCandidate, envCode);
  }

  if (accessState.adminPasswordHash) {
    return verifyAdminSecretScrypt(cleanCandidate, accessState.adminPasswordHash);
  }
  return false;
}

function loadAccessControlFromDisk(): void {
  try {
    if (!ACCESS_CONTROL_FILE.startsWith(SHARE_DATA_DIR + path.sep)) return;
    if (!fs.existsSync(ACCESS_CONTROL_FILE)) return;
    const raw = fs.readFileSync(ACCESS_CONTROL_FILE, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Partial<PersistedAccessControlState>;
    if (!parsed || typeof parsed !== 'object') return;

    if (typeof parsed.adminPasswordHash === 'string') {
      accessState.adminPasswordHash = parsed.adminPasswordHash;
    }
    if (typeof parsed.overriddenEnvDigest === 'string') {
      accessState.overriddenEnvDigest = parsed.overriddenEnvDigest;
    }
    if (parsed.adminSessions && typeof parsed.adminSessions === 'object') {
      const loadedSessions: Record<string, StoredAdminSessionRecord> = {};
      for (const [key, rec] of Object.entries(parsed.adminSessions)) {
        if (rec && typeof rec === 'object' && typeof rec.tokenHash === 'string') {
          loadedSessions[key] = rec;
        }
      }
      accessState.adminSessions = loadedSessions;
    }
    if (Array.isArray(parsed.revokedAdminTokens)) {
      accessState.revokedAdminTokens = parsed.revokedAdminTokens
        .filter((h): h is string => typeof h === 'string' && /^[a-f0-9]{64}$/i.test(h))
        .slice(-MAX_REVOKED_ADMIN_TOKENS);
    }
    if (parsed.sessions && typeof parsed.sessions === 'object') {
      accessState.sessions = parsed.sessions;
    }
    if (Array.isArray(parsed.requests)) {
      accessState.requests = parsed.requests;
    }
    if (parsed.grants && typeof parsed.grants === 'object') {
      accessState.grants = parsed.grants;
    }
    if (Array.isArray(parsed.auditLogs)) {
      accessState.auditLogs = parsed.auditLogs.slice(0, MAX_AUDIT_LOGS);
    }
  } catch (err) {
    console.warn(
      'Could not load access control store:',
      err instanceof Error ? err.message : err
    );
  }
}

function buildAccessControlSnapshot(): PersistedAccessControlState {
  return {
    adminPasswordHash: accessState.adminPasswordHash,
    overriddenEnvDigest: accessState.overriddenEnvDigest,
    adminSessions: accessState.adminSessions,
    revokedAdminTokens: accessState.revokedAdminTokens.slice(-MAX_REVOKED_ADMIN_TOKENS),
    sessions: accessState.sessions,
    requests: accessState.requests,
    grants: accessState.grants,
    auditLogs: accessState.auditLogs.slice(0, MAX_AUDIT_LOGS),
  };
}

function persistAccessControlSync(): void {
  try {
    writeJsonFileAtomicSync(ACCESS_CONTROL_FILE, 'access-control', buildAccessControlSnapshot());
  } catch (err) {
    console.warn(
      'Failed to sync persist access control store:',
      err instanceof Error ? err.message : err
    );
  }
}

function schedulePersistAccessControl(): void {
  if (!ACCESS_CONTROL_FILE.startsWith(SHARE_DATA_DIR + path.sep)) return;
  const snapshot = buildAccessControlSnapshot();
  accessPersistQueue = accessPersistQueue
    .then(async () => {
      await fsPromises.mkdir(SHARE_DATA_DIR, { recursive: true });
      const tmpFile = path.resolve(SHARE_DATA_DIR, `access-control.${process.pid}.tmp`);
      if (!tmpFile.startsWith(SHARE_DATA_DIR + path.sep)) return;
      await fsPromises.writeFile(tmpFile, JSON.stringify(snapshot), 'utf8');
      await fsPromises.rename(tmpFile, ACCESS_CONTROL_FILE);
    })
    .catch((err) => {
      console.warn(
        'Failed to persist access control store:',
        err instanceof Error ? err.message : err
      );
    });
}

function appendAuditLog(
  type: AccessAuditEventType,
  message: string,
  extras?: { alias?: string; requestId?: string; meta?: Record<string, string | number> }
): void {
  const entry: AccessAuditLogItem = {
    id: `AUD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    type,
    timestamp: new Date().toISOString(),
    ...(extras?.alias ? { alias: extras.alias } : {}),
    ...(extras?.requestId ? { requestId: extras.requestId } : {}),
    ...(extras?.meta ? { meta: extras.meta } : {}),
    message,
  };
  accessState.auditLogs = [entry, ...accessState.auditLogs].slice(0, MAX_AUDIT_LOGS);
}

function generateRequestId(): string {
  for (let i = 0; i < 20; i++) {
    let suffix = '';
    for (let j = 0; j < 6; j++) {
      suffix += REQUEST_ID_ALPHABET[crypto.randomInt(0, REQUEST_ID_ALPHABET.length)];
    }
    const candidate = `REQ-${suffix}`;
    if (!accessState.requests.some((r) => r.id === candidate)) {
      return candidate;
    }
  }
  return `REQ-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = String(req.headers.cookie || '');
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: express.Request): boolean {
  if (req.secure) return true;
  const proto = String(req.header('x-forwarded-proto') || '').split(',')[0]?.trim().toLowerCase();
  return proto === 'https';
}

function setAccessSessionCookie(
  req: express.Request,
  res: express.Response,
  sessionId: string,
  rawToken: string
): void {
  const value = encodeURIComponent(`${sessionId}.${rawToken}`);
  const parts = [
    `${ACCESS_COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${ACCESS_SESSION_TTL_SECONDS}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function resolveValidAccessSessionId(req: express.Request): string | null {
  const cookies = parseCookies(req);
  const raw = cookies[ACCESS_COOKIE_NAME];
  if (!raw) return null;
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const sessionId = raw.slice(0, dotIdx).trim();
  const rawSecret = raw.slice(dotIdx + 1).trim();
  if (!sessionId || !rawSecret) return null;

  const rec = accessState.sessions[sessionId];
  if (!rec) return null;

  const candidateBuf = crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
  const storedBuf = Buffer.from(rec.tokenHash, 'hex');
  if (candidateBuf.length !== storedBuf.length) return null;
  if (!crypto.timingSafeEqual(candidateBuf, storedBuf)) return null;

  rec.lastSeenAt = new Date().toISOString();
  return sessionId;
}

function ensureAccessSessionId(req: express.Request, res: express.Response): string {
  const existing = resolveValidAccessSessionId(req);
  if (existing) return existing;

  const sessionId = crypto.randomUUID();
  const rawSecret = crypto.randomBytes(32).toString('hex');
  const nowIso = new Date().toISOString();
  accessState.sessions[sessionId] = {
    sessionId,
    tokenHash: sha256Hex(rawSecret),
    createdAt: nowIso,
    lastSeenAt: nowIso,
  };
  setAccessSessionCookie(req, res, sessionId, rawSecret);
  schedulePersistAccessControl();
  return sessionId;
}

function verifyMutationCsrf(req: express.Request): boolean {
  const customHeader = String(req.header('x-requested-with') || '').trim();
  if (customHeader === 'AksaraLatih') return true;

  const origin = String(req.header('origin') || '').trim();
  const host = String(req.header('x-forwarded-host') || req.header('host') || '').trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

function computeGrantStatus(grant: StoredAccessGrant, nowMs = Date.now()): AiAccessGrantView['status'] {
  if (grant.revokedAt) return 'revoked';
  const expMs = Date.parse(grant.expiresAt);
  if (!Number.isFinite(expMs) || expMs <= nowMs) return 'expired';
  if (grant.remainingQuota <= 0) return 'exhausted';
  return 'active';
}

function reconcileGrantExpiries(): boolean {
  const nowMs = Date.now();
  let changed = false;
  for (const grant of Object.values(accessState.grants)) {
    if (!grant.revokedAt && !grant.expiredLoggedAt && Date.parse(grant.expiresAt) <= nowMs) {
      grant.expiredLoggedAt = new Date(nowMs).toISOString();
      appendAuditLog('access_expired', `Masa berlaku akses AI untuk ${grant.alias} telah berakhir.`, {
        alias: grant.alias,
        requestId: grant.requestId,
      });
      changed = true;
    }
  }
  return changed;
}

function toGrantView(grant: StoredAccessGrant): AiAccessGrantView {
  return {
    sessionId: grant.sessionId,
    requestId: grant.requestId,
    alias: grant.alias,
    initialQuota: grant.initialQuota,
    remainingQuota: grant.remainingQuota,
    generatedCount: grant.generatedCount,
    approvedAt: grant.approvedAt,
    expiresAt: grant.expiresAt,
    ...(grant.revokedAt ? { revokedAt: grant.revokedAt } : {}),
    status: computeGrantStatus(grant),
  };
}

function toRequestView(reqItem: StoredAccessRequest): AiAccessRequestView {
  return {
    id: reqItem.id,
    alias: reqItem.alias,
    ...(reqItem.reason ? { reason: reqItem.reason } : {}),
    status: reqItem.status,
    createdAt: reqItem.createdAt,
    ...(reqItem.reviewedAt ? { reviewedAt: reqItem.reviewedAt } : {}),
    ...(reqItem.rejectionReason ? { rejectionReason: reqItem.rejectionReason } : {}),
  };
}

function buildUserAccessStatus(sessionId: string | null): AiAccessStatusResponse {
  if (reconcileGrantExpiries()) {
    schedulePersistAccessControl();
  }
  if (!sessionId) {
    return { status: 'none', hasSession: false, activeGrant: null, latestRequest: null };
  }

  const sessionRequests = accessState.requests
    .filter((r) => r.sessionId === sessionId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const latestRequest = sessionRequests[0] || null;
  const pendingRequest = sessionRequests.find((r) => r.status === 'pending') || null;
  const grant = accessState.grants[sessionId] || null;
  const grantView = grant ? toGrantView(grant) : null;

  let status: AiAccessStatusState = 'none';
  if (grantView && grantView.status === 'active') {
    status = 'active';
  } else if (pendingRequest) {
    status = 'pending';
  } else if (grantView) {
    // Check if there is a rejected request newer than the last grant event
    const grantRefMs = Math.max(
      Date.parse(grant!.approvedAt) || 0,
      Date.parse(grant!.revokedAt || '') || 0
    );
    if (
      latestRequest &&
      latestRequest.status === 'rejected' &&
      Date.parse(latestRequest.createdAt) > grantRefMs
    ) {
      status = 'rejected';
    } else {
      status = grantView.status;
    }
  } else if (latestRequest && latestRequest.status === 'rejected') {
    status = 'rejected';
  }

  return {
    status,
    hasSession: true,
    activeGrant: grantView,
    latestRequest: latestRequest ? toRequestView(latestRequest) : null,
  };
}

function buildAdminDashboardData(): AdminDashboardData {
  if (reconcileGrantExpiries()) {
    schedulePersistAccessControl();
  }
  const grants = Object.values(accessState.grants)
    .map(toGrantView)
    .sort((a, b) => Date.parse(b.approvedAt) - Date.parse(a.approvedAt));
  const requests = [...accessState.requests]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(toRequestView);

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const activeCount = grants.filter((g) => g.status === 'active').length;
  const totalPackagesGenerated = grants.reduce((sum, g) => sum + g.generatedCount, 0);

  return {
    summary: {
      pendingCount,
      activeCount,
      totalPackagesGenerated,
    },
    requests,
    grants,
    auditLogs: accessState.auditLogs.slice(0, MAX_AUDIT_LOGS),
  };
}

function extractAdminBearerToken(req: express.Request): string | null {
  const auth = String(req.header('authorization') || '').trim();
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

function createAdminSessionRecord(): { token: string; persistent: true; expiresAt: null } {
  const nowMs = Date.now();
  const payload = {
    v: 2 as const,
    iat: nowMs,
    jti: crypto.randomBytes(12).toString('hex'),
    p: getActiveAdminPassDigest(),
  };
  const payloadB64Url = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigHex = crypto
    .createHmac('sha256', getAdminTokenSigningKey())
    .update(payloadB64Url, 'utf8')
    .digest('hex');
  const token = `adm2.${payloadB64Url}.${sigHex}`;
  const tokenHash = sha256Hex(token);
  const nowIso = new Date(nowMs).toISOString();

  accessState.adminSessions[tokenHash] = {
    tokenHash,
    createdAt: nowIso,
    lastSeenAt: nowIso,
    expiresAtMs: null,
  };

  // Cap stored admin session metadata entries to prevent unbounded growth
  const entries = Object.entries(accessState.adminSessions).sort(
    (a, b) => (Date.parse(b[1].lastSeenAt) || 0) - (Date.parse(a[1].lastSeenAt) || 0)
  );
  if (entries.length > MAX_ADMIN_SESSIONS) {
    for (const [oldKey] of entries.slice(MAX_ADMIN_SESSIONS)) {
      delete accessState.adminSessions[oldKey];
    }
  }

  persistAccessControlSync();
  return {
    token,
    persistent: true,
    expiresAt: null,
  };
}

function verifyStatelessAdminToken(token: string): VerifiedAdminSession | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'adm2') return null;
  const [, payloadB64Url, sigHex] = parts;
  if (!payloadB64Url || !/^[a-f0-9]{64}$/i.test(sigHex)) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getAdminTokenSigningKey())
      .update(payloadB64Url, 'utf8')
      .digest();
    const providedSig = Buffer.from(sigHex, 'hex');
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const decoded = JSON.parse(
      Buffer.from(payloadB64Url, 'base64url').toString('utf8')
    ) as { v?: unknown; iat?: unknown; jti?: unknown; p?: unknown };
    if (
      !decoded ||
      decoded.v !== 2 ||
      typeof decoded.iat !== 'number' ||
      !Number.isFinite(decoded.iat) ||
      typeof decoded.p !== 'string'
    ) {
      return null;
    }

    const activeDigest = getActiveAdminPassDigest();
    if (activeDigest === 'unconfigured' || !constantTimeCompareStrings(decoded.p, activeDigest)) {
      return null;
    }

    return {
      tokenHash: sha256Hex(token),
      version: 2,
      createdAt: new Date(decoded.iat).toISOString(),
      lastSeenAt: new Date().toISOString(),
      persistent: true,
    };
  } catch {
    return null;
  }
}

function verifyAdminSessionToken(token: string | null): VerifiedAdminSession | null {
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  if (accessState.revokedAdminTokens.includes(tokenHash)) {
    return null;
  }

  if (token.startsWith('adm2.')) {
    return verifyStatelessAdminToken(token);
  }

  const rec = accessState.adminSessions[tokenHash];
  if (!rec) {
    return null;
  }

  const nowMs = Date.now();
  const lastSeenMs = Date.parse(rec.lastSeenAt) || 0;
  if (nowMs - lastSeenMs > 60 * 60 * 1000) {
    rec.lastSeenAt = new Date(nowMs).toISOString();
    rec.expiresAtMs = null;
    schedulePersistAccessControl();
  }
  return {
    tokenHash: rec.tokenHash,
    version: 1,
    createdAt: rec.createdAt,
    lastSeenAt: rec.lastSeenAt,
    persistent: true,
  };
}

function isAdminRequestAuthenticated(req: express.Request): boolean {
  return Boolean(verifyAdminSessionToken(extractAdminBearerToken(req)));
}

function requireAdminAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!isAdminRequestAuthenticated(req)) {
    res.status(401).json({ error: 'Sesi admin diperlukan atau telah berakhir. Silakan login kembali.' });
    return;
  }
  next();
}

loadAccessControlFromDisk();

// =========================================================
// SHORT-CODE PACKAGE SHARE STORE (PERSISTENT ON DISK)
// =========================================================
const SHARE_DATA_FILE = path.resolve(SHARE_DATA_DIR, 'shared-packages.json');
const SHORT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const SHORT_CODE_REGEX = /^AKS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
const SHARE_TTL_MS = 24 * 60 * 60 * 1000; // 1 day (24 hours)
const MAX_STORED_SHARED_PACKAGES = 500;
const MAX_SHARE_PAYLOAD_BYTES = 1_500_000;

interface StoredShareRecord {
  code: string;
  digest: string;
  payload: SharedQuizPayload;
  createdAt: string;
  expiresAt: string;
  lastAccessedAt: string;
}

const shareStore = new Map<string, StoredShareRecord>();
const shareDigestIndex = new Map<string, string>();
let persistQueue: Promise<void> = Promise.resolve();

function generateRandomShortCode(): string {
  for (let attempt = 0; attempt < 25; attempt++) {
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += SHORT_CODE_ALPHABET[crypto.randomInt(0, SHORT_CODE_ALPHABET.length)];
    }
    const candidate = `AKS-${suffix}`;
    if (!shareStore.has(candidate)) {
      return candidate;
    }
  }
  throw new Error('Gagal menghasilkan kode berbagi unik.');
}

function pruneExpiredShareRecords(): boolean {
  const now = Date.now();
  let removed = false;
  for (const [code, record] of shareStore.entries()) {
    const exp = Date.parse(record.expiresAt);
    if (!Number.isFinite(exp) || exp <= now) {
      shareStore.delete(code);
      if (shareDigestIndex.get(record.digest) === code) {
        shareDigestIndex.delete(record.digest);
      }
      removed = true;
    }
  }
  return removed;
}

function loadShareStoreFromDisk(): void {
  try {
    if (!SHARE_DATA_FILE.startsWith(SHARE_DATA_DIR + path.sep)) {
      return;
    }
    if (!fs.existsSync(SHARE_DATA_FILE)) {
      return;
    }
    const raw = fs.readFileSync(SHARE_DATA_FILE, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;

    const now = Date.now();
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.code === 'string' &&
        SHORT_CODE_REGEX.test(item.code) &&
        typeof item.digest === 'string' &&
        item.payload &&
        typeof item.expiresAt === 'string' &&
        Date.parse(item.expiresAt) > now
      ) {
        const rec = item as StoredShareRecord;
        shareStore.set(rec.code, rec);
        shareDigestIndex.set(rec.digest, rec.code);
      }
    }
  } catch (err) {
    console.warn('Could not load saved shared packages:', err instanceof Error ? err.message : err);
  }
}

function isPlaceholderFormulaServer(value: string): boolean {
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

function sanitizeStudyGuideServer(raw: unknown): StudyGuideSummary | undefined {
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
          if (isPlaceholderFormulaServer(formula) && isPlaceholderFormulaServer(label)) return null;
          if (isPlaceholderFormulaServer(formula)) return null;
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

function persistShareStoreSync(): void {
  try {
    writeJsonFileAtomicSync(SHARE_DATA_FILE, 'shared-packages', Array.from(shareStore.values()));
  } catch (err) {
    console.warn('Failed to sync persist shared packages:', err instanceof Error ? err.message : err);
  }
}

function schedulePersistShareStore(): void {
  if (!SHARE_DATA_FILE.startsWith(SHARE_DATA_DIR + path.sep)) {
    return;
  }
  const snapshot = Array.from(shareStore.values());
  persistQueue = persistQueue
    .then(async () => {
      await fsPromises.mkdir(SHARE_DATA_DIR, { recursive: true });
      const tmpFile = path.resolve(SHARE_DATA_DIR, `shared-packages.${process.pid}.tmp`);
      if (!tmpFile.startsWith(SHARE_DATA_DIR + path.sep)) {
        return;
      }
      await fsPromises.writeFile(tmpFile, JSON.stringify(snapshot), 'utf8');
      await fsPromises.rename(tmpFile, SHARE_DATA_FILE);
    })
    .catch((err) => {
      console.warn('Failed to persist shared packages:', err instanceof Error ? err.message : err);
    });
}

function sanitizeSharedPayloadForStorage(raw: unknown): SharedQuizPayload {
  const parsed = (raw || {}) as Partial<SharedQuizPayload>;
  if (!parsed || typeof parsed !== 'object' || !parsed.quiz || typeof parsed.quiz !== 'object') {
    throw new Error('Payload paket soal tidak valid.');
  }

  const rawQuestions = parsed.quiz.questions;
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0 || rawQuestions.length > MAX_QUESTIONS) {
    throw new Error('Paket soal harus berisi 1 hingga 50 pertanyaan.');
  }

  const sanitizedQuestions: QuestionItem[] = rawQuestions.map((item, idx) => {
    const q = (item || {}) as Partial<QuestionItem>;
    const qType: QuestionType =
      q.questionType === 'pg_kompleks'
        ? 'pg_kompleks'
        : q.questionType === 'benar_salah'
          ? 'benar_salah'
          : 'pg_tunggal';

    const rawOpts = Array.isArray(q.options)
      ? q.options.map((o) => String(o ?? '').trim().slice(0, 1000))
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

    const passageStripped = stripInlineSvgMarkup(
      typeof q.passage === 'string' ? q.passage.slice(0, 12000) : ''
    );
    const questionStripped = stripInlineSvgMarkup(
      String(q.question || `Soal ${idx + 1}`).slice(0, 4000)
    );
    const explanationStripped = stripInlineSvgMarkup(
      String(q.explanation || 'Pembahasan tidak tersedia.').slice(0, 6000)
    );

    const cleanChapterTag =
      typeof q.chapterTag === 'string' ? q.chapterTag.trim().slice(0, 120) : '';
    const candidateSvg = sanitizeDiagramSvg(
      q.diagramSvg || questionStripped.extractedSvg || passageStripped.extractedSvg
    );
    const cleanDiagramSvg = hasMeaningfulVisualGeometry(candidateSvg) ? candidateSvg : '';
    const cleanDiagramCaption =
      cleanDiagramSvg && typeof q.diagramCaption === 'string'
        ? q.diagramCaption.trim().slice(0, 300)
        : '';

    if (qType === 'benar_salah') {
      return validateAndEnrichQuestionWithFormulaFallback({
        id: idx + 1,
        questionType: 'benar_salah',
        passage: passageStripped.cleanText,
        question: questionStripped.cleanText || `Soal ${idx + 1}`,
        options: ['Benar', 'Salah'],
        correctIndex: Math.round(Number(q.correctIndex) || 0) === 1 ? 1 : 0,
        explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia.',
        conceptTag: String(q.conceptTag || 'Umum').trim().slice(0, 120),
        ...(cleanChapterTag ? { chapterTag: cleanChapterTag } : {}),
        difficultyLabel,
        ...(cleanDiagramSvg ? { diagramSvg: cleanDiagramSvg } : {}),
        ...(cleanDiagramCaption ? { diagramCaption: cleanDiagramCaption } : {}),
      });
    }

    const paddedOpts: string[] = [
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
        options: paddedOpts,
        correctIndex: safeIndices[0],
        correctIndices: safeIndices,
        explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia.',
        conceptTag: String(q.conceptTag || 'Umum').trim().slice(0, 120),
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
      options: paddedOpts,
      correctIndex: Math.max(0, Math.min(4, Math.round(Number(q.correctIndex) || 0))),
      explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia.',
      conceptTag: String(q.conceptTag || 'Umum').trim().slice(0, 120),
      ...(cleanChapterTag ? { chapterTag: cleanChapterTag } : {}),
      difficultyLabel,
      ...(cleanDiagramSvg ? { diagramSvg: cleanDiagramSvg } : {}),
      ...(cleanDiagramCaption ? { diagramCaption: cleanDiagramCaption } : {}),
    });
  });

  const rawCfg = (parsed.config || {}) as Partial<QuizConfig>;
  const difficulty: DifficultyLevel = ['dasar', 'menengah', 'sulit', 'campuran'].includes(
    String(rawCfg.difficulty)
  )
    ? (rawCfg.difficulty as DifficultyLevel)
    : 'menengah';
  const languageMode: LanguageMode = rawCfg.languageMode
    ? normalizeLanguageMode(rawCfg.languageMode)
    : 'otomatis';
  const studyMode: StudyMode = ['ujian', 'belajar'].includes(String(rawCfg.studyMode))
    ? (rawCfg.studyMode as StudyMode)
    : 'ujian';
  const questionCount = sanitizedQuestions.length;
  const isExtended = questionCount >= 40 && questionCount <= 50;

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

  const studyGuide = sanitizeStudyGuideServer(parsed.quiz.studyGuide);

  return {
    version: 1,
    exportedAt:
      typeof parsed.exportedAt === 'string' && parsed.exportedAt
        ? parsed.exportedAt.slice(0, 64)
        : new Date().toISOString(),
    config: {
      keyword: String(rawCfg.keyword || 'Paket Soal Bersama').trim().slice(0, 180),
      questionCount,
      durationMinutes: Math.max(0, Math.min(180, Number(rawCfg.durationMinutes) || 0)),
      difficulty,
      languageMode,
      studyMode,
      ...(isExtended && rawCfg.allowComplexMcq ? { allowComplexMcq: true } : {}),
      ...(isExtended && rawCfg.allowTrueFalse ? { allowTrueFalse: true } : {}),
      ...(typeof rawCfg.includeDiagrams === 'boolean'
        ? { includeDiagrams: rawCfg.includeDiagrams }
        : {}),
      ...(Array.isArray(rawCfg.blueprintFileNames)
        ? { blueprintFileNames: rawCfg.blueprintFileNames.slice(0, 5).map((n) => String(n).slice(0, 120)) }
        : {}),
    },
    quiz: {
      title: String(parsed.quiz.title || 'Paket Latihan Bersama').trim().slice(0, 240),
      topicSummary: String(parsed.quiz.topicSummary || '').trim().slice(0, 1200),
      ...(studyGuide ? { studyGuide } : {}),
      questions: sanitizedQuestions,
    },
    ...(sender ? { sender } : {}),
  };
}

loadShareStoreFromDisk();
loadDailyUsageFromDisk();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES,
  },
});

const GEMINI_QUOTA_COOLDOWN_MS = 5 * 60 * 1000;
const GEMINI_INVALID_KEY_COOLDOWN_MS = 15 * 60 * 1000;
const geminiKeyCooldownUntil = new Map<string, number>();
const geminiClientCache = new Map<string, GoogleGenAI>();

function getConfiguredGeminiApiKeys(): string[] {
  const rawSources = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_BACKUP,
    process.env.GEMINI_API_KEY_2,
    process.env.GEMINI_API_KEY_3,
    process.env.GEMINI_API_KEYS,
  ];

  const seen = new Set<string>();
  const keys: string[] = [];

  for (const source of rawSources) {
    if (!source) continue;
    for (const part of String(source).split(/[\n,]+/)) {
      const cleaned = part.trim().replace(/^["']|["']$/g, '');
      if (!cleaned || cleaned === 'MY_GEMINI_API_KEY' || seen.has(cleaned)) {
        continue;
      }
      seen.add(cleaned);
      keys.push(cleaned);
    }
  }

  return keys;
}

function getGeminiKeyFingerprint(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 12);
}

function getOrCreateGeminiClientForKey(apiKey: string): GoogleGenAI {
  const fp = getGeminiKeyFingerprint(apiKey);
  const existing = geminiClientCache.get(fp);
  if (existing) {
    return existing;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  geminiClientCache.set(fp, client);
  return client;
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests')
  );
}

function isAuthOrInvalidKeyError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('missing_api_key') ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('403') ||
    msg.includes('401')
  );
}

function isTransientServerError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('timeout') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('socket hang up') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('high demand') ||
    msg.includes('internal') ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  );
}

async function executeGeminiWithFailover<T>(
  runner: (ai: GoogleGenAI, modelName: string) => Promise<T>,
  perCallTimeoutMs = 95_000
): Promise<T> {
  const keys = getConfiguredGeminiApiKeys();
  if (keys.length === 0) {
    throw new Error('MISSING_API_KEY');
  }

  const now = Date.now();
  const indexed = keys.map((key, idx) => {
    const fp = getGeminiKeyFingerprint(key);
    const cooldownUntil = geminiKeyCooldownUntil.get(fp) || 0;
    return {
      key,
      fp,
      slot: idx + 1,
      inCooldown: cooldownUntil > now,
      cooldownUntil,
    };
  });

  // Prioritize healthy keys in configured order (primary first), then cooled-down keys by earliest expiry
  const orderedKeys = [
    ...indexed.filter((k) => !k.inCooldown),
    ...indexed.filter((k) => k.inCooldown).sort((a, b) => a.cooldownUntil - b.cooldownUntil),
  ];

  const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  const invalidKeyFps = new Set<string>();
  let lastError: unknown;

  for (const modelName of modelsToTry) {
    for (const candidate of orderedKeys) {
      if (invalidKeyFps.has(candidate.fp)) {
        continue;
      }

      const ai = getOrCreateGeminiClientForKey(candidate.key);
      try {
        // Retry up to 2 times on transient server overload/timeout, or on 429 when only 1 key exists
        const retryPredicate =
          orderedKeys.length > 1 ? isTransientServerError : isTransientError;
        const result = await generateWithRetry(
          () =>
            Promise.race([
              runner(ai, modelName),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('GEMINI_CALL_TIMEOUT')), perCallTimeoutMs)
              ),
            ]),
          2,
          retryPredicate
        );
        geminiKeyCooldownUntil.delete(candidate.fp);
        return result;
      } catch (err) {
        lastError = err;

        if (isQuotaOrRateLimitError(err)) {
          geminiKeyCooldownUntil.set(candidate.fp, Date.now() + GEMINI_QUOTA_COOLDOWN_MS);
          console.warn(
            `Gemini API key #${candidate.slot} (${modelName}) mencapai kuota/rate limit; beralih ke cadangan.`
          );
          continue;
        }

        if (isAuthOrInvalidKeyError(err)) {
          geminiKeyCooldownUntil.set(candidate.fp, Date.now() + GEMINI_INVALID_KEY_COOLDOWN_MS);
          invalidKeyFps.add(candidate.fp);
          console.warn(
            `Gemini API key #${candidate.slot} ditolak/tidak valid; mencoba key cadangan berikutnya.`
          );
          continue;
        }

        if (isTransientServerError(err)) {
          console.warn(
            `Gemini API key #${candidate.slot} (${modelName}) mengalami gangguan sementara; mencoba cadangan.`
          );
          continue;
        }

        // Non-failover request errors (e.g. invalid PDF/prompt 400) should surface immediately
        throw err;
      }
    }
  }

  throw lastError || new Error('Semua Gemini API key gagal merespons.');
}

async function embedTextsWithGemini(
  texts: string[],
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'
): Promise<Array<number[] | undefined>> {
  const cleanTexts = texts.map((t) => String(t || '').trim().slice(0, 3500)).filter(Boolean);
  if (cleanTexts.length === 0) return [];

  const keys = getConfiguredGeminiApiKeys();
  if (keys.length === 0) return cleanTexts.map(() => undefined);

  const now = Date.now();
  const orderedKeys = keys
    .map((key) => {
      const fp = getGeminiKeyFingerprint(key);
      const cooldownUntil = geminiKeyCooldownUntil.get(fp) || 0;
      return { key, fp, inCooldown: cooldownUntil > now, cooldownUntil };
    })
    .sort((a, b) => Number(a.inCooldown) - Number(b.inCooldown) || a.cooldownUntil - b.cooldownUntil);

  for (const candidate of orderedKeys) {
    const ai = getOrCreateGeminiClientForKey(candidate.key);
    try {
      const EMBED_TIMEOUT_MS = 9000;
      const result = await Promise.race([
        ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: cleanTexts,
          config: {
            taskType,
            outputDimensionality: 768,
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('EMBED_TIMEOUT')), EMBED_TIMEOUT_MS)
        ),
      ]);
      const vectors = (result.embeddings || []).map((emb) =>
        Array.isArray(emb?.values) && emb.values.length > 0 ? emb.values : undefined
      );
      if (vectors.some(Boolean)) {
        return vectors;
      }
    } catch (err) {
      if (isQuotaOrRateLimitError(err)) {
        geminiKeyCooldownUntil.set(candidate.fp, Date.now() + GEMINI_QUOTA_COOLDOWN_MS);
        continue;
      }
      if (isAuthOrInvalidKeyError(err)) {
        geminiKeyCooldownUntil.set(candidate.fp, Date.now() + GEMINI_INVALID_KEY_COOLDOWN_MS);
        continue;
      }
      if (isTransientServerError(err)) {
        continue;
      }
      break;
    }
  }

  return cleanTexts.map(() => undefined);
}

interface GenerateRequestBody {
  keyword?: string;
  questionCount?: number | string;
  difficulty?: DifficultyLevel;
  languageMode?: LanguageMode;
  allowComplexMcq?: boolean | string;
  allowTrueFalse?: boolean | string;
  includeDiagrams?: boolean | string;
  blueprintText?: string;
  jobId?: string;
  asyncMode?: boolean | string;
  avoidQuestions?: string;
  variationSeed?: string;
}

const RECENT_SESSION_MAX_TOPICS = 250;
const RECENT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const RECENT_SESSION_MAX_ITEMS = 60;
const recentSessionQuestionsStore = new Map<
  string,
  { updatedAt: number; items: AvoidQuestionSignature[] }
>();

const VARIATION_LENSES = [
  'Sudut Kontekstual & Aplikasi Nyata: buat skenario kasus sehari-hari, eksperimen, atau peristiwa aktual yang segar dengan tokoh, objek, dan angka yang belum pernah dipakai sebelumnya.',
  'Sudut Analisis Perbandingan & Hubungan Sebab-Akibat: uji kemampuan membedakan dua konsep berdekatan, dampak perubahan satu variabel, atau penarikan kesimpulan dari data baru.',
  'Sudut Deteksi Kekeliruan & Evaluasi Kritis: sajikan prosedur, argumen, atau penyelesaian bermasalah agar peserta menganalisis letak kesalahan logika/konsep dan perbaikan tepatnya.',
  'Sudut Transformasi Data & Penalaran Kuantitatif: variasikan format stimulus menjadi kasus berdata, urutan proses, tabel mini, atau perhitungan bertahap dengan kombinasi angka yang segar.',
  'Sudut Perspektif Terbalik & Kondisi Khusus: uji pemahaman dari sisi pengecualian, syarat batas, konsekuensi jangka panjang, atau penerapan konsep pada situasi yang jarang diduga.',
  'Sudut Sintesis Lintas Subtopik: gabungkan minimal dua sub-konsep berbeda dari materi yang sama ke dalam satu skenario pemecahan masalah terpadu.',
] as const;

function buildTopicFingerprint(
  keyword: string,
  fileNames: string[],
  blueprintText: string
): string {
  const normalizedKw = keyword.trim().toLowerCase().replace(/\s+/g, ' ');
  const normalizedFiles = [...fileNames]
    .map((f) => f.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join('|');
  const bpSample = blueprintText.trim().slice(0, 2000).toLowerCase().replace(/\s+/g, ' ');
  return crypto
    .createHash('sha256')
    .update(`${normalizedKw}||${normalizedFiles}||${bpSample}`)
    .digest('hex')
    .slice(0, 16);
}

function selectVariationLens(seed: string, batchIdx: number): string {
  const digest = crypto.createHash('sha256').update(`${seed}:${batchIdx}`).digest();
  const lensIdx = (digest[0] + batchIdx) % VARIATION_LENSES.length;
  const variantCode = digest.subarray(1, 4).toString('hex').toUpperCase();
  return `${VARIATION_LENSES[lensIdx]} (Kode variasi sesi #${variantCode} — wajib ciptakan tokoh, konteks, angka, dan sudut tanya yang sepenuhnya segar).`;
}

function parseAvoidQuestionsPayload(raw: unknown): AvoidQuestionSignature[] {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 40000) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: AvoidQuestionSignature[] = [];
    for (const entry of parsed.slice(0, RECENT_SESSION_MAX_ITEMS)) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const question = String(obj.question ?? '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, 180);
      if (question.length < 8) continue;
      const answer = String(obj.answer ?? '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, 100);
      const conceptTag = String(obj.conceptTag ?? '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, 60);
      out.push({ question, answer, conceptTag });
    }
    return out;
  } catch {
    return [];
  }
}

function questionItemToAvoidSignature(q: QuestionItem): AvoidQuestionSignature {
  const stem = String(q.question || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  const answer = getCorrectAnswerText(q)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  const conceptTag = String(q.conceptTag || q.chapterTag || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 60);
  return { question: stem, answer, conceptTag };
}

function mergeAvoidQuestionLists(
  ...lists: AvoidQuestionSignature[][]
): AvoidQuestionSignature[] {
  const merged: AvoidQuestionSignature[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const item of list) {
      if (!item?.question) continue;
      const key = normalizeTextForDedup(item.question);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= RECENT_SESSION_MAX_ITEMS) {
        return merged;
      }
    }
  }
  return merged;
}

function getRecentGeneratedQuestionsForTopic(storeKey: string): AvoidQuestionSignature[] {
  const entry = recentSessionQuestionsStore.get(storeKey);
  if (!entry) return [];
  if (Date.now() - entry.updatedAt > RECENT_SESSION_TTL_MS) {
    recentSessionQuestionsStore.delete(storeKey);
    return [];
  }
  return entry.items;
}

function recordGeneratedQuestionsToHistory(storeKey: string, questions: QuestionItem[]): void {
  if (!storeKey || questions.length === 0) return;
  const now = Date.now();
  const prev = getRecentGeneratedQuestionsForTopic(storeKey);
  const incoming = questions.map(questionItemToAvoidSignature);
  const merged = mergeAvoidQuestionLists(incoming, prev);
  recentSessionQuestionsStore.delete(storeKey);
  recentSessionQuestionsStore.set(storeKey, {
    updatedAt: now,
    items: merged,
  });

  if (recentSessionQuestionsStore.size > RECENT_SESSION_MAX_TOPICS) {
    for (const [k, v] of recentSessionQuestionsStore.entries()) {
      if (now - v.updatedAt > RECENT_SESSION_TTL_MS || recentSessionQuestionsStore.size > RECENT_SESSION_MAX_TOPICS) {
        recentSessionQuestionsStore.delete(k);
      }
      if (recentSessionQuestionsStore.size <= RECENT_SESSION_MAX_TOPICS) break;
    }
  }
}

function formatAvoidQuestionsForPrompt(
  items: AvoidQuestionSignature[],
  maxItems = 35
): string {
  return items
    .slice(0, maxItems)
    .map(
      (item, idx) =>
        `${idx + 1}. ${item.conceptTag ? `[${item.conceptTag}] ` : ''}${item.question}${
          item.answer ? ` (Kunci: ${item.answer.slice(0, 60)})` : ''
        }`
    )
    .join('\n');
}

const DIFFICULTY_DESCRIPTIONS: Record<DifficultyLevel, string> = {
  dasar:
    'Dasar (Pemahaman Konsep & Mengingat): Fokus pada definisi, struktur dasar, fakta langsung, dan penerapan sederhana yang mudah dipahami pemula.',
  menengah:
    'Menengah (Aplikasi & Analisis): Fokus pada pemahaman hubungan antar-konsep, analisis teks/kasus, inferensi, dan penyelesaian masalah dua langkah.',
  sulit:
    'Sulit / HOTS (Evaluasi & Penalaran Tingkat Tinggi): Fokus pada analisis mendalam, sintesis argumen kompleks, jebakan logika halus, dan soal setara ujian seleksi/olimpiade.',
  campuran:
    'Campuran Terstruktur (Progresif): Distribusikan soal secara bertahap dari tingkat Dasar (~30%), Menengah (~40%), hingga Sulit/HOTS (~30%).',
};

const LANGUAGE_INSTRUCTIONS: Record<LanguageMode, string> = {
  otomatis:
    'Deteksi bahasa yang paling sesuai dengan kata kunci topik dan isi kisi-kisi secara KONSISTEN (jangan mencampur bahasa secara acak). Jika materi merupakan pelajaran Bahasa Inggris (seperti "analytical exposition", "narrative text", "TOEFL", "grammar"), buat bacaan (passage), pertanyaan, dan opsi jawaban dalam Bahasa Inggris yang natural dan baku, namun wajib tulis penjelasan (explanation), ringkasan topik (topicSummary), dan label konsep dalam Bahasa Indonesia yang jelas. Jika topik umum/kurikulum Indonesia, gunakan Bahasa Indonesia baku secara penuh.',
  id:
    'Tulis seluruh bacaan (passage), pertanyaan (question), seluruh opsi jawaban, judul, dan pembahasan lengkap (explanation) menggunakan Bahasa Indonesia yang baku, jelas, dan edukatif tanpa mencampur bahasa asing secara acak.',
  en_id:
    'Tulis bacaan (passage), pertanyaan, dan 5 opsi jawaban dalam Bahasa Inggris akademik yang autentik dan konsisten, sedangkan judul paket, ringkasan topik, dan seluruh penjelasan lengkap (explanation) wajib ditulis dalam Bahasa Indonesia yang mudah dipahami.',
  jv_mix:
    'WAJIB menggunakan campuran Bahasa Jawa (ragam Ngoko/Krama dalam aksara Latin baku EYD Jawa: bedakan dh/th/d/t dan é/è) DAN Aksara Jawa Unicode (blok Unicode U+A980–U+A9DF, misalnya ꦲꦤꦕꦫꦏ, ꦢꦠꦱꦮꦭ, ꦥꦝꦗꦪꦚ, ꦩꦒꦧꦛꦔ lengkap dengan sandhangan dan pasangan yang benar) secara BERMAKNA dan terstruktur dalam satu paket soal — JANGAN memakai Aksara Jawa secara acak. Gunakan Aksara Jawa Unicode secara tepat pada soal yang relevan (misalnya bacaan/kalimat beraksara Jawa, soal alih aksara/transliterasi, pengenalan pasangan/sandhangan, atau pilihan jawaban beraksara Jawa), dan padukan secara alami dengan soal berbahasa Jawa Latin (unggah-ungguh, tembung, paribasan, atau pemahaman teks Jawa). Tuliskan pembahasan (explanation) dan studyGuide dalam Bahasa Indonesia yang jelas beserta padanan transliterasi Latin agar siswa dapat memeriksa cara bacanya.',
  jv_latin:
    'WAJIB menggunakan Bahasa Jawa ragam Ngoko atau Krama yang baik dan konsisten dalam aksara Latin baku (EYD Bahasa Jawa: bedakan dh/th/d/t dan é/è dengan tepat) pada bacaan (passage), pertanyaan (question), dan 5 opsi jawaban. DILARANG mencampur dengan bahasa daerah/asing secara acak. Tuliskan pembahasan (explanation) dan ringkasan materi dalam Bahasa Indonesia yang jelas (boleh menyertakan istilah Jawa relevan) agar siswa mudah memahami alasannya.',
  jv_aksara:
    'WAJIB menggunakan Aksara Jawa Unicode (blok Unicode U+A980–U+A9DF, misalnya ꦲꦤꦕꦫꦏ, ꦢꦠꦱꦮꦭ, ꦥꦝꦗꦪꦚ, ꦩꦒꦧꦛꦔ beserta sandhangan dan pasangan yang akurat sesuai kaidah transliterasi Jawa baku) pada teks stimulus/bacaan, pertanyaan, dan pilihan jawaban. Pastikan penulisan Aksara Jawa benar (bukan simbol acak atau sekadar Latin). Pada pembahasan (explanation) dan studyGuide, jelaskan menggunakan Bahasa Indonesia beserta padanan transliterasi Latin agar siswa dapat memeriksa cara bacanya. DILARANG mencampur bahasa secara acak.',
  ar_full:
    'WAJIB menggunakan Bahasa Arab fusha berharakat lengkap (تشكيل كامل: fathah, kasrah, dammah, sukun, syaddah, tanwin) secara penuh dan konsisten pada judul, ringkasan, bacaan (passage), pertanyaan (question), 5 opsi jawaban (options), dan pembahasan (explanation). Gunakan tanda baca Arab yang rapi (الفاصلة ، والفاصلة المنقوطة ؛ وعلامة الاستفهام ؟ وعلامة التنصيص «...») agar susunan kalimat RTL alami dan mudah dibaca. DILARANG menyelipkan kata atau instruksi Latin seperti "(BENAR atau SALAH?)" di dalam soal; untuk soal benar_salah, cukup tuliskan pernyataan Arab yang jelas. Pada studyGuide (ringkasan materi), gunakan struktur judul "### ..." dan poin "- ..." dalam Bahasa Arab fusha berharakat lengkap yang rapi dan terstruktur. Untuk kutipan Al-Qur’an atau Hadis, WAJIB pertahankan teks sumber aslinya secara akurat — DILARANG KERAS mengarang, menebak, atau mengubah lafal maupun harakat ayat/hadis.',
  ar_id:
    'Gunakan campuran Bahasa Indonesia dan Bahasa Arab fusha berharakat lengkap (تشكيل كامل) yang proporsinya MENYESUAIKAN kisi-kisi atau materi yang diberikan pengguna (TIDAK HARUS 50-50). Jika kisi-kisi atau materi mayoritas menggunakan Bahasa Arab, buat sebagian besar soal, bacaan, dan pilihan jawaban dalam Bahasa Arab berharakat lengkap; jika kisi-kisi lebih banyak memakai Bahasa Indonesia atau berimbang, sesuaikan proporsinya secara alami dan edukatif. ATURAN PENULISAN ARAB–INDONESIA AGAR RAPI: (1) Selalu tulis istilah/kalimat Arab di LUAR tanda kurung diikuti terjemahan Indonesia di DALAM tanda kurung dengan spasi yang jelas, contoh: الْمَرِيضُ (orang yang sakit) — DILARANG menggabungkan kata Arab dan Latin dalam satu kurung. (2) Jangan menempelkan "(BENAR atau SALAH?)" pada ujung kalimat Arab untuk soal benar_salah. (3) Dalam studyGuide, susun bab dengan "### ..." dan butir "- ...", pisahkan kata Arab berharakat dan penjelasannya dengan rapi. Kutipan Al-Qur’an dan Hadis WAJIB akurat sesuai teks asli.',
  ar_mix:
    'Gunakan campuran Bahasa Indonesia dan Bahasa Arab fusha berharakat lengkap (تشكيل كامل) yang proporsinya MENYESUAIKAN kisi-kisi, teks lampiran, atau materi yang diberikan pengguna — TIDAK HARUS 50-50! Aturan adaptasi proporsi: (A) Amati bahasa dominan pada kisi-kisi/materi: jika kisi-kisi mayoritas berbahasa Arab (atau memuat banyak teks qiraah, hiwar, kaidah nahwu/sharf berbahasa Arab, atau soal berbahasa Arab), maka buat MAYORITAS soal, bacaan, dan opsi jawaban menggunakan Bahasa Arab fusha berharakat lengkap, dan sisipkan Bahasa Indonesia hanya pada porsi yang memang sesuai atau untuk penjelasan/konteks tertentu. (B) Jika kisi-kisi mayoritas berbahasa Indonesia dengan muatan kosakata/istilah/dalil Arab, atau berimbang, sesuaikan porsi campuran Indonesia–Arab mengikuti pola kisi-kisi tersebut. DILARANG mencampur bahasa secara acak dalam satu klausa tanpa fungsi edukatif. ATURAN PENULISAN ARAB–INDONESIA AGAR RAPI: (1) Selalu tulis istilah/kalimat Arab di LUAR tanda kurung diikuti terjemahan Indonesia di DALAM tanda kurung dengan spasi yang jelas, contoh: ضَمِيرٌ (kata ganti) atau جَمْعُ التَّكْسِيرِ (jamak taksir) — DILARANG KERAS menggabungkan kata Arab dan Latin dalam satu kurung seperti "(ضَمِيرٌ kata ganti)". (2) Jangan menempelkan "(BENAR atau SALAH?)" pada ujung kalimat Arab untuk soal benar_salah; cukup tulis pernyataannya dengan jelas. (3) Dalam studyGuide (ringkasan materi), susun bab dengan "### ..." dan butir "- ...", pisahkan kata Arab berharakat dan penjelasannya dengan rapi agar nyaman dibaca. Untuk ayat Al-Qur’an atau Hadis, WAJIB pertahankan teks sumber aslinya secara akurat dan dilarang mengarang.',
};

interface PreparedMaterialContext {
  mappedBlueprintSummary: string;
  coverageSegments: string[];
  languageGuidanceNote: string;
  groundingSourcesCount: number;
}

function buildLanguageGuidanceNote(
  languageMode: LanguageMode,
  profile: MaterialDocumentProfile
): string {
  if (languageMode !== 'ar_mix' && languageMode !== 'ar_id') {
    return '';
  }
  const totalScript = profile.arabicCharCount + profile.latinCharCount;
  if (totalScript < 30) return '';
  const pct = Math.round(profile.arabicRatio * 100);
  if (profile.arabicRatio >= 0.52) {
    return `Analisis bahasa materi sumber: sekitar ${pct}% aksara adalah Bahasa Arab. Sesuai mode campuran adaptif, susun MAYORITAS soal (sekitar 70–85%), bacaan, dan opsi jawaban dalam Bahasa Arab fusha berharakat lengkap, sedangkan Bahasa Indonesia dipakai secukupnya untuk porsi yang selaras dengan kisi-kisi.`;
  }
  if (profile.arabicRatio >= 0.22) {
    return `Analisis bahasa materi sumber: memuat sekitar ${pct}% aksara Arab dan ${100 - pct}% teks Latin/Indonesia. Sesuaikan komposisi soal Arab berharakat dan Indonesia agar seimbang mengikuti pola kisi-kisi tersebut.`;
  }
  return '';
}

function parseResearchContextOutput(
  rawResearch: string,
  fallbackSections: string[]
): { summary: string; segments: string[] } {
  const clean = rawResearch.replace(/\r\n?/g, '\n').trim();
  if (!clean) {
    return { summary: '', segments: fallbackSections };
  }

  const indicatorMatch = clean.match(/DAFTAR_INDIKATOR\s*:([\s\S]*)$/i);
  const indicatorsBlock = indicatorMatch ? indicatorMatch[1] : '';
  const parsedSegments: string[] = [];
  const seen = new Set<string>();

  for (const line of indicatorsBlock.split('\n')) {
    const trimmed = line.replace(/^(?:\d+[.)]\s*|[-*•]\s*)/, '').trim();
    if (trimmed.length >= 6 && trimmed.length <= 220) {
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        parsedSegments.push(trimmed);
      }
    }
  }

  const segments =
    parsedSegments.length >= 3
      ? parsedSegments.slice(0, 24)
      : fallbackSections.length > 0
        ? fallbackSections.slice(0, 24)
        : [];

  return {
    summary: clean.slice(0, 9000),
    segments,
  };
}

async function prepareMaterialAndResearchContext(params: {
  keyword: string;
  blueprintCombinedText: string;
  ragIndex?: RagIndex;
  binaryParts: Part[];
  materialProfile: MaterialDocumentProfile;
  questionCount: number;
  languageMode: LanguageMode;
}): Promise<PreparedMaterialContext> {
  const {
    keyword,
    blueprintCombinedText,
    ragIndex,
    binaryParts,
    materialProfile,
    questionCount,
    languageMode,
  } = params;

  const languageGuidanceNote = buildLanguageGuidanceNote(languageMode, materialProfile);
  const hasRichMaterial =
    blueprintCombinedText.trim().length > 180 ||
    binaryParts.length > 0 ||
    (ragIndex?.chunks.length ?? 0) > 0;
  const targetSegments = Math.max(6, Math.min(18, Math.ceil(questionCount * 0.45)));

  let researchMaterialSnippet = blueprintCombinedText.slice(0, 32000);
  if (ragIndex && ragIndex.chunks.length > 0) {
    const querySeed = [
      keyword,
      ...materialProfile.detectedSections.slice(0, 10),
    ]
      .filter(Boolean)
      .join(' ')
      .trim() || 'ringkasan keseluruhan konsep inti dan indikator materi';
    const [queryVec] = await embedTextsWithGemini([querySeed], 'RETRIEVAL_QUERY');
    const retrieved = retrieveRagContext(ragIndex, {
      queryText: querySeed,
      queryEmbedding: queryVec,
      topK: 20,
      charBudget: 28000,
      ensureBroadCoverage: true,
    });
    const formatted = formatRagContextForPrompt(retrieved, ragIndex.chunks.length);
    if (formatted) {
      researchMaterialSnippet = formatted;
    }
  }

  const researchPrompt = hasRichMaterial
    ? `Anda adalah analis kurikulum dan kurator sumber akademik.
Tugas Anda ada DUA (singkat, padat, dan 100% setia pada materi pengguna):
1. PETAKAN MATERI LAMPIRAN: Baca seluruh potongan materi RAG terambil maupun lampiran PDF/gambar dari awal, tengah, hingga akhir. Rangkum konsep inti, istilah baku, rumus/kaidah, klasifikasi, fakta angka, dan ruang lingkup masing-masing bab dalam dokumen tersebut.
2. PERKAYA SUMBER REFERENSI YANG RELEVAN: Gunakan pencarian web terarah HANYA untuk memverifikasi ketepatan fakta akademik/ilmiah/dalil/aturan bahasa serta menambahkan contoh konteks aplikasi dunia nyata dan miskonsepsi umum siswa yang 100% SEJALAN dengan materi yang diberikan (DILARANG melenceng dari ruang lingkup materi pengguna atau membantah isi dokumen pengguna).

Kata kunci topik: "${keyword || 'Sesuai dokumen lampiran'}"
${
  materialProfile.detectedSections.length > 0
    ? `Bab/Bagian terdeteksi dalam dokumen: ${materialProfile.detectedSections.slice(0, 24).join(' | ')}`
    : ''
}
${researchMaterialSnippet ? `\n--- MATERI LAMPIRAN TERINDEKS (RAG) ---\n${researchMaterialSnippet}\n--- AKHIR MATERI ---` : ''}

Format keluaran WAJIB (teks terstruktur, maksimal 900 kata):
BAB_DAN_KONSEP:
- [Bab/Sub-konsep]: [Definisi, prinsip/rumus, fakta akurat terverifikasi, konteks penerapan nyata, dan potensi miskonsepsi untuk pengecoh]

DAFTAR_INDIKATOR:
1. [Indikator spesifik ke-1]
2. [Indikator spesifik ke-2]
(susun ${targetSegments} indikator unik yang merata dari awal sampai akhir materi)`
    : `Anda adalah perancang kurikulum dan kurator sumber belajar akademik Indonesia/internasional.
Pengguna hanya memberikan topik ringkas tanpa dokumen penuh: "${keyword}".
Gunakan pencarian web (Google Search) untuk mengumpulkan acuan kurikulum resmi (Kurikulum Merdeka/Kemendikbud/KMA/literatur akademik kredibel), sub-bab lengkap, definisi baku, fakta/data akurat, kaidah/rumus nyata, aplikasi kontekstual modern, dan miskonsepsi umum siswa pada topik tersebut.

Format keluaran WAJIB (teks terstruktur, maksimal 900 kata):
BAB_DAN_KONSEP:
- [Bab/Sub-konsep]: [Konsep inti akurat, rumus/aturan relevan, contoh aplikasi nyata, dan miskonsepsi umum siswa]

DAFTAR_INDIKATOR:
1. [Indikator spesifik ke-1]
2. [Indikator spesifik ke-2]
(susun ${targetSegments} indikator terstruktur berjenjang dari konsep dasar hingga analisis mendalam)`;

  const contents =
    binaryParts.length > 0
      ? { parts: [...binaryParts.slice(0, 4), { text: researchPrompt }] }
      : researchPrompt;

  try {
    const RESEARCH_TIMEOUT_MS = 18000;
    const response = await Promise.race([
      executeGeminiWithFailover((ai, modelName) =>
        ai.models.generateContent({
          model: modelName,
          contents,
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: {
              thinkingLevel:
                modelName === 'gemini-3.1-flash-lite'
                  ? ThinkingLevel.MINIMAL
                  : ThinkingLevel.LOW,
            },
          },
        })
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('RESEARCH_TIMEOUT')), RESEARCH_TIMEOUT_MS)
      ),
    ]);

    const rawText = (response.text ?? '').trim();
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
    const sourceTitles: string[] = [];
    if (Array.isArray(chunks)) {
      for (const ch of chunks) {
        const title = ch?.web?.title ? String(ch.web.title).trim() : '';
        if (title && !sourceTitles.includes(title)) {
          sourceTitles.push(title);
          if (sourceTitles.length >= 6) break;
        }
      }
    }

    const parsed = parseResearchContextOutput(rawText, materialProfile.detectedSections);
    const enrichedSummary = [
      parsed.summary,
      sourceTitles.length > 0
        ? `\nRUJUKAN TERVERIFIKASI: ${sourceTitles.join(' • ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    return {
      mappedBlueprintSummary: enrichedSummary,
      coverageSegments: parsed.segments,
      languageGuidanceNote,
      groundingSourcesCount: Array.isArray(chunks) ? chunks.length : 0,
    };
  } catch (err) {
    console.warn(
      'Tahap pemetaan materi & pencarian referensi dilewati (lanjut memakai dokumen lokal):',
      err instanceof Error ? err.message : err
    );
    return {
      mappedBlueprintSummary:
        materialProfile.detectedSections.length > 0
          ? `BAB_DAN_KONSEP:\n- Bagian terdeteksi dalam materi: ${materialProfile.detectedSections.join('; ')}`
          : '',
      coverageSegments: materialProfile.detectedSections,
      languageGuidanceNote,
      groundingSourcesCount: 0,
    };
  }
}

function isTransientError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('timeout') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('high demand') ||
    msg.includes('fetch failed')
  );
}

async function generateWithRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 3,
  shouldRetry: (err: unknown) => boolean = isTransientError
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!shouldRetry(err) || attempt === maxRetries) {
        throw err;
      }
      const jitterMs = Math.floor(Math.random() * 450);
      const delayMs = 950 * Math.pow(2, attempt) + jitterMs;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function balanceAndShuffleOptions(questions: QuestionItem[]): QuestionItem[] {
  const targetSlots: number[] = [];
  while (targetSlots.length < questions.length) {
    targetSlots.push(...shuffleArray([0, 1, 2, 3, 4]));
  }

  let singleSlotCursor = 0;

  return questions.map((q) => {
    if (q.questionType === 'benar_salah') {
      return {
        ...q,
        questionType: 'benar_salah',
        options: ['Benar', 'Salah'],
        correctIndex: q.correctIndex === 1 ? 1 : 0,
        correctIndices: undefined,
      };
    }

    if (q.questionType === 'pg_kompleks') {
      const tagged = q.options.slice(0, 5).map((text, idx) => ({
        text,
        isCorrect: (q.correctIndices || [q.correctIndex]).includes(idx),
      }));
      const shuffled = shuffleArray(tagged);
      const nextCorrectIndices = shuffled
        .map((item, idx) => (item.isCorrect ? idx : -1))
        .filter((idx) => idx >= 0);
      const safeIndices = nextCorrectIndices.length >= 2 ? nextCorrectIndices : [0, 1];
      return {
        ...q,
        questionType: 'pg_kompleks',
        options: shuffled.map((item) => item.text),
        correctIndex: safeIndices[0],
        correctIndices: safeIndices,
      };
    }

    const safeCorrectIdx = Math.max(0, Math.min(4, q.correctIndex));
    const correctText = q.options[safeCorrectIdx];
    const distractors = shuffleArray(
      q.options.filter((_, optIdx) => optIdx !== safeCorrectIdx)
    );

    const targetIdx = targetSlots[singleSlotCursor++];
    const nextOptions: string[] = [];
    let dPointer = 0;
    for (let slot = 0; slot < 5; slot++) {
      if (slot === targetIdx) {
        nextOptions.push(correctText);
      } else {
        nextOptions.push(distractors[dPointer++] || `Pilihan ${slot + 1}`);
      }
    }

    return {
      ...q,
      questionType: 'pg_tunggal',
      options: nextOptions,
      correctIndex: targetIdx,
      correctIndices: undefined,
    };
  });
}

const QUESTION_SIMILARITY_STOPWORDS = new Set([
  'yang',
  'dan',
  'atau',
  'dari',
  'pada',
  'dalam',
  'untuk',
  'dengan',
  'adalah',
  'berikut',
  'pernyataan',
  'manakah',
  'berdasarkan',
  'teks',
  'gambar',
  'diagram',
  'tabel',
  'ilustrasi',
  'tersebut',
  'soal',
  'jika',
  'maka',
  'apa',
  'bagaimana',
  'mengapa',
  'kapan',
  'siapa',
  'disebut',
  'bagian',
  'tepat',
  'benar',
  'salah',
  'melengkapi',
  'menunjukkan',
  'memahami',
  'perhatikan',
  'pilihlah',
  'jawaban',
  'pilihan',
  'dianggap',
  'paling',
  'sesuai',
  'terhadap',
  'sebagai',
  'karena',
  'oleh',
  'serta',
  'akan',
  'dapat',
  'pengertian',
  'fungsi',
  'tujuan',
  'contoh',
  'dampak',
  'akibat',
  'penyebab',
  'langkah',
  'rumus',
  'berapakah',
  'apakah',
  'tentukan',
  'hitunglah',
  'analisislah',
  'kecuali',
  'dimaksud',
  'termasuk',
  'merupakan',
  'memiliki',
  'terjadi',
  'digunakan',
  'antara',
  'sehingga',
  'suatu',
  'sebuah',
  'ketika',
  'satu',
  'hal',
  'cara',
  'jenis',
  'macam',
  'faktor',
  'unsur',
  'komponen',
  'ciri',
  'sifat',
  'proses',
  'tahap',
  'prinsip',
  'konsep',
  'nilai',
  'hasil',
  'utama',
  'penting',
  'bawah',
  'ini',
  'itu',
  'diatas',
  'dibawah',
  'which',
  'what',
  'following',
  'statement',
  'statements',
  'correct',
  'incorrect',
  'except',
  'means',
  'refers',
  'called',
  'example',
  'process',
  'based',
  'above',
  'below',
]);

function normalizeTextForDedup(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractComparableTokens(text: string): string[] {
  return Array.from(
    new Set(
      normalizeTextForDedup(text)
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !QUESTION_SIMILARITY_STOPWORDS.has(w))
    )
  );
}

function extractComparableBigrams(text: string): string[] {
  const words = normalizeTextForDedup(text)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !QUESTION_SIMILARITY_STOPWORDS.has(w));
  const out: string[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    out.push(`${words[i]} ${words[i + 1]}`);
  }
  return Array.from(new Set(out));
}

function getCorrectAnswerText(q: QuestionItem): string {
  if (q.questionType === 'benar_salah') {
    return `${q.correctIndex === 1 ? 'salah' : 'benar'} ${q.explanation.slice(0, 140)}`;
  }
  const indices =
    q.questionType === 'pg_kompleks' && Array.isArray(q.correctIndices)
      ? q.correctIndices
      : [q.correctIndex];
  return indices.map((idx) => q.options[idx] || '').join(' ');
}

function getRawCorrectAnswerComparable(q: QuestionItem): string {
  if (q.questionType === 'benar_salah') {
    return q.correctIndex === 1 ? 'salah' : 'benar';
  }
  const indices =
    q.questionType === 'pg_kompleks' && Array.isArray(q.correctIndices)
      ? q.correctIndices
      : [q.correctIndex];
  return indices.map((idx) => q.options[idx] || '').join(' ');
}

function computeTokenOverlapRatio(tokensA: string[], tokensB: string[]): {
  common: number;
  jaccard: number;
  overlapMin: number;
} {
  if (tokensA.length === 0 || tokensB.length === 0) {
    return { common: 0, jaccard: 0, overlapMin: 0 };
  }
  const setA = new Set(tokensA);
  const common = tokensB.filter((t) => setA.has(t)).length;
  const union = new Set([...tokensA, ...tokensB]).size;
  return {
    common,
    jaccard: union > 0 ? common / union : 0,
    overlapMin: common / Math.min(tokensA.length, tokensB.length),
  };
}

export function areQuestionsDuplicateOrTooSimilar(a: QuestionItem, b: QuestionItem): boolean {
  const normA = normalizeTextForDedup(a.question);
  const normB = normalizeTextForDedup(b.question);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  // Compare question stems cleanly without mixing shared multi-question passages
  const qTokensA = extractComparableTokens(a.question);
  const qTokensB = extractComparableTokens(b.question);
  const qOverlap = computeTokenOverlapRatio(qTokensA, qTokensB);

  if (qOverlap.jaccard >= 0.48 || (qOverlap.overlapMin >= 0.65 && qOverlap.common >= 3)) {
    return true;
  }

  const bgA = extractComparableBigrams(a.question);
  const bgB = extractComparableBigrams(b.question);
  if (bgA.length > 0 && bgB.length > 0) {
    const bgOverlap = computeTokenOverlapRatio(bgA, bgB);
    if (bgOverlap.overlapMin >= 0.45 && bgOverlap.common >= 2) {
      return true;
    }
  }

  const isBinaryTf = a.questionType === 'benar_salah' || b.questionType === 'benar_salah';
  const rawAnsA = normalizeTextForDedup(getRawCorrectAnswerComparable(a));
  const rawAnsB = normalizeTextForDedup(getRawCorrectAnswerComparable(b));
  const ansTokensA = extractComparableTokens(rawAnsA);
  const ansTokensB = extractComparableTokens(rawAnsB);
  const ansOverlap = computeTokenOverlapRatio(ansTokensA, ansTokensB);

  const isSameNonTrivialAnswer =
    !isBinaryTf &&
    Boolean(rawAnsA) &&
    Boolean(rawAnsB) &&
    (rawAnsA === rawAnsB || (ansOverlap.overlapMin >= 0.72 && ansOverlap.common >= 2));

  if (isSameNonTrivialAnswer) {
    // Check if both also test the same conceptTag, share stem meaning, or reuse the same option set
    const tagTokensA = extractComparableTokens(a.conceptTag || '');
    const tagTokensB = extractComparableTokens(b.conceptTag || '');
    const tagOverlap = computeTokenOverlapRatio(tagTokensA, tagTokensB);

    const optTokensA = extractComparableTokens((a.options || []).join(' '));
    const optTokensB = extractComparableTokens((b.options || []).join(' '));
    const optOverlap = computeTokenOverlapRatio(optTokensA, optTokensB);

    if (
      (qOverlap.overlapMin >= 0.34 && qOverlap.common >= 2) ||
      (tagOverlap.overlapMin >= 0.5 && tagOverlap.common >= 1) ||
      optOverlap.jaccard >= 0.52
    ) {
      return true;
    }
  }

  if (
    isBinaryTf &&
    qOverlap.overlapMin >= 0.5 &&
    qOverlap.common >= 2 &&
    rawAnsA === rawAnsB
  ) {
    return true;
  }

  return false;
}

export function doesQuestionMatchAvoidSignature(
  q: QuestionItem,
  avoid: AvoidQuestionSignature
): boolean {
  const normQ = normalizeTextForDedup(q.question);
  const normAvoidQ = normalizeTextForDedup(avoid.question);
  if (!normQ || !normAvoidQ) return false;
  if (normQ === normAvoidQ) return true;

  const qTokens = extractComparableTokens(q.question);
  const avoidTokens = extractComparableTokens(avoid.question);
  const stemOverlap = computeTokenOverlapRatio(qTokens, avoidTokens);
  if (stemOverlap.jaccard >= 0.46 || (stemOverlap.overlapMin >= 0.65 && stemOverlap.common >= 3)) {
    return true;
  }

  const bgQ = extractComparableBigrams(q.question);
  const bgAvoid = extractComparableBigrams(avoid.question);
  const bgOverlap = computeTokenOverlapRatio(bgQ, bgAvoid);
  if (bgOverlap.overlapMin >= 0.45 && bgOverlap.common >= 2) {
    return true;
  }

  if (q.questionType !== 'benar_salah' && avoid.answer) {
    const rawAnsQ = normalizeTextForDedup(getRawCorrectAnswerComparable(q));
    const rawAnsAvoid = normalizeTextForDedup(avoid.answer);
    const ansTokensQ = extractComparableTokens(rawAnsQ);
    const ansTokensAvoid = extractComparableTokens(rawAnsAvoid);
    const ansOverlap = computeTokenOverlapRatio(ansTokensQ, ansTokensAvoid);
    const isSameAnswer =
      Boolean(rawAnsQ) &&
      Boolean(rawAnsAvoid) &&
      (rawAnsQ === rawAnsAvoid || (ansOverlap.overlapMin >= 0.72 && ansOverlap.common >= 2));

    if (isSameAnswer) {
      const tagOverlap = computeTokenOverlapRatio(
        extractComparableTokens(q.conceptTag || ''),
        extractComparableTokens(avoid.conceptTag || '')
      );
      if (
        (stemOverlap.overlapMin >= 0.34 && stemOverlap.common >= 2) ||
        (tagOverlap.overlapMin >= 0.5 && tagOverlap.common >= 1)
      ) {
        return true;
      }
    }
  }

  return false;
}

export function findDuplicateQuestionIndices(
  questions: QuestionItem[],
  avoidSignatures: AvoidQuestionSignature[] = []
): number[] {
  const kept: QuestionItem[] = [];
  const dupIndices: number[] = [];

  questions.forEach((q, idx) => {
    const hitsAvoid =
      avoidSignatures.length > 0 &&
      avoidSignatures.some((avoid) => doesQuestionMatchAvoidSignature(q, avoid));
    const hitsKept = kept.some((prev) => areQuestionsDuplicateOrTooSimilar(prev, q));
    if (hitsAvoid || hitsKept) {
      dupIndices.push(idx);
    } else {
      kept.push(q);
    }
  });

  return dupIndices;
}

function normalizeQuizPayload(
  rawText: string,
  expectedCount: number,
  fallbackKeyword: string,
  limits: { maxComplex: number; maxTrueFalse: number }
): GeneratedQuiz {
  const parsed = safeParseAiJson<Partial<GeneratedQuiz>>(rawText);
  if (!parsed || !Array.isArray(parsed.questions) || parsed.questions.length === 0) {
    throw new Error('Respons AI tidak memuat daftar soal yang valid.');
  }

  let usedComplex = 0;
  let usedTrueFalse = 0;

  const normalizedQuestions: QuestionItem[] = parsed.questions
    .slice(0, expectedCount)
    .map((q, index) => {
      const rawOptions = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()) : [];
      const diffRaw = String(q.difficultyLabel || 'Menengah').toLowerCase();
      let difficultyLabel: 'Dasar' | 'Menengah' | 'Sulit' = 'Menengah';
      if (diffRaw.includes('dasar') || diffRaw.includes('mudah') || diffRaw.includes('easy')) {
        difficultyLabel = 'Dasar';
      } else if (diffRaw.includes('sulit') || diffRaw.includes('hots') || diffRaw.includes('hard')) {
        difficultyLabel = 'Sulit';
      }

      const rawType = String(q.questionType || 'pg_tunggal').toLowerCase();
      const wantsComplex = rawType.includes('kompleks') || rawType.includes('complex');
      const wantsTrueFalse =
        rawType.includes('benar') || rawType.includes('true_false') || rawType.includes('tf');

      const passageStripped = stripInlineSvgMarkup(
        typeof q.passage === 'string' ? q.passage.trim() : ''
      );
      const questionStripped = stripInlineSvgMarkup(String(q.question || `Soal ${index + 1}`).trim());
      const explanationStripped = stripInlineSvgMarkup(
        String(q.explanation || 'Pembahasan tidak tersedia untuk soal ini.').trim()
      );

      const cleanChapterTag =
        typeof q.chapterTag === 'string' ? q.chapterTag.trim().slice(0, 120) : '';
      const candidateSvg = sanitizeDiagramSvg(
        q.diagramSvg || questionStripped.extractedSvg || passageStripped.extractedSvg
      );
      const cleanDiagramSvg = hasMeaningfulVisualGeometry(candidateSvg) ? candidateSvg : '';
      const cleanDiagramCaption =
        cleanDiagramSvg && typeof q.diagramCaption === 'string'
          ? q.diagramCaption.trim().slice(0, 300)
          : '';

      if (wantsTrueFalse && usedTrueFalse < limits.maxTrueFalse) {
        usedTrueFalse += 1;
        const rawIdx = typeof q.correctIndex === 'number' ? Math.round(q.correctIndex) : 0;
        const chosenText = (rawOptions[rawIdx] || '').toLowerCase();
        let tfCorrect = rawIdx === 1 ? 1 : 0;
        if (
          chosenText.includes('salah') ||
          chosenText.includes('false') ||
          chosenText.includes('lepat') ||
          chosenText.includes('kliru') ||
          chosenText.includes('luput') ||
          chosenText.includes('خطأ')
        ) {
          tfCorrect = 1;
        } else if (
          chosenText.includes('benar') ||
          chosenText.includes('true') ||
          chosenText.includes('leres') ||
          chosenText.includes('bener') ||
          chosenText.includes('tuhu') ||
          chosenText.includes('صحيح') ||
          chosenText.includes('صواب')
        ) {
          tfCorrect = 0;
        }

        return validateAndEnrichQuestionWithFormulaFallback({
          id: index + 1,
          questionType: 'benar_salah',
          passage: passageStripped.cleanText,
          question: questionStripped.cleanText || `Soal ${index + 1}`,
          options: ['Benar', 'Salah'],
          correctIndex: tfCorrect,
          explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia untuk soal ini.',
          conceptTag: String(q.conceptTag || fallbackKeyword).trim(),
          ...(cleanChapterTag ? { chapterTag: cleanChapterTag } : {}),
          difficultyLabel,
          ...(cleanDiagramSvg ? { diagramSvg: cleanDiagramSvg } : {}),
          ...(cleanDiagramCaption ? { diagramCaption: cleanDiagramCaption } : {}),
        });
      }

      const cleanOptions = [
        rawOptions[0] || 'Opsi A',
        rawOptions[1] || 'Opsi B',
        rawOptions[2] || 'Opsi C',
        rawOptions[3] || 'Opsi D',
        rawOptions[4] || 'Opsi E',
      ].map((opt, oIdx) => {
        const strippedOpt = stripInlineSvgMarkup(opt).cleanText
          .replace(/^(?:[A-Ea-e]|[أبجدهـ]|[\u0661-\u0665])[.)]\s+/, '')
          .trim();
        return strippedOpt || `Opsi ${String.fromCharCode(65 + oIdx)}`;
      });

      if (wantsComplex && usedComplex < limits.maxComplex) {
        usedComplex += 1;
        const rawIndices = Array.isArray(q.correctIndices) ? q.correctIndices : [];
        const validIndices = Array.from(
          new Set(
            rawIndices
              .map((n) => Math.round(Number(n)))
              .filter((n) => Number.isFinite(n) && n >= 0 && n <= 4)
          )
        ).sort((a, b) => a - b);

        if (validIndices.length < 2) {
          const fallbackA = Math.max(0, Math.min(4, Math.round(Number(q.correctIndex) || 0)));
          const fallbackB = (fallbackA + 1) % 5;
          validIndices.splice(0, validIndices.length, ...[fallbackA, fallbackB].sort((a, b) => a - b));
        }

        return validateAndEnrichQuestionWithFormulaFallback({
          id: index + 1,
          questionType: 'pg_kompleks',
          passage: passageStripped.cleanText,
          question: questionStripped.cleanText || `Soal ${index + 1}`,
          options: cleanOptions,
          correctIndex: validIndices[0],
          correctIndices: validIndices,
          explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia untuk soal ini.',
          conceptTag: String(q.conceptTag || fallbackKeyword).trim(),
          ...(cleanChapterTag ? { chapterTag: cleanChapterTag } : {}),
          difficultyLabel,
          ...(cleanDiagramSvg ? { diagramSvg: cleanDiagramSvg } : {}),
          ...(cleanDiagramCaption ? { diagramCaption: cleanDiagramCaption } : {}),
        });
      }

      const rawIdx = typeof q.correctIndex === 'number' ? Math.round(q.correctIndex) : 0;
      const correctIndex = Math.max(0, Math.min(4, rawIdx));

      return validateAndEnrichQuestionWithFormulaFallback({
        id: index + 1,
        questionType: 'pg_tunggal',
        passage: passageStripped.cleanText,
        question: questionStripped.cleanText || `Soal ${index + 1}`,
        options: cleanOptions,
        correctIndex,
        explanation: explanationStripped.cleanText || 'Pembahasan tidak tersedia untuk soal ini.',
        conceptTag: String(q.conceptTag || fallbackKeyword).trim(),
        ...(cleanChapterTag ? { chapterTag: cleanChapterTag } : {}),
        difficultyLabel,
        ...(cleanDiagramSvg ? { diagramSvg: cleanDiagramSvg } : {}),
        ...(cleanDiagramCaption ? { diagramCaption: cleanDiagramCaption } : {}),
      });
    });

  const studyGuide = sanitizeStudyGuideServer(parsed.studyGuide);

  return {
    title: normalizeFormulaRichText(String(parsed.title || `Latihan Soal: ${fallbackKeyword}`).trim()),
    topicSummary: normalizeFormulaRichText(
      String(
        parsed.topicSummary || `Paket latihan terstruktur untuk topik ${fallbackKeyword}.`
      ).trim()
    ),
    ...(studyGuide ? { studyGuide } : {}),
    questions: normalizedQuestions,
  };
}

const QUIZ_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: 'Judul paket latihan soal yang ringkas dan jelas.',
    },
    topicSummary: {
      type: Type.STRING,
      description:
        'Ringkasan 1-2 kalimat mengenai cakupan materi dan kompetensi yang dilatih pada paket soal ini.',
    },
    studyGuide: {
      type: Type.OBJECT,
      description:
        'Ringkasan materi lengkap yang mencakup seluruh bab/submateri pada kisi-kisi, disertai rumus hanya jika materi benar-benar memiliki rumus.',
      properties: {
        overview: {
          type: Type.STRING,
          description:
            'Penjelasan isi materi yang MENDIDIK dan SUBSTANTIF untuk SELURUH bab serta submateri dari kisi-kisi/topik (kelompokkan per bab dengan judul ### Nama Bab dan poin penjelasan). Wajib menjelaskan definisi, konsep inti, cara kerja/aturan, perbedaan antar-konsep, dan contoh singkat yang membantu belajar — DILARANG hanya menulis daftar topik atau kalimat pengantar seperti "Pada materi ini akan dibahas...".',
        },
        keyPoints: {
          type: Type.ARRAY,
          description:
            'Kosongkan [] karena seluruh ringkasan materi dan submateri sudah tergabung terstruktur di dalam overview.',
          items: { type: Type.STRING },
        },
        formulas: {
          type: Type.ARRAY,
          description:
            'OPSIONAL: HANYA diisi jika materi benar-benar memiliki rumus nyata (Matematika, Fisika, Kimia, Ekonomi, Statistika, Informatika/KKA, dsb). WAJIB isi [] jika materi non-hitungan atau tidak memiliki rumus relevan.',
          items: {
            type: Type.OBJECT,
            properties: {
              label: {
                type: Type.STRING,
                description: 'Nama rumus atau hukum yang relevan dengan kisi-kisi.',
              },
              formula: {
                type: Type.STRING,
                description: 'Bentuk rumus matematis/ekonomi/sains yang akurat.',
              },
              note: {
                type: Type.STRING,
                description: 'Keterangan variabel/simbol dan satuan singkat.',
              },
            },
            required: ['label', 'formula', 'note'],
          },
        },
      },
      required: ['overview', 'keyPoints', 'formulas'],
    },
    questions: {
      type: Type.ARRAY,
      description: 'Daftar butir soal sesuai tipe yang diminta.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: {
            type: Type.INTEGER,
            description: 'Nomor urut soal mulai dari 1.',
          },
          questionType: {
            type: Type.STRING,
            description:
              'Tipe soal: "pg_tunggal" (pilihan ganda A-E biasa), "pg_kompleks" (multi-pilih), atau "benar_salah" (2 opsi Benar/Salah).',
          },
          passage: {
            type: Type.STRING,
            description:
              'Teks bacaan/stimulus pendukung jika topik memerlukan teks (misal Analytical Exposition atau studi kasus). Kosongkan ("") jika soal langsung tanpa bacaan. DILARANG menulis tag <svg> di sini.',
          },
          question: {
            type: Type.STRING,
            description:
              'Teks pertanyaan utama yang bersih, jelas, dan tidak ambigu. DILARANG KERAS menulis tag <svg> atau markup HTML di dalam field ini (SVG hanya ditaruh di diagramSvg).',
          },
          options: {
            type: Type.ARRAY,
            description:
              'Untuk pg_tunggal dan pg_kompleks: tepat 5 pilihan jawaban tanpa awalan huruf A-E. Untuk benar_salah: tepat ["Benar", "Salah"].',
            items: { type: Type.STRING },
          },
          correctIndex: {
            type: Type.INTEGER,
            description:
              'Untuk pg_tunggal: indeks 0-4. Untuk benar_salah: 0 jika Benar, 1 jika Salah. Untuk pg_kompleks: indeks benar pertama.',
          },
          correctIndices: {
            type: Type.ARRAY,
            description:
              'Khusus untuk pg_kompleks: daftar 2 atau 3 indeks jawaban benar (dari 0-4). Untuk pg_tunggal atau benar_salah isi [].',
            items: { type: Type.INTEGER },
          },
          explanation: {
            type: Type.STRING,
            description:
              'Pembahasan lengkap yang menjelaskan alasan jawaban benar dan alasan pengecoh salah dengan merujuk pada isi teks/konsep opsi (JANGAN menyebut huruf "Opsi A/B/C/D/E").',
          },
          chapterTag: {
            type: Type.STRING,
            description:
              'Nama Bab / Materi Utama payung (2-4 kata, TANPA awalan "Bab 1:"/"Materi"). Gunakan label yang SAMA PERSIS untuk seluruh soal dan sub-konsep dalam bab yang sama (misal semua variasi PLSV/SPLDV/Grafik memakai satu chapterTag: "Persamaan Linear").',
          },
          conceptTag: {
            type: Type.STRING,
            description:
              'Label spesifik sub-konsep atau aspek yang diuji di bawah bab tersebut (2-5 kata, tidak sekadar mengulang persis chapterTag bila ada detail khusus).',
          },
          difficultyLabel: {
            type: Type.STRING,
            description: 'Salah satu dari: Dasar, Menengah, atau Sulit.',
          },
          diagramSvg: {
            type: Type.STRING,
            description:
              'Opsional: SVG visual bermutu tinggi (<svg viewBox="0 0 480 280" xmlns="http://www.w3.org/2000/svg">...</svg>) berupa tabel multi-kolom bergrid, grafik berkoordinat, kurva ekonomi, flowchart, decision tree, rangkaian listrik, atau bangun geometri. DILARANG membuat kotak teks biasa berisi kalimat. Isi "" jika soal tidak butuh visual.',
          },
          diagramCaption: {
            type: Type.STRING,
            description:
              'Keterangan singkat 1 kalimat untuk diagramSvg (kosongkan "" jika diagramSvg kosong).',
          },
        },
        required: [
          'id',
          'questionType',
          'passage',
          'question',
          'options',
          'correctIndex',
          'correctIndices',
          'explanation',
          'chapterTag',
          'conceptTag',
          'difficultyLabel',
          'diagramSvg',
          'diagramCaption',
        ],
      },
    },
  },
  required: ['title', 'topicSummary', 'studyGuide', 'questions'],
};

async function generateQuizBatch(params: {
  keyword: string;
  batchCount: number;
  difficulty: DifficultyLevel;
  languageMode: LanguageMode;
  complexCount: number;
  trueFalseCount: number;
  blueprintCombinedText: string;
  ragContextText?: string;
  binaryParts: Part[];
  enrichmentContext?: string;
  languageGuidanceNote?: string;
  batchDirective?: string;
  avoidQuestionsSummary?: string;
  variationLens?: string;
  includeStudyGuide?: boolean;
  includeDiagrams?: boolean;
  targetDiagramsInBatch?: number;
}): Promise<GeneratedQuiz> {
  const {
    keyword,
    batchCount,
    difficulty,
    languageMode,
    complexCount,
    trueFalseCount,
    blueprintCombinedText,
    ragContextText = '',
    binaryParts,
    enrichmentContext = '',
    languageGuidanceNote = '',
    batchDirective,
    avoidQuestionsSummary = '',
    variationLens = '',
    includeStudyGuide = true,
    includeDiagrams = true,
    targetDiagramsInBatch = Math.min(batchCount, 5),
  } = params;

  const hasBlueprint = Boolean(
    blueprintCombinedText.trim() || ragContextText.trim() || binaryParts.length > 0
  );
  const pgSingleCount = Math.max(0, batchCount - complexCount - trueFalseCount);

  const typeDistributionInstruction =
    complexCount > 0 || trueFalseCount > 0
      ? `Komposisi tipe soal WAJIB pada paket ini (total tetap tepat ${batchCount} soal):
- ${pgSingleCount} soal tipe "pg_tunggal": Pilihan ganda biasa dengan tepat 5 opsi (A–E), 1 jawaban benar pada "correctIndex" (0-4), dan "correctIndices": [].
${complexCount > 0 ? `- Maksimal/tepat ${complexCount} soal tipe "pg_kompleks": Pilihan ganda kompleks (lebih dari 1 pernyataan/jawaban benar) dengan tepat 5 opsi pada "options", "correctIndices" berisi 2 atau 3 indeks jawaban benar (0-4), dan "correctIndex" diisi elemen pertama "correctIndices".\n` : ''}${trueFalseCount > 0 ? `- Maksimal/tepat ${trueFalseCount} soal tipe "benar_salah": Pernyataan Benar atau Salah, "options" WAJIB tepat ["Benar", "Salah"], "correctIndex" diisi 0 jika pernyataan Benar atau 1 jika pernyataan Salah, dan "correctIndices": [].\n` : ''}`
      : `Seluruh ${batchCount} soal wajib bertipe "pg_tunggal" (pilihan ganda tunggal dengan tepat 5 opsi A–E dan "correctIndices": []).`;

  const systemInstruction = `Anda adalah perancang soal ujian dan tutor akademik berpengalaman yang menyusun latihan soal terstruktur, akurat, dan personal.
Tugas Anda adalah menghasilkan tepat ${batchCount} soal berkualitas tinggi.

${typeDistributionInstruction}
Aturan penyusunan soal:
1. Setiap soal wajib menguji pemahaman nyata (bukan soal ambigu, cacat logika, atau salah kunci). Verifikasi jawaban benar langkah demi langkah sebelum menuliskannya.
2. ${
    hasBlueprint
      ? 'PENTING — KESETIAAN PENUH PADA MATERI LAMPIRAN & RAG: Pengguna melampirkan materi/kisi-kisi yang telah diindeks ke dalam potongan Sumber RAG berperingkat relevansi tertinggi. Jadikan seluruh istilah, definisi, angka, tabel, kaidah, rumus, grafik, dan indikator pada potongan Sumber RAG & dokumen lampiran sebagai ACUAN KEBENARAN MUTLAK (TIDAK BOLEH bertentangan atau mengarang fakta di luar materi!). Petakan soal secara merata pada potongan Sumber RAG yang tersedia; manfaatkan referensi kurikulum terverifikasi untuk memperkaya variasi kasus dan pengecoh realistis.'
      : 'Susun soal yang menyeluruh, kaya variasi konteks, dan akurat terhadap kata kunci topik pengguna serta acuan kurikulum terverifikasi.'
  }
3. Jika topik atau kisi-kisi membutuhkan stimulus teks bacaan (misalnya Analytical Exposition, Hortatory Exposition, Narrative Text, Recount Text, Qiraah, studi kasus, tabel/data teks), sertakan teks bacaan yang kohesif pada field "passage" untuk soal terkait. Jika tidak membutuhkan bacaan, isi field "passage" dengan string kosong "".
4. Untuk tipe "pg_tunggal" dan "pg_kompleks", pastikan selalu ada tepat 5 opsi jawaban pada array "options" tanpa awalan huruf "A.", "B.", "C.", "D.", atau "E.". DILARANG membuat opsi yang bergantung pada urutan/huruf opsi lain seperti "Semua jawaban benar", "A dan B benar", atau "Tidak ada yang benar". PENGECOH BERKUALITAS: ke-4 opsi pengecoh wajib masuk akal bagi peserta yang kurang teliti (berasal dari miskonsepsi umum siswa, kesalahan langkah hitung wajar, atau tertukar antar-istilah serupa dalam materi) dengan panjang dan struktur kalimat yang seimbang dengan jawaban benar. Untuk tipe "benar_salah", "options" WAJIB tepat ["Benar", "Salah"].
5. Sebarkan kunci jawaban "pg_tunggal" secara acak dan merata di seluruh 0, 1, 2, 3, dan 4. Untuk "pg_kompleks", pastikan soal memang memiliki 2–3 jawaban benar yang jelas secara materi.
6. Field "explanation" wajib berupa pembahasan lengkap, terstruktur, dan mendidik (alasan jawaban benar + bukti/langkah + alasan pengecoh salah + inti konsep). PENTING: Dalam "explanation", sebutkan substansi/kutipan isi jawabannya langsung dan JANGAN pernah menyebut huruf opsi seperti "Opsi A", "Pilihan B", atau "Jawaban C". Untuk paket soal besar (>15 soal), jaga agar tiap pembahasan tetap padat, tajam, dan lengkap dalam 3-5 kalimat.
7. Field "chapterTag" WAJIB diisi nama Bab / Materi Utama payung yang konsisten (umumnya hanya 1-5 Bab utama untuk seluruh paket, tanpa awalan "Bab 1:" atau "Materi"). DILARANG memecah topik yang sama menjadi bab berbeda-beda (contoh: semua pembahasan PLSV, SPLDV, grafik garis, substitusi, eliminasi, dan penerapan soal cerita cukup memakai SATU "chapterTag" yang sama persis: "Persamaan Linear", lalu bedakan detailnya pada field "conceptTag"). Field "conceptTag" berisi 2-5 kata sub-konsep spesifik di bawah bab tersebut.
8. Tingkat kesulitan: ${DIFFICULTY_DESCRIPTIONS[difficulty]}
9. Pengaturan bahasa: ${LANGUAGE_INSTRUCTIONS[languageMode]}${languageGuidanceNote ? `\n   Catatan adaptasi materi: ${languageGuidanceNote}` : ''}
10. ${
    includeStudyGuide
      ? `Ringkasan Materi Sebelum Ujian ("studyGuide"):
- Field "overview" WAJIB menjelaskan ISI MATERI secara nyata dan mendidik untuk SELURUH bab dan submateri yang tercantum dalam kisi-kisi atau topik (JANGAN hanya menyebutkan daftar judul materi atau menulis kalimat pengantar seperti "Pada paket ini akan dibahas tentang...", "Materi ini mencakup...", atau "Siswa akan mempelajari...").
- Untuk setiap bab/submateri (format judul dengan "### Nama Bab" dan butir dengan "- "), jelaskan pengertian/definisi inti, mekanisme/aturan/langkah penting, perbedaan antar-konsep, serta contoh penerapan singkat yang konkret agar siswa benar-benar paham materi sebelum mengerjakan soal (tanpa membocorkan kunci jawaban soal). Jika materi melibatkan istilah/kosakata Arab, pisahkan teks Arab berharakat di luar tanda kurung dan arti Indonesianya di dalam tanda kurung dengan spasi rapi agar mudah dibaca.
- Gabungkan seluruh penjelasan bab dan submateri menjadi SATU kesatuan terstruktur di dalam "overview", dan isi "keyPoints": [].
- Field "formulas" bersifat OPSIONAL ketat: HANYA sertakan rumus jika materi memang memiliki rumus nyata (Matematika, Fisika, Kimia, Ekonomi, Statistika, Akuntansi, Koding/KKA, dsb.) yang relevan dengan kisi-kisi. Jika materi tidak memiliki rumus, WAJIB isi "formulas": [] dan DILARANG mengarang rumus atau pola yang tidak relevan.`
      : 'Field "studyGuide" pada bagian lanjutan ini cukup diisi kosong: {"overview": "", "keyPoints": [], "formulas": []} karena ringkasan materi lengkap sudah disusun di bagian pertama.'
  }
11. ${
    includeDiagrams
      ? `Diagram / Grafik / Visual Soal ("diagramSvg" & "diagramCaption"):
- Jika mata pelajaran/topik memungkinkan (Matematika, Ekonomi/Akuntansi, KKA/Informatika, IPA/Fisika/Kimia/Biologi, Geografi, Sosiologi/data, dll.), sertakan minimal ${targetDiagramsInBatch} soal bergambar BERKUALITAS TINGGI pada bagian ini (sehingga total paket mencapai minimal 5 soal bergambar bila materi relevan).
- DILARANG KERAS meletakkan kode <svg> di dalam field "question", "passage", "options", atau "explanation"! Kode SVG HANYA boleh berada di dalam field "diagramSvg".
- DILARANG KERAS membuat SVG malas yang hanya berupa 1 kotak <rect> berisi kalimat paragraf! Setiap diagram WAJIB punya nilai visual nyata yang membantu menjawab soal:
  * Ekonomi/Akuntansi: Tabel Persamaan Dasar Akuntansi multi-kolom (Harta | Utang | Modal / Kas | Perlengkapan | Utang Usaha | Ekuitas) dengan header berlatar #eff6ff & garis pemisah kolom/baris nyata, kurva Supply-Demand berpanah dengan titik ekuilibrium E & harga/kuantitas, atau diagram arus kas/pelaku ekonomi berpanah.
  * Matematika/Fisika: Bidang koordinat dengan garis grid (#e2e8f0), sumbu X-Y berpanah, skala angka rapi, garis/kurva/bangun geometri berlabel sudut/panjang sisi, atau diagram vektor gaya/rangkaian listrik dengan simbol standar.
  * KKA/Informatika: Flowchart berstandar (oval Mulai/Selesai, jajaran genjang Input/Output, persegi Proses, belah ketupat Keputusan dengan panah cabang Ya/Tidak jelas), Decision Tree berhierarki, gerbang logika (AND/OR/NOT/XOR), atau tabel kebenaran multi-kolom rapi.
- Aturan tata letak SVG agar TIDAK TERPOTONG: gunakan viewBox lebar seperti <svg viewBox="0 0 480 280" xmlns="http://www.w3.org/2000/svg">, sisakan margin >= 28px di kiri/kanan/atas/bawah (koordinat elemen di antara x=28..452, y=24..256), gunakan font-size="11" atau "12", label teks singkat (maks 22 karakter per sel/baris atau pecah dengan <tspan>) serta text-anchor="middle" untuk header/node agar teks tidak pernah terpotong di pinggir kanvas. Jangan membocorkan jawaban akhir di gambar. Hanya gunakan tag dasar SVG (svg, g, path, rect, circle, ellipse, line, polyline, polygon, text, tspan, defs, marker) tanpa <script>, <style>, <image>, <foreignObject>, <use>, atau event on*. Untuk soal yang tidak butuh visual, isi "diagramSvg": "" dan "diagramCaption": "".`
      : 'Pengguna menonaktifkan soal bergambar pada sesi ini: WAJIB isi "diagramSvg": "" dan "diagramCaption": "" pada seluruh butir soal. DILARANG menulis tag <svg> di field manapun.'
  }
12. KEUNIKAN SOAL (ANTI-DUPLIKASI): Setiap soal WAJIB memiliki skenario, studi kasus, angka/data, atau sudut pandang pertanyaan yang UNIK dan BERBEDA satu sama lain! DILARANG mengulang, memparafrasa, atau membuat versi kembar dari daftar soal terdahulu maupun antar-butir dalam paket ini. Jika sebuah konsep diuji lagi, WAJIB ubah kasus/tokoh/angkanya, sudut analisisnya (perbandingan, dampak terbalik, analisis kesalahan, atau konteks berbeda), dan jawaban kuncinya agar terasa 100% baru.
13. PENULISAN RUMUS MATEMATIKA, FISIKA, KIMIA & SAINS + AKURASI KUTIPAN:
- Seluruh ekspresi matematis, pangkat (mis. $3^4$, $x^2$), indeks/rumus kimia (mis. $\\text{H}_2\\text{O}$, $\\text{CO}_2$, $\\text{H}_2\\text{SO}_4$), pecahan ($\\frac{a}{b}$), akar ($\\sqrt{x}$), integral ($\\int_a^b f(x)\\,dx$), vektor ($\\vec{F}$), sudut/simbol Yunani ($\\theta$, $\\Delta t$, $\\lambda$), dan satuan ilmiah berpangkat ($\\text{m/s}^2$) WAJIB ditulis dengan sintaks LaTeX yang bersih di dalam delimiter $...$ (inline) atau $$...$$ (blok persamaan).
- DILARANG menampilkan teks mentah seperti "3^4", "x^2", "H2O", atau "sqrt(x)" di luar delimiter LaTeX, dan DILARANG mengubah angka, tanda operasi, pangkat, indeks, satuan, atau makna rumus di antara soal, pilihan jawaban, kunci, dan pembahasan.
- Dalam string JSON, pastikan seluruh backslash LaTeX ter-escape ganda dengan benar (contoh "\\\\frac{1}{2}", "\\\\sqrt{x}").
- Untuk ayat Al-Qur’an dan hadis: pertahankan teks sumber asli dan harakat secara akurat; JANGAN PERNAH mengarang atau memodifikasi kutipan seolah-olah asli.`;

  const runBatchAttempt = async (
    extraDirective = '',
    options?: { skipBinaryParts?: boolean }
  ): Promise<GeneratedQuiz> => {
    const activeBinaryParts = options?.skipBinaryParts ? [] : binaryParts;
    const fallbackBlueprintSection =
      !ragContextText && blueprintCombinedText
        ? `\n--- KISI-KISI & DOKUMEN MATERI ASLI ---\n${blueprintCombinedText}\n--- AKHIR KISI-KISI ---`
        : ragContextText && blueprintCombinedText.length <= 16000
          ? `\n--- RINGKASAN KONTEKS LENGKAP DOKUMEN ---\n${blueprintCombinedText}\n--- AKHIR RINGKASAN ---`
          : '';

    const promptLines = [
      `Buatkan tepat ${batchCount} butir soal yang masing-masing unik, segar, dan tidak mengulang soal lain.`,
      keyword ? `Kata kunci / fokus topik: "${keyword}".` : 'Fokus topik mengikuti kisi-kisi guru terlampir.',
      variationLens ? `\nArahan Variasi Sesi:\n${variationLens}` : '',
      enrichmentContext
        ? `\n--- PEMETAAN MATERI & REFERENSI KURIKULUM TERVERIFIKASI ---\n${enrichmentContext}\n--- AKHIR PEMETAAN ---`
        : '',
      ragContextText
        ? `\n--- SUMBER MATERI UTAMA TERRETRIEVAL (HYBRID RAG) ---\n${ragContextText}\n--- AKHIR SUMBER RAG ---`
        : '',
      fallbackBlueprintSection,
      avoidQuestionsSummary
        ? `\n--- DAFTAR SOAL YANG SUDAH ADA / PERNAH DIBUAT (DILARANG KERAS MENGULANG ATAU MEMPARAFRASA) ---\n${avoidQuestionsSummary}\n--- AKHIR DAFTAR LARANGAN ---`
        : '',
      batchDirective ? `\nInstruksi bagian ini: ${batchDirective}` : '',
      extraDirective ? `\nPeringatan koreksi wajib: ${extraDirective}` : '',
      `\nPastikan jumlah elemen dalam array "questions" tepat ${batchCount} soal baru yang unik dan tidak berulang.`,
    ]
      .filter(Boolean)
      .join('\n');

    const contents =
      activeBinaryParts.length > 0
        ? { parts: [...activeBinaryParts, { text: promptLines }] }
        : promptLines;

    const thinkingLevel =
      difficulty === 'sulit' || (hasBlueprint && batchCount <= 20)
        ? ThinkingLevel.MEDIUM
        : ThinkingLevel.LOW;

    const response = await executeGeminiWithFailover((ai, modelName) =>
      ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          systemInstruction,
          temperature: 0.9,
          thinkingConfig: {
            thinkingLevel:
              modelName === 'gemini-3.1-flash-lite'
                ? ThinkingLevel.MINIMAL
                : thinkingLevel,
          },
          responseMimeType: 'application/json',
          responseSchema: QUIZ_RESPONSE_SCHEMA,
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Model AI mengembalikan respons kosong.');
    }

    return normalizeQuizPayload(rawText, batchCount, keyword || 'Kisi-kisi Guru', {
      maxComplex: complexCount,
      maxTrueFalse: trueFalseCount,
    });
  };

  const hasExtractedTextFallback =
    ragContextText.trim().length > 180 || blueprintCombinedText.trim().length > 300;

  let normalized: GeneratedQuiz;
  try {
    normalized = await runBatchAttempt();
  } catch (firstErr) {
    if (isAuthOrInvalidKeyError(firstErr)) {
      throw firstErr;
    }
    const errText = firstErr instanceof Error ? firstErr.message : String(firstErr);
    const shouldDropBinary = binaryParts.length > 0 && hasExtractedTextFallback;
    console.warn(
      `Batch ${batchCount} soal mengalami kendala percobaan awal (${errText}); mencoba pemulihan otomatis${shouldDropBinary ? ' via teks RAG terindeks' : ''}...`
    );
    await new Promise((resolve) => setTimeout(resolve, 900));
    try {
      normalized = await runBatchAttempt(
        'Pastikan seluruh JSON lengkap dan valid sesuai skema tanpa terpotong.',
        { skipBinaryParts: shouldDropBinary }
      );
    } catch (secondErr) {
      if (binaryParts.length > 0 && !shouldDropBinary && hasExtractedTextFallback) {
        normalized = await runBatchAttempt(
          'Gunakan ringkasan materi teks yang tersedia dan pastikan JSON valid.',
          { skipBinaryParts: true }
        );
      } else {
        throw secondErr;
      }
    }
  }

  // Bounded 1-retry script integrity guard for Aksara Jawa and Arabic modes
  const combinedQuestionBlob = normalized.questions
    .map((q) => `${q.passage} ${q.question} ${q.options.join(' ')}`)
    .join(' ');

  if (
    (languageMode === 'jv_aksara' || languageMode === 'jv_mix') &&
    !containsJavanese(combinedQuestionBlob)
  ) {
    try {
      const retried = await runBatchAttempt(
        'Output sebelumnya belum menyertakan Aksara Jawa Unicode (U+A980–U+A9DF). Kali ini WAJIB menyertakan Aksara Jawa Unicode yang bermakna sesuai kaidah transliterasi Jawa baku pada soal yang relevan.'
      );
      const retriedBlob = retried.questions
        .map((q) => `${q.passage} ${q.question} ${q.options.join(' ')}`)
        .join(' ');
      if (containsJavanese(retriedBlob)) {
        normalized = retried;
      }
    } catch {
      // Keep original normalized result gracefully if corrective retry errors
    }
  } else if (
    (languageMode === 'ar_full' || languageMode === 'ar_id' || languageMode === 'ar_mix') &&
    !containsArabic(combinedQuestionBlob)
  ) {
    try {
      const retried = await runBatchAttempt(
        'Output sebelumnya belum mengandung aksara Arab berharakat lengkap. Kali ini WAJIB menyertakan teks Arab fusha berharakat lengkap sesuai mode bahasa yang dipilih.'
      );
      const retriedBlob = retried.questions
        .map((q) => `${q.passage} ${q.question} ${q.options.join(' ')}`)
        .join(' ');
      if (containsArabic(retriedBlob)) {
        normalized = retried;
      }
    } catch {
      // Keep original normalized result gracefully if corrective retry errors
    }
  }

  return normalized;
}

// =========================================================
// 1 VS 1 LIVE BATTLE ROOMS (SERVER-AUTHORITATIVE + WS)
// =========================================================
const BATTLE_DATA_FILE = path.resolve(SHARE_DATA_DIR, 'battle-rooms.json');
const BATTLE_CODE_REGEX = /^TND-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
const BATTLE_TTL_MS = 24 * 60 * 60 * 1000; // 1 day (24 hours)
const MAX_STORED_BATTLES = 300;
const MAX_BATTLE_CHAT_MESSAGES = 80;
const MAX_BATTLE_CHAT_LENGTH = 200;
const BATTLE_CHAT_COOLDOWN_MS = 750;

interface StoredBattleParticipant {
  clientId: string;
  name: string;
  role: BattleRole;
  joinedAt: string;
  connected: boolean;
  answers: Record<number, QuizAnswerValue>;
  finished: boolean;
  finishedAtMs: number | null;
  elapsedSeconds: number | null;
  score: number | null;
  correctCount: number | null;
  incorrectCount: number | null;
  unansweredCount: number | null;
  screenExitCount?: number;
  copyAttemptCount?: number;
  violations?: BattleViolationEvent[];
  lastViolationAtMs?: Partial<Record<BattleViolationType, number>>;
  lastChatAtMs?: number;
}

interface StoredBattleRoom {
  code: string;
  status: BattleStatus;
  createdAt: string;
  expiresAt: string;
  durationMinutes: number;
  startedAtMs: number | null;
  endsAtMs: number | null;
  finishedAtMs: number | null;
  quiz: GeneratedQuiz;
  config: QuizConfig;
  participants: StoredBattleParticipant[];
  chatMessages?: BattleChatMessage[];
  winnerClientId: string | null;
  winReason: BattleWinReason | null;
}

const battleStore = new Map<string, StoredBattleRoom>();
const battleExpiryTimers = new Map<string, NodeJS.Timeout>();
const battleSockets = new Map<string, Set<{ ws: WebSocket; clientId: string }>>();
let battlePersistQueue: Promise<void> = Promise.resolve();

function resolveBattleClientIdFromHeader(req: express.Request): string | null {
  const headerId = String(req.header('x-aksara-client-id') || '').trim();
  if (headerId && /^[a-zA-Z0-9_-]{8,80}$/.test(headerId)) {
    return headerId;
  }
  return null;
}

function sanitizeBattleClientId(raw: unknown): string | null {
  const id = String(raw || '').trim();
  return /^[a-zA-Z0-9_-]{8,80}$/.test(id) ? id : null;
}

function sanitizeBattlePlayerName(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  return cleaned || fallback;
}

function generateBattleCode(): string {
  for (let attempt = 0; attempt < 25; attempt++) {
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += SHORT_CODE_ALPHABET[crypto.randomInt(0, SHORT_CODE_ALPHABET.length)];
    }
    const candidate = `TND-${suffix}`;
    if (!battleStore.has(candidate)) {
      return candidate;
    }
  }
  throw new Error('Gagal menghasilkan kode room tanding unik.');
}

function sanitizeBattleAnswers(
  rawAnswers: unknown,
  questions: QuestionItem[]
): Record<number, QuizAnswerValue> {
  if (!rawAnswers || typeof rawAnswers !== 'object') return {};
  const input = rawAnswers as Record<string, unknown>;
  const clean: Record<number, QuizAnswerValue> = {};

  for (const q of questions) {
    const val = input[String(q.id)];
    if (val === undefined || val === null) continue;
    const maxOpt = Math.max(0, q.options.length - 1);
    if (q.questionType === 'pg_kompleks') {
      if (Array.isArray(val)) {
        const list = Array.from(
          new Set(
            val
              .map((n) => Number(n))
              .filter((n) => Number.isInteger(n) && n >= 0 && n <= maxOpt)
          )
        ).sort((a, b) => a - b);
        if (list.length > 0) {
          clean[q.id] = list;
        }
      }
    } else if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= maxOpt) {
      clean[q.id] = val;
    }
  }
  return clean;
}

function computeParticipantMetrics(
  questions: QuestionItem[],
  answers: Record<number, QuizAnswerValue>
): {
  score: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
} {
  let correctCount = 0;
  let incorrectCount = 0;
  for (const q of questions) {
    const ans = answers[q.id];
    if (!isQuestionAnswered(q, ans)) continue;
    if (isAnswerCorrect(q, ans)) {
      correctCount += 1;
    } else {
      incorrectCount += 1;
    }
  }
  const total = questions.length;
  const unansweredCount = Math.max(0, total - correctCount - incorrectCount);
  const score = total > 0 ? Math.round((correctCount / total) * 100) : 0;
  return { score, correctCount, incorrectCount, unansweredCount };
}

function stripQuizForActiveBattle(quiz: GeneratedQuiz): GeneratedQuiz {
  return {
    title: quiz.title,
    topicSummary: quiz.topicSummary,
    questions: quiz.questions.map((q) => ({
      ...q,
      correctIndex: 0,
      ...(q.questionType === 'pg_kompleks' ? { correctIndices: [] } : {}),
      explanation: '',
    })),
  };
}

function buildBattleClientView(
  room: StoredBattleRoom,
  viewerClientId: string | null
): BattleRoomClientView {
  const me = viewerClientId
    ? room.participants.find((p) => p.clientId === viewerClientId) || null
    : null;
  const isFinished = room.status === 'finished';

  const participants: BattleParticipantSummary[] = room.participants.map((p) => {
    const base: BattleParticipantSummary = {
      clientId: p.clientId,
      name: p.name,
      role: p.role,
      joinedAt: p.joinedAt,
      connected: p.connected,
    };
    if (isFinished) {
      const screenExitCount = Math.max(0, Number(p.screenExitCount) || 0);
      const copyAttemptCount = Math.max(0, Number(p.copyAttemptCount) || 0);
      return {
        ...base,
        finished: p.finished,
        score: p.score ?? 0,
        correctCount: p.correctCount ?? 0,
        incorrectCount: p.incorrectCount ?? 0,
        unansweredCount: p.unansweredCount ?? room.quiz.questions.length,
        elapsedSeconds: p.elapsedSeconds ?? room.durationMinutes * 60,
        answers: p.answers,
        screenExitCount,
        copyAttemptCount,
        violationCount: screenExitCount + copyAttemptCount,
        violations: Array.isArray(p.violations) ? p.violations : [],
      };
    }
    return base;
  });

  const myExitCount = Math.max(0, Number(me?.screenExitCount) || 0);
  const myCopyCount = Math.max(0, Number(me?.copyAttemptCount) || 0);

  return {
    code: room.code,
    status: room.status,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    durationMinutes: room.durationMinutes,
    startedAtMs: room.startedAtMs,
    endsAtMs: room.endsAtMs,
    finishedAtMs: room.finishedAtMs,
    serverNowMs: Date.now(),
    title: room.quiz.title,
    topicSummary: room.quiz.topicSummary,
    questionCount: room.quiz.questions.length,
    difficulty: room.config.difficulty,
    myRole: me?.role || null,
    myFinished: Boolean(me?.finished),
    myScore: me?.finished ? me.score : null,
    myCorrectCount: me?.finished ? me.correctCount : null,
    myElapsedSeconds: me?.finished ? me.elapsedSeconds : null,
    myScreenExitCount: me ? myExitCount : 0,
    myCopyAttemptCount: me ? myCopyCount : 0,
    myViolationCount: me ? myExitCount + myCopyCount : 0,
    myAnswers: me ? me.answers : {},
    participants,
    ...(me && !isFinished
      ? { chatMessages: Array.isArray(room.chatMessages) ? room.chatMessages : [] }
      : {}),
    ...(room.status === 'active'
      ? { quiz: stripQuizForActiveBattle(room.quiz), config: room.config }
      : {}),
    ...(room.status === 'finished' ? { quiz: room.quiz, config: room.config } : {}),
    winnerClientId: isFinished ? room.winnerClientId : null,
    winReason: isFinished ? room.winReason : null,
  };
}

function recordParticipantViolation(
  room: StoredBattleRoom,
  clientId: string,
  rawType: unknown,
  rawDetail?: unknown
): boolean {
  if (room.status !== 'active') return false;
  if (room.endsAtMs && Date.now() >= room.endsAtMs) {
    finalizeBattleRoom(room);
    return false;
  }

  const participant = room.participants.find((p) => p.clientId === clientId);
  if (!participant || participant.finished) return false;

  const vType: BattleViolationType | null =
    rawType === 'screen_exit' || rawType === 'copy_attempt' ? rawType : null;
  if (!vType) return false;

  const nowMs = Date.now();
  if (!participant.lastViolationAtMs) {
    participant.lastViolationAtMs = {};
  }
  const prevMs = participant.lastViolationAtMs[vType] || 0;
  if (nowMs - prevMs < 700) {
    return false;
  }
  participant.lastViolationAtMs[vType] = nowMs;

  if (vType === 'screen_exit') {
    participant.screenExitCount = Math.min(999, (Number(participant.screenExitCount) || 0) + 1);
  } else {
    participant.copyAttemptCount = Math.min(999, (Number(participant.copyAttemptCount) || 0) + 1);
  }

  const detail =
    typeof rawDetail === 'string' && rawDetail.trim()
      ? rawDetail.replace(/\s+/g, ' ').trim().slice(0, 80)
      : undefined;

  if (!Array.isArray(participant.violations)) {
    participant.violations = [];
  }
  participant.violations = [
    ...participant.violations.slice(-99),
    {
      type: vType,
      timestamp: new Date(nowMs).toISOString(),
      ...(detail ? { detail } : {}),
    },
  ];

  schedulePersistBattleRooms();
  sendBattleStateToClient(room, clientId);
  return true;
}

function persistBattleRoomsSync(): void {
  try {
    writeJsonFileAtomicSync(BATTLE_DATA_FILE, 'battle-rooms', Array.from(battleStore.values()));
  } catch (err) {
    console.warn('Failed to sync persist battle rooms:', err instanceof Error ? err.message : err);
  }
}

function schedulePersistBattleRooms(): void {
  if (!BATTLE_DATA_FILE.startsWith(SHARE_DATA_DIR + path.sep)) {
    return;
  }
  const snapshot = Array.from(battleStore.values());
  battlePersistQueue = battlePersistQueue
    .then(async () => {
      await fsPromises.mkdir(SHARE_DATA_DIR, { recursive: true });
      const tmpFile = path.resolve(SHARE_DATA_DIR, `battle-rooms.${process.pid}.tmp`);
      if (!tmpFile.startsWith(SHARE_DATA_DIR + path.sep)) {
        return;
      }
      await fsPromises.writeFile(tmpFile, JSON.stringify(snapshot), 'utf8');
      await fsPromises.rename(tmpFile, BATTLE_DATA_FILE);
    })
    .catch((err) => {
      console.warn('Failed to persist battle rooms:', err instanceof Error ? err.message : err);
    });
}

function sendBattleStateToClient(room: StoredBattleRoom, targetClientId: string): void {
  const subs = battleSockets.get(room.code);
  if (!subs) return;
  for (const sub of subs) {
    if (sub.clientId === targetClientId && sub.ws.readyState === WebSocket.OPEN) {
      sub.ws.send(
        JSON.stringify({
          type: 'battle:state',
          room: buildBattleClientView(room, sub.clientId),
        })
      );
    }
  }
}

function broadcastBattleState(room: StoredBattleRoom): void {
  const subs = battleSockets.get(room.code);
  if (!subs) return;
  for (const sub of subs) {
    if (sub.ws.readyState === WebSocket.OPEN) {
      sub.ws.send(
        JSON.stringify({
          type: 'battle:state',
          room: buildBattleClientView(room, sub.clientId),
        })
      );
    }
  }
}

function broadcastBattleChatMessage(code: string, message: BattleChatMessage): void {
  const subs = battleSockets.get(code);
  if (!subs) return;
  const payload = JSON.stringify({
    type: 'battle:chat_message',
    code,
    message,
  });
  for (const sub of subs) {
    if (sub.ws.readyState === WebSocket.OPEN) {
      sub.ws.send(payload);
    }
  }
}

function appendBattleChatMessage(
  room: StoredBattleRoom,
  clientId: string,
  rawText: unknown,
  rawClientMsgId?: unknown
): {
  ok: boolean;
  message?: BattleChatMessage;
  rateLimited?: boolean;
  error?: string;
} {
  if (room.status === 'finished') {
    return { ok: false, error: 'Duel sudah berakhir.' };
  }
  if (room.status === 'active' && room.endsAtMs && Date.now() >= room.endsAtMs) {
    finalizeBattleRoom(room);
    return { ok: false, error: 'Waktu duel telah berakhir.' };
  }

  const participant = room.participants.find((p) => p.clientId === clientId);
  if (!participant) {
    return { ok: false, error: 'Hanya peserta duel yang dapat mengirim pesan.' };
  }

  const cleanText = String(rawText ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_BATTLE_CHAT_LENGTH);
  if (!cleanText) {
    return { ok: false, error: 'Pesan tidak boleh kosong.' };
  }

  if (!Array.isArray(room.chatMessages)) {
    room.chatMessages = [];
  }

  const cleanClientId =
    typeof rawClientMsgId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(rawClientMsgId.trim())
      ? rawClientMsgId.trim()
      : null;

  if (cleanClientId) {
    const existing = room.chatMessages.find((m) => m.id === cleanClientId);
    if (existing) {
      return { ok: true, message: existing };
    }
  }

  const nowMs = Date.now();
  if (participant.lastChatAtMs && nowMs - participant.lastChatAtMs < BATTLE_CHAT_COOLDOWN_MS) {
    return {
      ok: false,
      rateLimited: true,
      error: 'Tunggu sebentar sebelum mengirim pesan lagi.',
    };
  }
  participant.lastChatAtMs = nowMs;

  const message: BattleChatMessage = {
    id: cleanClientId || crypto.randomUUID(),
    senderClientId: participant.clientId,
    senderName: participant.name,
    senderRole: participant.role,
    text: cleanText,
    createdAt: new Date(nowMs).toISOString(),
  };

  room.chatMessages = [...room.chatMessages.slice(-(MAX_BATTLE_CHAT_MESSAGES - 1)), message];
  schedulePersistBattleRooms();
  broadcastBattleChatMessage(room.code, message);
  return { ok: true, message };
}

function clearBattleExpiryTimer(code: string): void {
  const existing = battleExpiryTimers.get(code);
  if (existing) {
    clearTimeout(existing);
    battleExpiryTimers.delete(code);
  }
}

function finalizeBattleRoom(room: StoredBattleRoom): void {
  if (room.status === 'finished') return;
  clearBattleExpiryTimer(room.code);

  const nowMs = Date.now();
  const maxDurationSeconds = Math.max(60, room.durationMinutes * 60);
  const startMs = room.startedAtMs ?? nowMs;

  for (const participant of room.participants) {
    if (!participant.finished) {
      participant.finished = true;
      participant.finishedAtMs = nowMs;
      participant.elapsedSeconds = Math.max(
        1,
        Math.min(maxDurationSeconds, Math.round((nowMs - startMs) / 1000))
      );
    }
    const metrics = computeParticipantMetrics(room.quiz.questions, participant.answers);
    participant.score = metrics.score;
    participant.correctCount = metrics.correctCount;
    participant.incorrectCount = metrics.incorrectCount;
    participant.unansweredCount = metrics.unansweredCount;
  }

  room.status = 'finished';
  room.finishedAtMs = nowMs;

  if (room.participants.length === 2) {
    const [p1, p2] = room.participants;
    const s1 = p1.score ?? 0;
    const s2 = p2.score ?? 0;
    const t1 = p1.elapsedSeconds ?? maxDurationSeconds;
    const t2 = p2.elapsedSeconds ?? maxDurationSeconds;

    if (s1 > s2) {
      room.winnerClientId = p1.clientId;
      room.winReason = 'score';
    } else if (s2 > s1) {
      room.winnerClientId = p2.clientId;
      room.winReason = 'score';
    } else if (t1 < t2) {
      room.winnerClientId = p1.clientId;
      room.winReason = 'speed';
    } else if (t2 < t1) {
      room.winnerClientId = p2.clientId;
      room.winReason = 'speed';
    } else {
      room.winnerClientId = null;
      room.winReason = 'draw';
    }
  } else if (room.participants.length === 1) {
    room.winnerClientId = room.participants[0].clientId;
    room.winReason = 'score';
  }

  persistBattleRoomsSync();
  broadcastBattleState(room);
}

function scheduleBattleExpiryTimer(room: StoredBattleRoom): void {
  clearBattleExpiryTimer(room.code);
  if (room.status !== 'active' || !room.endsAtMs) return;
  const delayMs = room.endsAtMs - Date.now();
  if (delayMs <= 0) {
    finalizeBattleRoom(room);
    return;
  }
  const timer = setTimeout(() => {
    battleExpiryTimers.delete(room.code);
    const current = battleStore.get(room.code);
    if (current && current.status === 'active') {
      finalizeBattleRoom(current);
    }
  }, Math.min(delayMs, 24 * 60 * 60 * 1000));
  battleExpiryTimers.set(room.code, timer);
}

function submitParticipantBattleAnswers(
  room: StoredBattleRoom,
  clientId: string,
  rawAnswers: unknown
): { updated: boolean; finalized: boolean } {
  if (room.status !== 'active') {
    return { updated: false, finalized: false };
  }
  const participant = room.participants.find((p) => p.clientId === clientId);
  if (!participant) {
    return { updated: false, finalized: false };
  }

  if (!participant.finished) {
    participant.answers = sanitizeBattleAnswers(rawAnswers, room.quiz.questions);
    const nowMs = Date.now();
    const maxDurationSeconds = Math.max(60, room.durationMinutes * 60);
    const startMs = room.startedAtMs ?? nowMs;
    participant.finished = true;
    participant.finishedAtMs = nowMs;
    participant.elapsedSeconds = Math.max(
      1,
      Math.min(maxDurationSeconds, Math.round((nowMs - startMs) / 1000))
    );
    const metrics = computeParticipantMetrics(room.quiz.questions, participant.answers);
    participant.score = metrics.score;
    participant.correctCount = metrics.correctCount;
    participant.incorrectCount = metrics.incorrectCount;
    participant.unansweredCount = metrics.unansweredCount;
  }

  const allFinished =
    room.participants.length >= 2 && room.participants.every((p) => p.finished);
  if (allFinished) {
    finalizeBattleRoom(room);
    return { updated: true, finalized: true };
  }

  persistBattleRoomsSync();
  // Send receipt ONLY to the submitting participant so the opponent's status remains hidden!
  sendBattleStateToClient(room, clientId);
  return { updated: true, finalized: false };
}

function pruneExpiredBattleRooms(): boolean {
  const now = Date.now();
  let removed = false;
  for (const [code, room] of battleStore.entries()) {
    const exp = Date.parse(room.expiresAt);
    if (!Number.isFinite(exp) || exp <= now) {
      clearBattleExpiryTimer(code);
      battleStore.delete(code);
      removed = true;
    }
  }
  return removed;
}

function loadBattleRoomsFromDisk(): void {
  try {
    if (!BATTLE_DATA_FILE.startsWith(SHARE_DATA_DIR + path.sep)) {
      return;
    }
    if (!fs.existsSync(BATTLE_DATA_FILE)) {
      return;
    }
    const raw = fs.readFileSync(BATTLE_DATA_FILE, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;

    const now = Date.now();
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.code === 'string' &&
        BATTLE_CODE_REGEX.test(item.code) &&
        typeof item.expiresAt === 'string' &&
        Date.parse(item.expiresAt) > now &&
        item.quiz &&
        Array.isArray(item.participants)
      ) {
        const room = item as StoredBattleRoom;
        room.chatMessages = Array.isArray(room.chatMessages) ? room.chatMessages.slice(-MAX_BATTLE_CHAT_MESSAGES) : [];
        room.participants = room.participants.map((p) => ({
          ...p,
          connected: false,
          screenExitCount: Math.max(0, Number(p.screenExitCount) || 0),
          copyAttemptCount: Math.max(0, Number(p.copyAttemptCount) || 0),
          violations: Array.isArray(p.violations) ? p.violations : [],
        }));
        battleStore.set(room.code, room);
        if (room.status === 'active') {
          scheduleBattleExpiryTimer(room);
        }
      }
    }
  } catch (err) {
    console.warn('Could not load saved battle rooms:', err instanceof Error ? err.message : err);
  }
}

loadBattleRoomsFromDisk();

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  const server = http.createServer(app);
  server.requestTimeout = 360_000;
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
  const wss = new WebSocketServer({ server, path: '/ws/battle' });

  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
      const clientId = sanitizeBattleClientId(url.searchParams.get('clientId'));

      if (!BATTLE_CODE_REGEX.test(code) || !clientId) {
        ws.send(JSON.stringify({ type: 'battle:error', error: 'Kode room atau identitas klien tidak valid.' }));
        ws.close();
        return;
      }

      pruneExpiredBattleRooms();
      const room = battleStore.get(code);
      if (!room) {
        ws.send(JSON.stringify({ type: 'battle:error', error: 'Room tanding tidak ditemukan atau sudah kedaluwarsa.' }));
        ws.close();
        return;
      }

      if (room.status === 'active' && room.endsAtMs && Date.now() >= room.endsAtMs) {
        finalizeBattleRoom(room);
      }

      const sub = { ws, clientId };
      let subs = battleSockets.get(code);
      if (!subs) {
        subs = new Set();
        battleSockets.set(code, subs);
      }
      subs.add(sub);

      const participant = room.participants.find((p) => p.clientId === clientId);
      if (participant) {
        participant.connected = true;
        if (room.status === 'waiting') {
          broadcastBattleState(room);
        } else {
          sendBattleStateToClient(room, clientId);
        }
      } else {
        ws.send(
          JSON.stringify({
            type: 'battle:state',
            room: buildBattleClientView(room, clientId),
          })
        );
      }

      ws.on('message', (rawMsg) => {
        try {
          const parsed = JSON.parse(String(rawMsg || '')) as {
            type?: string;
            answers?: Record<number, QuizAnswerValue>;
            violationType?: unknown;
            detail?: unknown;
            text?: unknown;
            clientMsgId?: unknown;
          };
          const liveRoom = battleStore.get(code);
          if (!liveRoom) return;

          if (parsed.type === 'ping') {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'pong', serverNowMs: Date.now() }));
            }
            return;
          }

          if (parsed.type === 'battle:sync_answers') {
            if (liveRoom.status !== 'active') return;
            if (liveRoom.startedAtMs && Date.now() < liveRoom.startedAtMs) return;
            if (liveRoom.endsAtMs && Date.now() >= liveRoom.endsAtMs) {
              finalizeBattleRoom(liveRoom);
              return;
            }
            const p = liveRoom.participants.find((item) => item.clientId === clientId);
            if (p && !p.finished) {
              p.answers = sanitizeBattleAnswers(parsed.answers, liveRoom.quiz.questions);
              schedulePersistBattleRooms();
            }
            return;
          }

          if (parsed.type === 'battle:violation') {
            if (liveRoom.status === 'active' && (!liveRoom.startedAtMs || Date.now() >= liveRoom.startedAtMs)) {
              recordParticipantViolation(liveRoom, clientId, parsed.violationType, parsed.detail);
            }
            return;
          }

          if (parsed.type === 'battle:chat') {
            const chatResult = appendBattleChatMessage(
              liveRoom,
              clientId,
              parsed.text,
              parsed.clientMsgId
            );
            if (!chatResult.ok && chatResult.error && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'battle:chat_error',
                  error: chatResult.error,
                })
              );
            }
            return;
          }

          if (parsed.type === 'battle:submit') {
            if (liveRoom.status === 'active') {
              if (liveRoom.startedAtMs && Date.now() < liveRoom.startedAtMs) return;
              submitParticipantBattleAnswers(liveRoom, clientId, parsed.answers);
            } else if (liveRoom.status === 'finished') {
              sendBattleStateToClient(liveRoom, clientId);
            }
          }
        } catch {
          // Ignore malformed client WS messages
        }
      });

      ws.on('close', () => {
        const roomSubs = battleSockets.get(code);
        if (roomSubs) {
          roomSubs.delete(sub);
          if (roomSubs.size === 0) {
            battleSockets.delete(code);
          }
        }
        const liveRoom = battleStore.get(code);
        if (liveRoom) {
          const stillHasSocket =
            roomSubs && Array.from(roomSubs).some((s) => s.clientId === clientId);
          if (!stillHasSocket) {
            const p = liveRoom.participants.find((item) => item.clientId === clientId);
            if (p) {
              p.connected = false;
              if (liveRoom.status === 'waiting') {
                broadcastBattleState(liveRoom);
              }
            }
          }
        }
      });
    } catch {
      ws.close();
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  const resolveSafeOriginForSeo = (req: express.Request): string => {
    const rawAppUrl = String(process.env.APP_URL || '').trim();
    if (/^https?:\/\/[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawAppUrl)) {
      return rawAppUrl.replace(/\/+$/, '');
    }
    const rawHost = String(req.header('x-forwarded-host') || req.header('host') || '')
      .split(',')[0]
      .trim();
    const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)
      ? rawHost
      : 'aksara-latih.ai.studio';
    const rawProto = String(req.header('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const safeProto = rawProto === 'http' ? 'http' : 'https';
    return `${safeProto}://${safeHost}`;
  };

  app.get('/robots.txt', (req, res) => {
    const origin = resolveSafeOriginForSeo(req);
    res
      .type('text/plain; charset=utf-8')
      .send(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = resolveSafeOriginForSeo(req);
    const todayIso = new Date().toISOString().slice(0, 10);
    res.type('application/xml; charset=utf-8').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url>\n` +
        `    <loc>${origin}/</loc>\n` +
        `    <lastmod>${todayIso}</lastmod>\n` +
        `    <changefreq>weekly</changefreq>\n` +
        `    <priority>1.0</priority>\n` +
        `  </url>\n` +
        `</urlset>\n`
    );
  });

  // =========================================================
  // 1 VS 1 LIVE BATTLE HTTP ENDPOINTS
  // =========================================================
  app.post('/api/battle/create', (req, res) => {
    try {
      const clientId = resolveBattleClientIdFromHeader(req);
      if (!clientId) {
        res.status(400).json({ error: 'Identitas klien tidak valid.' });
        return;
      }

      const sanitized = sanitizeSharedPayloadForStorage(req.body?.payload);
      const byteLength = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
      if (byteLength > MAX_SHARE_PAYLOAD_BYTES) {
        res.status(413).json({
          error: 'Ukuran paket soal terlalu besar untuk sesi tanding.',
        });
        return;
      }

      const hostName = sanitizeBattlePlayerName(req.body?.hostName, 'Pembuat Room');
      const rawDuration = Number(req.body?.durationMinutes);
      const durationMinutes = Number.isFinite(rawDuration)
        ? Math.max(1, Math.min(120, Math.round(rawDuration)))
        : Math.max(5, Math.min(120, sanitized.config.durationMinutes || 10));

      pruneExpiredBattleRooms();
      while (battleStore.size >= MAX_STORED_BATTLES) {
        const oldestKey = battleStore.keys().next().value;
        if (!oldestKey) break;
        clearBattleExpiryTimer(oldestKey);
        battleStore.delete(oldestKey);
      }

      const code = generateBattleCode();
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + BATTLE_TTL_MS).toISOString();
      const battleConfig: QuizConfig = {
        ...sanitized.config,
        durationMinutes,
        studyMode: 'ujian',
      };

      const room: StoredBattleRoom = {
        code,
        status: 'waiting',
        createdAt: nowIso,
        expiresAt,
        durationMinutes,
        startedAtMs: null,
        endsAtMs: null,
        finishedAtMs: null,
        quiz: sanitized.quiz,
        config: battleConfig,
        chatMessages: [],
        participants: [
          {
            clientId,
            name: hostName,
            role: 'host',
            joinedAt: nowIso,
            connected: true,
            answers: {},
            finished: false,
            finishedAtMs: null,
            elapsedSeconds: null,
            score: null,
            correctCount: null,
            incorrectCount: null,
            unansweredCount: null,
            screenExitCount: 0,
            copyAttemptCount: 0,
            violations: [],
          },
        ],
        winnerClientId: null,
        winReason: null,
      };

      battleStore.set(code, room);
      persistBattleRoomsSync();
      res.status(201).json({
        code,
        room: buildBattleClientView(room, clientId),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal membuat room tanding 1 vs 1.',
      });
    }
  });

  app.post('/api/battle/restore', (req, res) => {
    try {
      const clientId = resolveBattleClientIdFromHeader(req);
      if (!clientId) {
        res.status(400).json({ error: 'Identitas klien tidak valid.' });
        return;
      }

      const code = String(req.body?.code || '').trim().toUpperCase();
      if (!BATTLE_CODE_REGEX.test(code)) {
        res.status(400).json({ error: 'Format kode room tidak valid.' });
        return;
      }

      pruneExpiredBattleRooms();
      const existing = battleStore.get(code);
      if (existing) {
        const isExistingHost = existing.participants.some(
          (p) => p.clientId === clientId && p.role === 'host'
        );
        if (!isExistingHost) {
          res.status(409).json({
            error: 'Kode room sudah aktif digunakan oleh sesi tanding lain.',
          });
          return;
        }
        res.status(200).json({
          code: existing.code,
          room: buildBattleClientView(existing, clientId),
          restored: false,
        });
        return;
      }

      const nowMs = Date.now();
      const parsedCreatedMs = Date.parse(String(req.body?.createdAt || ''));
      const safeCreatedMs =
        Number.isFinite(parsedCreatedMs) && parsedCreatedMs <= nowMs
          ? Math.max(nowMs - BATTLE_TTL_MS, parsedCreatedMs)
          : nowMs;
      const parsedExpiresMs = Date.parse(String(req.body?.expiresAt || ''));
      const maxAllowedExpiresMs = Math.min(safeCreatedMs + BATTLE_TTL_MS, nowMs + BATTLE_TTL_MS);
      const effectiveExpiresMs = Number.isFinite(parsedExpiresMs)
        ? Math.min(parsedExpiresMs, maxAllowedExpiresMs)
        : maxAllowedExpiresMs;

      if (effectiveExpiresMs <= nowMs) {
        res.status(410).json({
          error: 'Room tanding sudah melewati masa berlaku 1 hari (24 jam).',
        });
        return;
      }

      const sanitized = sanitizeSharedPayloadForStorage(req.body?.payload);
      const byteLength = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
      if (byteLength > MAX_SHARE_PAYLOAD_BYTES) {
        res.status(413).json({
          error: 'Ukuran paket soal terlalu besar untuk sesi tanding.',
        });
        return;
      }

      const hostName = sanitizeBattlePlayerName(req.body?.hostName, 'Pembuat Room');
      const rawDuration = Number(req.body?.durationMinutes);
      const durationMinutes = Number.isFinite(rawDuration)
        ? Math.max(1, Math.min(120, Math.round(rawDuration)))
        : Math.max(5, Math.min(120, sanitized.config.durationMinutes || 10));

      while (battleStore.size >= MAX_STORED_BATTLES) {
        const oldestKey = battleStore.keys().next().value;
        if (!oldestKey) break;
        clearBattleExpiryTimer(oldestKey);
        battleStore.delete(oldestKey);
      }

      const createdAtIso = new Date(safeCreatedMs).toISOString();
      const expiresAtIso = new Date(effectiveExpiresMs).toISOString();
      const battleConfig: QuizConfig = {
        ...sanitized.config,
        durationMinutes,
        studyMode: 'ujian',
      };

      const room: StoredBattleRoom = {
        code,
        status: 'waiting',
        createdAt: createdAtIso,
        expiresAt: expiresAtIso,
        durationMinutes,
        startedAtMs: null,
        endsAtMs: null,
        finishedAtMs: null,
        quiz: sanitized.quiz,
        config: battleConfig,
        chatMessages: [],
        participants: [
          {
            clientId,
            name: hostName,
            role: 'host',
            joinedAt: createdAtIso,
            connected: true,
            answers: {},
            finished: false,
            finishedAtMs: null,
            elapsedSeconds: null,
            score: null,
            correctCount: null,
            incorrectCount: null,
            unansweredCount: null,
            screenExitCount: 0,
            copyAttemptCount: 0,
            violations: [],
          },
        ],
        winnerClientId: null,
        winReason: null,
      };

      battleStore.set(code, room);
      persistBattleRoomsSync();
      res.status(201).json({
        code: room.code,
        room: buildBattleClientView(room, clientId),
        restored: true,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal memulihkan room tanding 1 vs 1.',
      });
    }
  });

  app.get('/api/battle/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!BATTLE_CODE_REGEX.test(code)) {
      res.status(400).json({
        error: 'Format kode room tidak valid. Gunakan format seperti TND-XXXXXX.',
      });
      return;
    }

    const pruned = pruneExpiredBattleRooms();
    const room = battleStore.get(code);
    if (!room) {
      if (pruned) schedulePersistBattleRooms();
      res.status(404).json({
        error: 'Room tanding tidak ditemukan atau sudah kedaluwarsa.',
      });
      return;
    }

    if (room.status === 'active' && room.endsAtMs && Date.now() >= room.endsAtMs) {
      finalizeBattleRoom(room);
    }

    const clientId = resolveBattleClientIdFromHeader(req);
    res.json({ room: buildBattleClientView(room, clientId) });
  });

  app.post('/api/battle/:code/join', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!BATTLE_CODE_REGEX.test(code)) {
      res.status(400).json({ error: 'Format kode room tidak valid.' });
      return;
    }

    const clientId = resolveBattleClientIdFromHeader(req);
    if (!clientId) {
      res.status(400).json({ error: 'Identitas klien tidak valid.' });
      return;
    }

    pruneExpiredBattleRooms();
    const room = battleStore.get(code);
    if (!room) {
      res.status(404).json({ error: 'Room tanding tidak ditemukan atau sudah kedaluwarsa.' });
      return;
    }

    const guestName = sanitizeBattlePlayerName(req.body?.guestName, 'Penantang');
    const existing = room.participants.find((p) => p.clientId === clientId);
    if (existing) {
      if (room.status === 'waiting') {
        existing.name = guestName;
        existing.connected = true;
        schedulePersistBattleRooms();
        broadcastBattleState(room);
      }
      res.json({ room: buildBattleClientView(room, clientId) });
      return;
    }

    if (room.status !== 'waiting') {
      res.status(400).json({ error: 'Pertandingan sudah dimulai atau sudah selesai.' });
      return;
    }

    if (room.participants.length >= 2) {
      res.status(409).json({
        error: 'Room tanding 1 vs 1 sudah penuh (2 dari 2 peserta telah bergabung).',
      });
      return;
    }

    room.participants.push({
      clientId,
      name: guestName,
      role: 'guest',
      joinedAt: new Date().toISOString(),
      connected: true,
      answers: {},
      finished: false,
      finishedAtMs: null,
      elapsedSeconds: null,
      score: null,
      correctCount: null,
      incorrectCount: null,
      unansweredCount: null,
      screenExitCount: 0,
      copyAttemptCount: 0,
      violations: [],
    });

    persistBattleRoomsSync();
    broadcastBattleState(room);
    res.json({ room: buildBattleClientView(room, clientId) });
  });

  app.post('/api/battle/:code/start', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!BATTLE_CODE_REGEX.test(code)) {
      res.status(400).json({ error: 'Format kode room tidak valid.' });
      return;
    }

    const clientId = resolveBattleClientIdFromHeader(req);
    const room = battleStore.get(code);
    if (!room) {
      res.status(404).json({ error: 'Room tanding tidak ditemukan.' });
      return;
    }

    const caller = clientId
      ? room.participants.find((p) => p.clientId === clientId)
      : undefined;
    if (!caller || caller.role !== 'host') {
      res.status(403).json({ error: 'Hanya pembuat room yang dapat memulai pertandingan.' });
      return;
    }

    if (room.status !== 'waiting') {
      res.json({ room: buildBattleClientView(room, clientId) });
      return;
    }

    if (room.participants.length < 2) {
      res.status(400).json({
        error: 'Tunggu lawan bergabung terlebih dahulu sebelum memulai tanding 1 vs 1.',
      });
      return;
    }

    const nowMs = Date.now();
    room.status = 'active';
    room.startedAtMs = nowMs + BATTLE_COUNTDOWN_MS;
    room.endsAtMs = room.startedAtMs + room.durationMinutes * 60_000;
    scheduleBattleExpiryTimer(room);
    persistBattleRoomsSync();
    broadcastBattleState(room);
    res.json({ room: buildBattleClientView(room, clientId) });
  });

  app.post('/api/battle/:code/answers', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const clientId = resolveBattleClientIdFromHeader(req);
    const room = battleStore.get(code);
    if (!room || !clientId) {
      res.status(404).json({ error: 'Room tanding tidak ditemukan.' });
      return;
    }
    if (room.status === 'active' && room.startedAtMs && Date.now() < room.startedAtMs) {
      res.json({ ok: false, countdown: true });
      return;
    }
    if (room.status === 'active' && room.endsAtMs && Date.now() >= room.endsAtMs) {
      finalizeBattleRoom(room);
      res.json({ room: buildBattleClientView(room, clientId) });
      return;
    }
    const p = room.participants.find((item) => item.clientId === clientId);
    if (p && room.status === 'active' && !p.finished) {
      p.answers = sanitizeBattleAnswers(req.body?.answers, room.quiz.questions);
      schedulePersistBattleRooms();
    }
    res.json({ ok: true });
  });

  app.post('/api/battle/:code/violation', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const clientId = resolveBattleClientIdFromHeader(req);
    const room = battleStore.get(code);
    if (!room || !clientId) {
      res.status(404).json({ error: 'Room tanding tidak ditemukan.' });
      return;
    }
    if (room.status === 'active' && room.endsAtMs && Date.now() >= room.endsAtMs) {
      finalizeBattleRoom(room);
      res.json({ room: buildBattleClientView(room, clientId) });
      return;
    }
    recordParticipantViolation(room, clientId, req.body?.violationType, req.body?.detail);
    res.json({ room: buildBattleClientView(room, clientId) });
  });

  app.post('/api/battle/:code/chat', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const clientId = resolveBattleClientIdFromHeader(req);
    const room = battleStore.get(code);
    if (!room || !clientId) {
      res.status(404).json({ error: 'Room tanding tidak ditemukan.' });
      return;
    }
    const result = appendBattleChatMessage(room, clientId, req.body?.text, req.body?.clientMsgId);
    if (!result.ok) {
      res.status(result.rateLimited ? 429 : 400).json({ error: result.error });
      return;
    }
    res.json({ message: result.message });
  });

  app.post('/api/battle/:code/submit', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const clientId = resolveBattleClientIdFromHeader(req);
    const room = battleStore.get(code);
    if (!room || !clientId) {
      res.status(404).json({ error: 'Room tanding tidak ditemukan.' });
      return;
    }
    if (room.status === 'active' && room.startedAtMs && Date.now() < room.startedAtMs) {
      res.status(409).json({ error: 'Hitung mundur pertandingan masih berlangsung.' });
      return;
    }
    if (room.status === 'active' && room.endsAtMs && Date.now() >= room.endsAtMs) {
      finalizeBattleRoom(room);
      res.json({ room: buildBattleClientView(room, clientId) });
      return;
    }
    submitParticipantBattleAnswers(room, clientId, req.body?.answers);
    res.json({ room: buildBattleClientView(room, clientId) });
  });

  // =========================================================
  // USER AI ACCESS REQUESTS & ADMIN APPROVAL ENDPOINTS
  // =========================================================
  app.get('/api/access/status', (req, res) => {
    const sessionId = ensureAccessSessionId(req, res);
    res.json(buildUserAccessStatus(sessionId));
  });

  app.post('/api/access/request', (req, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Permintaan tidak diizinkan.' });
      return;
    }
    const sessionId = ensureAccessSessionId(req, res);
    const currentStatus = buildUserAccessStatus(sessionId);

    if (currentStatus.status === 'active') {
      res.status(409).json({
        error: 'Akses AI Anda saat ini sudah aktif.',
        accessStatus: currentStatus,
      });
      return;
    }
    if (currentStatus.status === 'pending') {
      res.status(409).json({
        error: 'Permintaan akses Anda masih menunggu persetujuan admin.',
        accessStatus: currentStatus,
      });
      return;
    }

    const rawAlias = String(req.body?.alias ?? '').replace(/\s+/g, ' ').trim();
    if (rawAlias.length < 3 || rawAlias.length > 30) {
      res.status(400).json({
        error: 'Nama alias wajib diisi antara 3 hingga 30 karakter.',
      });
      return;
    }

    const rawReason = String(req.body?.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const newRequest: StoredAccessRequest = {
      id: generateRequestId(),
      sessionId,
      alias: rawAlias,
      ...(rawReason ? { reason: rawReason } : {}),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    accessState.requests.unshift(newRequest);
    appendAuditLog(
      'request_created',
      `${rawAlias} mengajukan permintaan akses AI.${rawReason ? ` Alasan: ${rawReason}` : ''}`,
      { alias: rawAlias, requestId: newRequest.id }
    );
    schedulePersistAccessControl();

    res.status(201).json({
      request: toRequestView(newRequest),
      accessStatus: buildUserAccessStatus(sessionId),
    });
  });

  app.get('/api/admin/session', (req, res) => {
    const needsSetup = isAdminSetupNeeded();
    const rec = verifyAdminSessionToken(extractAdminBearerToken(req));
    const authenticated = Boolean(rec);
    let upgradedToken: string | undefined;
    if (rec && rec.version === 1) {
      upgradedToken = createAdminSessionRecord().token;
    }
    res.json({
      authenticated,
      needsSetup,
      persistent: authenticated,
      expiresAt: null,
      ...(upgradedToken ? { upgradedToken } : {}),
    });
  });

  app.post('/api/admin/bootstrap', (req, res) => {
    if (!isAdminSetupNeeded()) {
      res.status(409).json({ error: 'Kode admin sudah dikonfigurasi di server.' });
      return;
    }
    const newCode = String(req.body?.code ?? '').trim();
    if (newCode.length < 6 || newCode.length > 100) {
      res.status(400).json({ error: 'Kode admin minimal 6 karakter.' });
      return;
    }

    accessState.adminPasswordHash = hashAdminSecretScrypt(newCode);
    accessState.overriddenEnvDigest = null;
    appendAuditLog('admin_code_changed', 'Kode admin awal dikonfigurasi.');

    const { token, persistent, expiresAt } = createAdminSessionRecord();
    res.status(201).json({ token, persistent, expiresAt });
  });

  app.post('/api/admin/login', (req, res) => {
    const ipKey = req.ip || 'unknown';
    const nowMs = Date.now();
    const record = adminLoginAttempts.get(ipKey);

    if (record && record.lockedUntilMs > nowMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((record.lockedUntilMs - nowMs) / 1000));
      res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${retryAfterSeconds} detik.`,
        retryAfterSeconds,
      });
      return;
    }

    if (isAdminSetupNeeded()) {
      res.status(409).json({ error: 'Kode admin awal belum diatur.' });
      return;
    }

    const code = String(req.body?.code ?? '');
    if (!verifyAdminPasscode(code)) {
      const withinWindow = record && nowMs - record.firstFailureMs <= ADMIN_LOGIN_WINDOW_MS;
      const failures = withinWindow ? record.failures + 1 : 1;
      const firstFailureMs = withinWindow ? record.firstFailureMs : nowMs;
      const lockedUntilMs =
        failures >= ADMIN_LOGIN_MAX_ATTEMPTS ? nowMs + ADMIN_LOGIN_WINDOW_MS : 0;

      adminLoginAttempts.set(ipKey, { failures, firstFailureMs, lockedUntilMs });

      if (lockedUntilMs > nowMs) {
        const retryAfterSeconds = Math.ceil(ADMIN_LOGIN_WINDOW_MS / 1000);
        res.status(429).json({
          error: `Terlalu banyak percobaan gagal. Akun dikunci sementara selama ${Math.ceil(retryAfterSeconds / 60)} menit.`,
          retryAfterSeconds,
        });
        return;
      }

      const remainingAttempts = Math.max(0, ADMIN_LOGIN_MAX_ATTEMPTS - failures);
      res.status(401).json({
        error: `Kode admin tidak sesuai. Sisa percobaan: ${remainingAttempts}.`,
      });
      return;
    }

    adminLoginAttempts.delete(ipKey);
    const { token, persistent, expiresAt } = createAdminSessionRecord();
    res.json({
      token,
      persistent,
      expiresAt,
    });
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractAdminBearerToken(req);
    if (token) {
      const tokenHash = sha256Hex(token);
      if (accessState.adminSessions[tokenHash]) {
        delete accessState.adminSessions[tokenHash];
      }
      if (!accessState.revokedAdminTokens.includes(tokenHash)) {
        accessState.revokedAdminTokens = [
          ...accessState.revokedAdminTokens.slice(-(MAX_REVOKED_ADMIN_TOKENS - 1)),
          tokenHash,
        ];
      }
      persistAccessControlSync();
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/change-code', requireAdminAuth, (req, res) => {
    const currentCode = String(req.body?.currentCode ?? '');
    const newCode = String(req.body?.newCode ?? '').trim();

    if (!verifyAdminPasscode(currentCode)) {
      res.status(401).json({ error: 'Kode admin saat ini tidak sesuai.' });
      return;
    }
    if (newCode.length < 6 || newCode.length > 100) {
      res.status(400).json({ error: 'Kode admin baru minimal 6 karakter.' });
      return;
    }

    const envCode = getConfiguredEnvAdminCode();
    accessState.adminPasswordHash = hashAdminSecretScrypt(newCode);
    accessState.overriddenEnvDigest = envCode ? sha256Hex(envCode) : null;
    accessState.adminSessions = {};

    appendAuditLog('admin_code_changed', 'Kode rahasia admin berhasil diperbarui.');
    const refreshed = createAdminSessionRecord();

    res.json({
      ok: true,
      token: refreshed.token,
      persistent: true,
      expiresAt: null,
    });
  });

  app.get('/api/admin/dashboard', requireAdminAuth, (_req, res) => {
    res.json({ dashboard: buildAdminDashboardData() });
  });

  app.post('/api/admin/requests/:id/approve', requireAdminAuth, (req, res) => {
    const reqId = String(req.params.id || '').trim().toUpperCase();
    const targetReq = accessState.requests.find((r) => r.id === reqId);
    if (!targetReq) {
      res.status(404).json({ error: 'Permintaan akses tidak ditemukan.' });
      return;
    }
    if (targetReq.status !== 'pending') {
      res.status(400).json({ error: 'Permintaan ini sudah diproses sebelumnya.' });
      return;
    }

    const rawQuota = Number(req.body?.quota);
    const rawValidDays = Number(req.body?.validDays);
    const quota = Number.isFinite(rawQuota) ? Math.max(1, Math.min(500, Math.round(rawQuota))) : 10;
    const validDays = Number.isFinite(rawValidDays)
      ? Math.max(1, Math.min(365, Math.round(rawValidDays)))
      : 7;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + validDays * 24 * 60 * 60 * 1000).toISOString();

    targetReq.status = 'approved';
    targetReq.reviewedAt = nowIso;

    accessState.grants[targetReq.sessionId] = {
      sessionId: targetReq.sessionId,
      requestId: targetReq.id,
      alias: targetReq.alias,
      initialQuota: quota,
      remainingQuota: quota,
      generatedCount: 0,
      approvedAt: nowIso,
      expiresAt,
    };

    appendAuditLog(
      'request_approved',
      `Admin menyetujui akses AI untuk ${targetReq.alias} (${quota} paket · berlaku ${validDays} hari).`,
      {
        alias: targetReq.alias,
        requestId: targetReq.id,
        meta: { quota, validDays },
      }
    );
    schedulePersistAccessControl();

    res.json({ dashboard: buildAdminDashboardData() });
  });

  app.post('/api/admin/requests/:id/reject', requireAdminAuth, (req, res) => {
    const reqId = String(req.params.id || '').trim().toUpperCase();
    const targetReq = accessState.requests.find((r) => r.id === reqId);
    if (!targetReq) {
      res.status(404).json({ error: 'Permintaan akses tidak ditemukan.' });
      return;
    }
    if (targetReq.status !== 'pending') {
      res.status(400).json({ error: 'Permintaan ini sudah diproses sebelumnya.' });
      return;
    }

    const reason = String(req.body?.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
    targetReq.status = 'rejected';
    targetReq.reviewedAt = new Date().toISOString();
    if (reason) {
      targetReq.rejectionReason = reason;
    }

    appendAuditLog(
      'request_rejected',
      `Admin menolak permintaan akses AI dari ${targetReq.alias}.${reason ? ` Catatan: ${reason}` : ''}`,
      { alias: targetReq.alias, requestId: targetReq.id }
    );
    schedulePersistAccessControl();

    res.json({ dashboard: buildAdminDashboardData() });
  });

  app.post('/api/admin/grants/:sessionId/revoke', requireAdminAuth, (req, res) => {
    const targetSessionId = String(req.params.sessionId || '').trim();
    const grant = accessState.grants[targetSessionId];
    if (!grant) {
      res.status(404).json({ error: 'Data akses pengguna tidak ditemukan.' });
      return;
    }
    if (!grant.revokedAt) {
      grant.revokedAt = new Date().toISOString();
      appendAuditLog(
        'access_revoked',
        `Admin mencabut akses AI milik ${grant.alias}.`,
        { alias: grant.alias, requestId: grant.requestId }
      );
      schedulePersistAccessControl();
    }
    res.json({ dashboard: buildAdminDashboardData() });
  });

  app.get('/api/quiz/usage', (req, res) => {
    const clientKey = resolveClientKey(req);
    const dateKey = resolveClientDateKey(req);
    const minKnownUsed = resolveClientMinUsed(req);
    const tzOffsetMinutes = resolveClientTzOffset(req);
    if (isAdminRequestAuthenticated(req)) {
      res.json(getAdminUnlimitedUsageStatus(dateKey, tzOffsetMinutes));
      return;
    }
    res.json(getUsageStatus(clientKey, dateKey, minKnownUsed, tzOffsetMinutes));
  });

  // Publish a shared quiz package and receive a short code (AKS-XXXXXX)
  app.post('/api/share', (req, res) => {
    try {
      const sanitized = sanitizeSharedPayloadForStorage(req.body?.payload);
      const byteLength = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
      if (byteLength > MAX_SHARE_PAYLOAD_BYTES) {
        res.status(413).json({
          error: 'Ukuran paket soal melebihi batas maksimal (1,5 MB).',
        });
        return;
      }

      pruneExpiredShareRecords();

      const rawPreferredCode = String(req.body?.preferredCode || '').trim().toUpperCase();
      const validPreferredCode = SHORT_CODE_REGEX.test(rawPreferredCode) ? rawPreferredCode : null;

      const nowMs = Date.now();
      const rawRequestedExpiresMs = Date.parse(String(req.body?.expiresAt || ''));
      const clampedExpiresMs =
        Number.isFinite(rawRequestedExpiresMs) &&
        rawRequestedExpiresMs > nowMs &&
        rawRequestedExpiresMs <= nowMs + SHARE_TTL_MS
          ? rawRequestedExpiresMs
          : nowMs + SHARE_TTL_MS;

      // Compute deterministic content digest ignoring exportedAt so repeated shares reuse the same short code
      const digestInput = JSON.stringify({
        config: sanitized.config,
        quiz: sanitized.quiz,
        sender: sanitized.sender || null,
      });
      const digest = crypto.createHash('sha256').update(digestInput).digest('hex');

      const existingCode = shareDigestIndex.get(digest);
      if (existingCode && shareStore.has(existingCode)) {
        const existingRecord = shareStore.get(existingCode)!;
        const nowIso = new Date(nowMs).toISOString();
        const refreshedExpiry = new Date(nowMs + SHARE_TTL_MS).toISOString();
        existingRecord.expiresAt = refreshedExpiry;
        existingRecord.lastAccessedAt = nowIso;
        persistShareStoreSync();
        res.status(200).json({
          code: existingRecord.code,
          expiresAt: existingRecord.expiresAt,
          alreadyExisted: true,
        });
        return;
      }

      // Evict oldest record if capacity reached
      while (shareStore.size >= MAX_STORED_SHARED_PACKAGES) {
        const oldestKey = shareStore.keys().next().value;
        if (!oldestKey) break;
        const oldestRec = shareStore.get(oldestKey);
        shareStore.delete(oldestKey);
        if (oldestRec && shareDigestIndex.get(oldestRec.digest) === oldestKey) {
          shareDigestIndex.delete(oldestRec.digest);
        }
      }

      const preferredExisting = validPreferredCode ? shareStore.get(validPreferredCode) : undefined;
      const code =
        validPreferredCode && (!preferredExisting || preferredExisting.digest === digest)
          ? validPreferredCode
          : generateRandomShortCode();

      const nowIso = new Date(nowMs).toISOString();
      const expiresAt = new Date(
        validPreferredCode && code === validPreferredCode ? clampedExpiresMs : nowMs + SHARE_TTL_MS
      ).toISOString();

      const record: StoredShareRecord = {
        code,
        digest,
        payload: sanitized,
        createdAt: nowIso,
        expiresAt,
        lastAccessedAt: nowIso,
      };
      shareStore.set(code, record);
      shareDigestIndex.set(digest, code);
      persistShareStoreSync();

      res.status(201).json({
        code,
        expiresAt,
        alreadyExisted: false,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal membuat kode berbagi singkat.',
      });
    }
  });

  // Resolve a short share code (AKS-XXXXXX) back to its quiz payload
  app.get('/api/share/:code', (req, res) => {
    const normalizedCode = String(req.params.code || '').trim().toUpperCase();
    if (!SHORT_CODE_REGEX.test(normalizedCode)) {
      res.status(400).json({
        error: 'Format kode paket tidak valid. Gunakan format seperti AKS-XXXXXX.',
      });
      return;
    }

    const pruned = pruneExpiredShareRecords();
    const record = shareStore.get(normalizedCode);
    if (!record) {
      if (pruned) schedulePersistShareStore();
      res.status(404).json({
        error:
          'Kode paket tidak ditemukan atau sudah kedaluwarsa (berlaku 1 hari). Minta pengirim membagikan ulang atau kirim file .aksara.json.',
      });
      return;
    }

    record.lastAccessedAt = new Date().toISOString();
    schedulePersistShareStore();
    res.json({
      code: record.code,
      expiresAt: record.expiresAt,
      payload: record.payload,
    });
  });

  const JOB_ID_REGEX = /^[a-zA-Z0-9_-]{8,80}$/;
  const PROGRESS_TTL_MS = 20 * 60 * 1000;
  interface StoredProgressErrorPayload {
    status: number;
    body: Record<string, unknown>;
  }
  interface StoredProgressEntry {
    ownerKey: string;
    state: GenerationProgressState;
    resultPayload?: Record<string, unknown>;
    errorPayload?: StoredProgressErrorPayload;
  }
  const generationProgressStore = new Map<string, StoredProgressEntry>();
  const generationProgressListeners = new Map<
    string,
    Set<(state: GenerationProgressState) => void>
  >();

  function resolveProgressOwnerKey(req: express.Request): string {
    const headerId = String(req.header('x-aksara-client-id') || '').trim();
    const queryId = String(req.query.clientId || '').trim();
    const candidate = headerId || queryId;
    if (candidate && /^[a-zA-Z0-9_-]{8,80}$/.test(candidate)) {
      return `cid:${candidate}`;
    }
    return `ip:${req.ip || 'unknown'}`;
  }

  function pruneOldGenerationProgress(): void {
    const now = Date.now();
    for (const [key, entry] of generationProgressStore.entries()) {
      if (now - entry.state.updatedAt > PROGRESS_TTL_MS) {
        generationProgressStore.delete(key);
        generationProgressListeners.delete(key);
      }
    }
  }

  function emitGenerationProgress(
    jobId: string,
    ownerKey: string,
    patch: {
      step: GenerationProgressStep;
      percent: number;
      label: string;
      detail?: string;
      completedBatches?: number;
      totalBatches?: number;
    }
  ): void {
    if (!JOB_ID_REGEX.test(jobId)) return;
    if (generationProgressStore.size > 400) {
      pruneOldGenerationProgress();
    }
    const storeKey = `${ownerKey}:${jobId}`;
    const existingEntry = generationProgressStore.get(storeKey);
    const state: GenerationProgressState = {
      jobId,
      step: patch.step,
      percent: Math.max(0, Math.min(100, Math.round(patch.percent))),
      label: patch.label,
      ...(patch.detail ? { detail: patch.detail } : {}),
      ...(typeof patch.completedBatches === 'number'
        ? { completedBatches: patch.completedBatches }
        : {}),
      ...(typeof patch.totalBatches === 'number'
        ? { totalBatches: patch.totalBatches }
        : {}),
      updatedAt: Date.now(),
    };
    generationProgressStore.set(storeKey, {
      ownerKey,
      state,
      ...(existingEntry?.resultPayload ? { resultPayload: existingEntry.resultPayload } : {}),
      ...(existingEntry?.errorPayload ? { errorPayload: existingEntry.errorPayload } : {}),
    });

    const listeners = generationProgressListeners.get(storeKey);
    if (listeners) {
      for (const listener of listeners) {
        try {
          listener(state);
        } catch {
          // Ignore broken stream listeners
        }
      }
    }
  }

  function setGenerationJobResult(
    jobId: string,
    ownerKey: string,
    resultPayload: Record<string, unknown>
  ): void {
    if (!JOB_ID_REGEX.test(jobId)) return;
    const storeKey = `${ownerKey}:${jobId}`;
    const existingEntry = generationProgressStore.get(storeKey);
    const fallbackState: GenerationProgressState = existingEntry?.state || {
      jobId,
      step: 'completed',
      percent: 100,
      label: 'Paket soal selesai dibuat!',
      updatedAt: Date.now(),
    };
    generationProgressStore.set(storeKey, {
      ownerKey,
      state: { ...fallbackState, updatedAt: Date.now() },
      resultPayload,
    });
  }

  function setGenerationJobError(
    jobId: string,
    ownerKey: string,
    status: number,
    body: Record<string, unknown>
  ): void {
    if (!JOB_ID_REGEX.test(jobId)) return;
    const storeKey = `${ownerKey}:${jobId}`;
    const existingEntry = generationProgressStore.get(storeKey);
    const fallbackState: GenerationProgressState = existingEntry?.state || {
      jobId,
      step: 'error',
      percent: 100,
      label: 'Pembuatan soal terhenti.',
      updatedAt: Date.now(),
    };
    generationProgressStore.set(storeKey, {
      ownerKey,
      state: { ...fallbackState, updatedAt: Date.now() },
      errorPayload: { status, body },
    });
  }

  app.get('/api/quiz/generate/progress/:jobId', (req, res) => {
    const jobId = String(req.params.jobId || '').trim();
    if (!JOB_ID_REGEX.test(jobId)) {
      res.status(400).json({ error: 'ID progres tidak valid.' });
      return;
    }

    const ownerKey = resolveProgressOwnerKey(req);
    const storeKey = `${ownerKey}:${jobId}`;
    const existing = generationProgressStore.get(storeKey);

    if (String(req.query.mode || '').toLowerCase() === 'poll') {
      if (!existing) {
        if (String(req.query.afterAccept || '') === '1') {
          res.status(404).json({
            missing: true,
            error: 'Sesi proses pembuatan soal di server tidak ditemukan atau terputus. Silakan coba buat ulang.',
          });
          return;
        }
        res.json({
          jobId,
          step: 'queued',
          percent: 6,
          label: 'Menyiapkan permintaan paket soal...',
          updatedAt: Date.now(),
        } satisfies GenerationProgressState);
        return;
      }
      res.json(existing.state);
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    const writeEvent = (state: GenerationProgressState) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(state)}\n\n`);
      if (state.step === 'completed' || state.step === 'error') {
        cleanup();
        res.end();
      }
    };

    const keepAliveTimer = setInterval(() => {
      if (!closed && !res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 15000);

    const listener = (nextState: GenerationProgressState) => {
      writeEvent(nextState);
    };

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(keepAliveTimer);
      const set = generationProgressListeners.get(storeKey);
      if (set) {
        set.delete(listener);
        if (set.size === 0) {
          generationProgressListeners.delete(storeKey);
        }
      }
    };

    let set = generationProgressListeners.get(storeKey);
    if (!set) {
      set = new Set();
      generationProgressListeners.set(storeKey, set);
    }
    set.add(listener);

    req.on('close', cleanup);

    if (existing) {
      writeEvent(existing.state);
    } else {
      writeEvent({
        jobId,
        step: 'queued',
        percent: 6,
        label: 'Menyiapkan permintaan paket soal...',
        updatedAt: Date.now(),
      });
    }
  });

  app.get('/api/quiz/generate/result/:jobId', (req, res) => {
    const jobId = String(req.params.jobId || '').trim();
    if (!JOB_ID_REGEX.test(jobId)) {
      res.status(400).json({ error: 'ID hasil paket soal tidak valid.' });
      return;
    }

    const ownerKey = resolveProgressOwnerKey(req);
    const storeKey = `${ownerKey}:${jobId}`;
    const entry = generationProgressStore.get(storeKey);

    if (!entry || entry.ownerKey !== ownerKey) {
      res.status(404).json({
        error: 'Hasil pembuatan paket soal tidak ditemukan atau sesi sudah kedaluwarsa. Silakan buat ulang paket soal.',
      });
      return;
    }

    if (entry.errorPayload) {
      res.status(entry.errorPayload.status).json(entry.errorPayload.body);
      return;
    }

    if (entry.resultPayload) {
      res.json(entry.resultPayload);
      return;
    }

    res.status(202).json({
      pending: true,
      jobId,
      step: entry.state.step,
    });
  });

  app.post(
    '/api/quiz/generate',
    (req, res, next) => {
      if (req.is('multipart/form-data')) {
        upload.array('files', MAX_FILES)(req, res, (err) => {
          if (err) {
            if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
              res.status(400).json({
                error: 'Ukuran satu file kisi-kisi maksimal 15 MB.',
              });
              return;
            }
            if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_COUNT') {
              res.status(400).json({
                error: `Maksimal ${MAX_FILES} file kisi-kisi yang dapat dilampirkan sekaligus.`,
              });
              return;
            }
            res.status(400).json({
              error: `Gagal memproses file unggahan: ${err.message}`,
            });
            return;
          }
          next();
        });
      } else {
        next();
      }
    },
    async (req, res) => {
      if (!verifyMutationCsrf(req)) {
        res.status(403).json({ error: 'Permintaan tidak diizinkan.' });
        return;
      }
      const clientKey = resolveClientKey(req);
      const dateKey = resolveClientDateKey(req);
      const minKnownUsed = resolveClientMinUsed(req);
      const tzOffsetMinutes = resolveClientTzOffset(req);
      const accessSessionId = resolveValidAccessSessionId(req);
      const isAdminBypass = isAdminRequestAuthenticated(req);
      const genNonce = String(req.header('x-aksara-gen-nonce') || '').trim().slice(0, 80);

      try {
        const currentAccess = buildUserAccessStatus(accessSessionId);
        if (!isAdminBypass && (!accessSessionId || currentAccess.status !== 'active' || !currentAccess.activeGrant)) {
          const reasonMsg =
            currentAccess.status === 'pending'
              ? 'Permintaan akses AI Anda masih menunggu persetujuan admin.'
              : currentAccess.status === 'revoked'
                ? 'Akses AI Anda telah dicabut oleh admin.'
                : currentAccess.status === 'expired'
                  ? 'Masa berlaku akses AI Anda telah habis. Ajukan permintaan baru.'
                  : currentAccess.status === 'exhausted'
                    ? 'Kuota paket akses AI Anda telah habis. Ajukan permintaan baru.'
                    : currentAccess.status === 'rejected'
                      ? 'Permintaan akses AI sebelumnya ditolak admin. Anda dapat mengajukan ulang.'
                      : 'Anda belum memiliki akses generate AI. Ajukan permintaan akses terlebih dahulu.';
          res.status(403).json({
            error: reasonMsg,
            code: `AI_ACCESS_${currentAccess.status.toUpperCase()}`,
            accessStatus: currentAccess,
          });
          return;
        }

        const nonceScope = isAdminBypass ? 'admin' : accessSessionId || 'anon';
        if (genNonce) {
          const nonceKey = `${nonceScope}:${genNonce}`;
          const prevTs = processedGenNonces.get(nonceKey);
          if (prevTs && Date.now() - prevTs < 15 * 60 * 1000) {
            res.status(409).json({
              error: 'Permintaan pembuatan paket ini sudah diproses.',
              accessStatus: currentAccess,
            });
            return;
          }
        }

        if (!isAdminBypass) {
          const currentUsage = getUsageStatus(clientKey, dateKey, minKnownUsed, tzOffsetMinutes);
          if (currentUsage.remaining <= 0) {
            res.status(429).json({
              error: `Batas harian pembuatan soal AI (${currentUsage.limit} kali/hari) telah tercapai. Anda tetap dapat mengulang sesi latihan di tab Riwayat tanpa memakai kuota AI.`,
              code: 'APP_DAILY_LIMIT',
              usage: currentUsage,
              accessStatus: currentAccess,
            });
            return;
          }
        }

        const body = (req.body || {}) as GenerateRequestBody;
        const files = (req.files as Express.Multer.File[] | undefined) || [];
        const rawJobId = String(body.jobId || req.header('x-aksara-job-id') || genNonce || '').trim();
        const jobId = JOB_ID_REGEX.test(rawJobId) ? rawJobId : '';

        const reportProgress = (patch: {
          step: GenerationProgressStep;
          percent: number;
          label: string;
          detail?: string;
          completedBatches?: number;
          totalBatches?: number;
        }) => {
          if (jobId) {
            emitGenerationProgress(jobId, clientKey, patch);
          }
        };

        const rawKeyword = String(body.keyword ?? '').trim().slice(0, 200);
        const blueprintText = String(body.blueprintText ?? '').trim();
        const variationSeed = String(body.variationSeed || genNonce || crypto.randomUUID())
          .trim()
          .slice(0, 80);
        const clientAvoidList = parseAvoidQuestionsPayload(body.avoidQuestions);
        const questionCount = Math.max(
          3,
          Math.min(MAX_QUESTIONS, Number(body.questionCount) || 5)
        );
        const difficulty: DifficultyLevel = [
          'dasar',
          'menengah',
          'sulit',
          'campuran',
        ].includes(String(body.difficulty))
          ? (body.difficulty as DifficultyLevel)
          : 'menengah';
        const languageMode: LanguageMode = body.languageMode
          ? normalizeLanguageMode(body.languageMode)
          : 'id';

        const isExtendedRange = questionCount >= 40 && questionCount <= 50;
        const allowComplexMcq =
          isExtendedRange &&
          (body.allowComplexMcq === true ||
            String(body.allowComplexMcq).toLowerCase() === 'true');
        const allowTrueFalse =
          isExtendedRange &&
          (body.allowTrueFalse === true ||
            String(body.allowTrueFalse).toLowerCase() === 'true');
        const includeDiagrams =
          String(body.includeDiagrams ?? 'true').toLowerCase() !== 'false';

        const maxComplexTotal = allowComplexMcq ? 5 : 0;
        const maxTrueFalseTotal = allowTrueFalse ? 10 : 0;

        if (!rawKeyword && !blueprintText && files.length === 0) {
          res.status(400).json({
            error:
              'Masukkan kata kunci topik atau lampirkan kisi-kisi guru (teks/file) terlebih dahulu.',
          });
          return;
        }

        if (getConfiguredGeminiApiKeys().length === 0) {
          throw new Error('MISSING_API_KEY');
        }

        const asyncMode =
          Boolean(jobId) &&
          (body.asyncMode === true ||
            String(body.asyncMode || req.header('x-aksara-async') || '').trim() === '1');

        if (asyncMode && jobId) {
          const existingJob = generationProgressStore.get(`${clientKey}:${jobId}`);
          if (existingJob && existingJob.ownerKey === clientKey) {
            res.status(202).json({
              accepted: true,
              jobId,
              resumed: true,
            });
            return;
          }
        }

        const deliverSuccess = (payload: Record<string, unknown>) => {
          if (asyncMode && jobId) {
            setGenerationJobResult(jobId, clientKey, payload);
            return;
          }
          if (!res.headersSent) {
            res.json(payload);
          }
        };

        const deliverError = (status: number, errorBody: Record<string, unknown>) => {
          if (asyncMode && jobId) {
            setGenerationJobError(jobId, clientKey, status, errorBody);
            reportProgress({
              step: 'error',
              percent: 100,
              label: 'Pembuatan soal terhenti.',
            });
            return;
          }
          reportProgress({
            step: 'error',
            percent: 100,
            label: 'Pembuatan soal terhenti.',
          });
          if (!res.headersSent) {
            res.status(status).json(errorBody);
          }
        };

        reportProgress({
          step: 'reading_docs',
          percent: 12,
          label: 'Membaca & mengekstrak dokumen materi...',
          detail:
            files.length > 0
              ? `Memproses ${files.length} file lampiran (termasuk halaman PDF & tabel)`
              : blueprintText
                ? 'Memproses catatan kisi-kisi & kata kunci topik'
                : `Menyiapkan topik "${rawKeyword}"`,
        });

        const executeGenerationJob = async () => {
          try {
        const extracted = await extractBlueprintsFromFiles(files);
        const combinedBlueprintParts: string[] = [];
        const ragSourceDocuments: RagSourceDocument[] = [];
        if (blueprintText) {
          const trimmedBlueprint = blueprintText.slice(0, 120000);
          combinedBlueprintParts.push(
            `=== Catatan / Teks Kisi-kisi Guru ===\n${trimmedBlueprint.slice(0, 65000)}`
          );
          ragSourceDocuments.push({
            sourceName: 'Catatan Teks Kisi-kisi Pengguna',
            text: trimmedBlueprint,
          });
        }
        if (extracted.rawSourceDocuments.length > 0) {
          ragSourceDocuments.push(...extracted.rawSourceDocuments);
        }
        if (extracted.textSections.length > 0) {
          combinedBlueprintParts.push(extracted.textSections.join('\n\n'));
        }
        const blueprintCombinedText = combinedBlueprintParts.join('\n\n');

        const fullProfileText =
          ragSourceDocuments.length > 0
            ? ragSourceDocuments.map((d) => d.text).join('\n\n')
            : blueprintCombinedText;
        const combinedProfile = blueprintText
          ? analyzeMaterialProfile(fullProfileText, extracted.materialProfile.fileSummaries)
          : extracted.materialProfile;

        const effectiveKeyword =
          rawKeyword ||
          (extracted.fileNames.length > 0
            ? `Kisi-kisi: ${extracted.fileNames[0].replace(/\.[^.]+$/, '')}`.slice(0, 180)
            : 'Latihan Berdasarkan Kisi-kisi Guru');

        if (ragSourceDocuments.length > 0) {
          reportProgress({
            step: 'indexing_rag',
            percent: 24,
            label: 'Mengindeks materi dengan Hybrid RAG...',
            detail: `Memecah & menyelaraskan ${ragSourceDocuments.length} sumber materi`,
          });
        }

        // Build Hybrid RAG index (structure-aware chunks + BM25 + Gemini gemini-embedding-2 semantic vectors)
        const ragIndex =
          ragSourceDocuments.length > 0
            ? await buildRagIndex(ragSourceDocuments, (batchTexts) =>
                embedTextsWithGemini(batchTexts, 'RETRIEVAL_DOCUMENT')
              )
            : undefined;

        reportProgress({
          step: 'mapping_indicators',
          percent: 36,
          label: 'Memetakan bab, konsep, & indikator soal...',
          detail:
            ragIndex && ragIndex.chunks.length > 0
              ? `${ragIndex.chunks.length} segmen materi terindeks · Mencari referensi kurikulum`
              : 'Menyusun peta konsep dan distribusi soal',
        });

        const preparedMaterial = await prepareMaterialAndResearchContext({
          keyword: effectiveKeyword,
          blueprintCombinedText,
          ragIndex,
          binaryParts: extracted.binaryParts,
          materialProfile: combinedProfile,
          questionCount,
          languageMode,
        });

        const topicFingerprint = buildTopicFingerprint(
          effectiveKeyword,
          extracted.fileNames,
          blueprintCombinedText
        );
        const topicHistoryKey = `${clientKey}:${topicFingerprint}`;
        const serverRecentList = getRecentGeneratedQuestionsForTopic(topicHistoryKey);
        const mergedAvoidList = mergeAvoidQuestionLists(clientAvoidList, serverRecentList);
        const baseAvoidPromptSummary = formatAvoidQuestionsForPrompt(mergedAvoidList, 32);
        const diversityJitter = mergedAvoidList.length > 0 ? 0.045 : 0.02;

        // For > 20 questions (up to 50), split into two-wave partitioned batches so Wave 2 avoids Wave 1 questions & chunks
        if (questionCount > 20) {
          const batchTotal = questionCount > 34 ? 3 : 2;
          const baseSize = Math.floor(questionCount / batchTotal);
          const remainder = questionCount % batchTotal;
          const batchSizes = Array.from({ length: batchTotal }, (_, i) =>
            baseSize + (i < remainder ? 1 : 0)
          );

          const batchComplexCounts = batchSizes.map((_, i) => {
            if (maxComplexTotal === 0) return 0;
            const base = Math.floor(maxComplexTotal / batchTotal);
            const rem = maxComplexTotal % batchTotal;
            return base + (i < rem ? 1 : 0);
          });
          const batchTrueFalseCounts = batchSizes.map((_, i) => {
            if (maxTrueFalseTotal === 0) return 0;
            const base = Math.floor(maxTrueFalseTotal / batchTotal);
            const rem = maxTrueFalseTotal % batchTotal;
            return base + (i < rem ? 1 : 0);
          });

          const batchDiagramTargets = batchSizes.map((size, i) => {
            if (!includeDiagrams) return 0;
            const totalTarget = Math.min(questionCount, 6);
            const base = Math.floor(totalTarget / batchTotal);
            const rem = totalTarget % batchTotal;
            return Math.min(size, base + (i < rem ? 1 : 0));
          });

          const batchAngleHints = [
            'Fokus pada pemahaman konsep inti, identifikasi prinsip, definisi akurat, dan penerapan langsung.',
            'Fokus pada studi kasus analitis, variasi skenario/data baru yang tetap sesuai materi, dan perbandingan antar-konsep.',
            'Fokus pada evaluasi HOTS, analisis kesalahan/dampak terbalik, dan sintesis kasus kompleks.',
          ];

          const positionBands: Array<[number, number]> =
            batchTotal === 3
              ? [
                  [0, 0.36],
                  [0.34, 0.7],
                  [0.66, 1.01],
                ]
              : [
                  [0, 0.52],
                  [0.48, 1.01],
                ];

          const allSegments = preparedMaterial.coverageSegments;
          const segmentSlices: string[][] = batchSizes.map((_, idx) => {
            if (allSegments.length === 0) return [];
            const start = Math.floor((idx * allSegments.length) / batchTotal);
            const end = Math.floor(((idx + 1) * allSegments.length) / batchTotal);
            return allSegments.slice(start, Math.max(start + 1, end));
          });

          const batchQueries = segmentSlices.map((segs, idx) =>
            [effectiveKeyword, ...segs, batchAngleHints[idx % batchAngleHints.length]]
              .filter(Boolean)
              .join(' | ')
          );
          const batchQueryVectors =
            ragIndex && ragIndex.chunks.length > 0 && ragIndex.usesEmbeddings
              ? await embedTextsWithGemini(batchQueries, 'RETRIEVAL_QUERY')
              : batchQueries.map(() => undefined);

          const batchRagContexts: string[] = batchSizes.map(() => '');
          const allUsedChunkIds = new Set<string>();

          const retrieveBatchRag = (idx: number, penalizedIds?: Set<string>) => {
            if (!ragIndex || ragIndex.chunks.length === 0) return;
            const retrieved = retrieveRagContext(ragIndex, {
              queryText: batchQueries[idx],
              queryEmbedding: batchQueryVectors[idx],
              topK: 16,
              charBudget: 26000,
              ensureBroadCoverage: segmentSlices[idx].length === 0,
              preferredPositionBand: positionBands[idx % positionBands.length],
              penalizedChunkIds: penalizedIds,
              diversityJitter,
            });
            for (const item of retrieved) {
              allUsedChunkIds.add(item.chunk.id);
            }
            batchRagContexts[idx] = formatRagContextForPrompt(retrieved, ragIndex.chunks.length);
          };

          // Wave 1 RAG retrieval for batch 0
          retrieveBatchRag(0);

          reportProgress({
            step: 'generating_batch',
            percent: 46,
            label: `Menyusun ${questionCount} soal & ringkasan materi...`,
            detail: `Gelombang 1/${batchTotal} (${preparedMaterial.coverageSegments.length} indikator materi)`,
            completedBatches: 0,
            totalBatches: batchTotal,
          });

          let completedBatchesCount = 0;
          let generatedQuestionsSoFar = 0;

          const runSinglePartition = async (
            idx: number,
            opts?: {
              skipBinary?: boolean;
              forceNoStudyGuide?: boolean;
              avoidSummaryOverride?: string;
            }
          ): Promise<GeneratedQuiz> => {
            const size = batchSizes[idx];
            const assignedSegments = segmentSlices[idx];
            const segmentDirective =
              assignedSegments.length > 0
                ? `\nWAJIB petakan soal bagian ini secara merata pada indikator berikut:\n${assignedSegments.map((s, sIdx) => `${sIdx + 1}. ${s}`).join('\n')}`
                : '';

            return generateQuizBatch({
              keyword: effectiveKeyword,
              batchCount: size,
              difficulty,
              languageMode,
              complexCount: batchComplexCounts[idx],
              trueFalseCount: batchTrueFalseCounts[idx],
              blueprintCombinedText,
              ragContextText: batchRagContexts[idx],
              binaryParts: opts?.skipBinary ? [] : extracted.binaryParts,
              enrichmentContext: preparedMaterial.mappedBlueprintSummary,
              languageGuidanceNote: preparedMaterial.languageGuidanceNote,
              avoidQuestionsSummary: opts?.avoidSummaryOverride ?? baseAvoidPromptSummary,
              variationLens: selectVariationLens(variationSeed, idx),
              includeStudyGuide: opts?.forceNoStudyGuide ? false : idx === 0,
              includeDiagrams,
              targetDiagramsInBatch: batchDiagramTargets[idx],
              batchDirective: `Ini adalah BAGIAN ${idx + 1} dari ${batchTotal}. ${batchAngleHints[idx % batchAngleHints.length]}${segmentDirective}\nPastikan skenario, tokoh, angka, dan sudut tanya unik agar 100% berbeda dari bagian lain maupun sesi sebelumnya.`,
            });
          };

          const recoveredBatches: Array<GeneratedQuiz | null> = Array.from(
            { length: batchTotal },
            () => null
          );
          const failedIndices: number[] = [];
          let firstBatchError: unknown;

          // Wave 1: Execute Batch 0 first so Batch 1 & 2 know its exact questions and used chunks
          try {
            const wave1Result = await runSinglePartition(0);
            recoveredBatches[0] = wave1Result;
            completedBatchesCount += 1;
            generatedQuestionsSoFar = Math.min(
              questionCount,
              generatedQuestionsSoFar + wave1Result.questions.length
            );
            reportProgress({
              step: 'generating_batch',
              percent: 46 + Math.round((completedBatchesCount / batchTotal) * 40),
              label: `Menyusun soal (${generatedQuestionsSoFar}/${questionCount} soal selesai)...`,
              detail: `Bagian 1 dari ${batchTotal} selesai · Menyiapkan bagian lanjutan yang berbeda`,
              completedBatches: completedBatchesCount,
              totalBatches: batchTotal,
            });
          } catch (wave1Err) {
            firstBatchError = wave1Err;
            failedIndices.push(0);
          }

          // Wave 2 RAG retrieval: penalize chunks already used in Wave 1 and focus on distinct document bands
          const wave1PenalizedSet = new Set(allUsedChunkIds);
          for (let idx = 1; idx < batchTotal; idx++) {
            retrieveBatchRag(idx, wave1PenalizedSet);
          }

          const wave1AvoidSignatures = mergeAvoidQuestionLists(
            (recoveredBatches[0]?.questions || []).map(questionItemToAvoidSignature),
            mergedAvoidList
          );
          const wave2AvoidSummary = formatAvoidQuestionsForPrompt(wave1AvoidSignatures, 40);

          const wave2Indices = Array.from({ length: batchTotal - 1 }, (_, i) => i + 1);
          const wave2Settled = await Promise.allSettled(
            wave2Indices.map(async (idx) => {
              const result = await runSinglePartition(idx, {
                avoidSummaryOverride: wave2AvoidSummary,
                forceNoStudyGuide: Boolean(recoveredBatches[0]?.studyGuide?.overview),
              });
              completedBatchesCount += 1;
              generatedQuestionsSoFar = Math.min(
                questionCount,
                generatedQuestionsSoFar + result.questions.length
              );
              const batchProgressPercent =
                46 + Math.round((completedBatchesCount / batchTotal) * 40);
              reportProgress({
                step: 'generating_batch',
                percent: batchProgressPercent,
                label: `Menyusun soal (${generatedQuestionsSoFar}/${questionCount} soal selesai)...`,
                detail: `Bagian ${completedBatchesCount} dari ${batchTotal} selesai disusun`,
                completedBatches: completedBatchesCount,
                totalBatches: batchTotal,
              });
              return result;
            })
          );

          wave2Settled.forEach((res, offset) => {
            const idx = wave2Indices[offset];
            if (res.status === 'fulfilled') {
              recoveredBatches[idx] = res.value;
            } else {
              failedIndices.push(idx);
              if (!firstBatchError) firstBatchError = res.reason;
            }
          });

          if (failedIndices.length > 0) {
            const hasRichExtractedText =
              blueprintCombinedText.trim().length > 300 ||
              batchRagContexts.some((c) => c.trim().length > 180);
            for (const failedIdx of failedIndices) {
              reportProgress({
                step: 'generating_batch',
                percent: Math.min(86, 48 + Math.round((completedBatchesCount / batchTotal) * 38)),
                label: `Menyempurnakan bagian ${failedIdx + 1} dari ${batchTotal}...`,
                detail: 'Melakukan pemulihan otomatis agar seluruh soal lengkap',
                completedBatches: completedBatchesCount,
                totalBatches: batchTotal,
              });
              await new Promise((resolve) => setTimeout(resolve, 1300));
              try {
                const alreadyQuestions = recoveredBatches
                  .filter((b): b is GeneratedQuiz => b !== null)
                  .flatMap((b) => b.questions);
                const recoveryAvoid = formatAvoidQuestionsForPrompt(
                  mergeAvoidQuestionLists(
                    alreadyQuestions.map(questionItemToAvoidSignature),
                    mergedAvoidList
                  ),
                  40
                );
                const alreadyHasStudyGuide = recoveredBatches.some((b) =>
                  Boolean(b?.studyGuide?.overview)
                );
                const retriedBatch = await runSinglePartition(failedIdx, {
                  skipBinary: hasRichExtractedText,
                  forceNoStudyGuide: alreadyHasStudyGuide,
                  avoidSummaryOverride: recoveryAvoid,
                });
                recoveredBatches[failedIdx] = retriedBatch;
                completedBatchesCount += 1;
                generatedQuestionsSoFar = Math.min(
                  questionCount,
                  generatedQuestionsSoFar + retriedBatch.questions.length
                );
              } catch (retryErr) {
                if (!firstBatchError) firstBatchError = retryErr;
                console.warn(`Pemulihan bagian ${failedIdx + 1} gagal:`, retryErr);
              }
            }
          }

          const batchResults = recoveredBatches.filter((b): b is GeneratedQuiz => b !== null);
          if (batchResults.length === 0) {
            throw firstBatchError || new Error('Gagal menyusun soal pada seluruh bagian.');
          }

          let combinedList = batchResults.flatMap((b) => b.questions).slice(0, questionCount);

          // If partial recovery left fewer questions than requested, run one targeted top-up batch
          const missingCount = questionCount - combinedList.length;
          if (missingCount > 0 && missingCount <= 22) {
            try {
              reportProgress({
                step: 'generating_batch',
                percent: 87,
                label: `Melengkapi ${missingCount} soal tambahan...`,
                detail: `${combinedList.length}/${questionCount} soal terkumpul · Mengisi sisa kuota butir soal`,
                completedBatches: batchResults.length,
                totalBatches: batchTotal,
              });
              const usedComplexSoFar = combinedList.filter((q) => q.questionType === 'pg_kompleks').length;
              const usedTfSoFar = combinedList.filter((q) => q.questionType === 'benar_salah').length;
              const existingAvoidPrompt = formatAvoidQuestionsForPrompt(
                mergeAvoidQuestionLists(
                  combinedList.map(questionItemToAvoidSignature),
                  mergedAvoidList
                ),
                45
              );
              const topUpBatch = await generateQuizBatch({
                keyword: effectiveKeyword,
                batchCount: missingCount,
                difficulty,
                languageMode,
                complexCount: Math.min(missingCount, Math.max(0, maxComplexTotal - usedComplexSoFar)),
                trueFalseCount: Math.min(missingCount, Math.max(0, maxTrueFalseTotal - usedTfSoFar)),
                blueprintCombinedText,
                ragContextText: batchRagContexts[batchTotal - 1] || batchRagContexts[0] || '',
                binaryParts:
                  blueprintCombinedText.trim().length > 300 ? [] : extracted.binaryParts,
                enrichmentContext: preparedMaterial.mappedBlueprintSummary,
                languageGuidanceNote: preparedMaterial.languageGuidanceNote,
                avoidQuestionsSummary: existingAvoidPrompt,
                variationLens: selectVariationLens(variationSeed, batchTotal),
                includeStudyGuide: false,
                includeDiagrams,
                targetDiagramsInBatch: 0,
                batchDirective: `PELENGKAP PAKET: Susun tepat ${missingCount} soal BARU yang unik dan berbeda dari seluruh soal yang sudah ada.`,
              });
              combinedList = [...combinedList, ...topUpBatch.questions].slice(0, questionCount);
            } catch (topUpErr) {
              console.warn('Top-up batch skipped (continuing with collected questions):', topUpErr);
            }
          }

          // Up to 2 strict deduplication & verified replacement passes (intra-package + cross-session history)
          for (let dedupRound = 0; dedupRound < 2; dedupRound++) {
            const dupIndices = findDuplicateQuestionIndices(combinedList, mergedAvoidList);
            if (dupIndices.length === 0) break;

            reportProgress({
              step: 'verifying_dedup',
              percent: 91 + dedupRound * 3,
              label: 'Memeriksa variasi & keunikan soal...',
              detail: `Menyegarkan ${dupIndices.length} soal agar tidak berulang (putaran ${dedupRound + 1})`,
              completedBatches: batchTotal,
              totalBatches: batchTotal,
            });
            try {
              const dupSet = new Set(dupIndices);
              const keptQuestions = combinedList.filter((_, idx) => !dupSet.has(idx));
              const usedComplex = keptQuestions.filter((q) => q.questionType === 'pg_kompleks').length;
              const usedTf = keptQuestions.filter((q) => q.questionType === 'benar_salah').length;
              const remainingComplex = Math.max(0, maxComplexTotal - usedComplex);
              const remainingTf = Math.max(0, maxTrueFalseTotal - usedTf);
              const existingDiagrams = keptQuestions.filter((q) => Boolean(q.diagramSvg)).length;
              const neededDiagrams = includeDiagrams
                ? Math.min(dupIndices.length, Math.max(0, 5 - existingDiagrams))
                : 0;

              const replacementAvoidPrompt = formatAvoidQuestionsForPrompt(
                mergeAvoidQuestionLists(
                  keptQuestions.map(questionItemToAvoidSignature),
                  mergedAvoidList
                ),
                48
              );

              const dedupRagText =
                ragIndex && ragIndex.chunks.length > 0
                  ? (() => {
                      const retrieved = retrieveRagContext(ragIndex, {
                        queryText: `${effectiveKeyword} ${preparedMaterial.coverageSegments.join(' ')}`,
                        topK: 14,
                        charBudget: 20000,
                        ensureBroadCoverage: true,
                        penalizedChunkIds: allUsedChunkIds,
                        diversityJitter: 0.06,
                      });
                      for (const item of retrieved) {
                        allUsedChunkIds.add(item.chunk.id);
                      }
                      return formatRagContextForPrompt(retrieved, ragIndex.chunks.length);
                    })()
                  : '';

              const replacementBatch = await generateQuizBatch({
                keyword: effectiveKeyword,
                batchCount: dupIndices.length,
                difficulty,
                languageMode,
                complexCount: Math.min(dupIndices.length, remainingComplex),
                trueFalseCount: Math.min(Math.max(0, dupIndices.length - remainingComplex), remainingTf),
                blueprintCombinedText,
                ragContextText: dedupRagText,
                binaryParts:
                  dedupRagText.length > 180 || blueprintCombinedText.length > 300
                    ? []
                    : extracted.binaryParts,
                enrichmentContext: preparedMaterial.mappedBlueprintSummary,
                languageGuidanceNote: preparedMaterial.languageGuidanceNote,
                avoidQuestionsSummary: replacementAvoidPrompt,
                variationLens: selectVariationLens(variationSeed, batchTotal + 1 + dedupRound),
                includeStudyGuide: false,
                includeDiagrams,
                targetDiagramsInBatch: neededDiagrams,
                batchDirective: `PENGGANTI SOAL MIRIP/TERULANG: Susun tepat ${dupIndices.length} soal BARU yang 100% berbeda skenario, tokoh, angka, sudut pertanyaan, dan jawabannya dari daftar soal terlarang di atas.`,
              });

              const verifiedCandidates: QuestionItem[] = [];
              const seenSoFar = [...keptQuestions];
              for (const cand of replacementBatch.questions) {
                const hitsSeen = seenSoFar.some((k) => areQuestionsDuplicateOrTooSimilar(k, cand));
                const hitsHistory = mergedAvoidList.some((av) =>
                  doesQuestionMatchAvoidSignature(cand, av)
                );
                if (!hitsSeen && !hitsHistory) {
                  verifiedCandidates.push(cand);
                  seenSoFar.push(cand);
                }
              }

              let poolCursor = 0;
              combinedList = combinedList.map((orig, idx) => {
                if (!dupSet.has(idx)) return orig;
                if (poolCursor < verifiedCandidates.length) {
                  return verifiedCandidates[poolCursor++];
                }
                return orig;
              });

              if (verifiedCandidates.length === 0) break;
            } catch (dedupErr) {
              console.warn('Duplicate replacement pass failed (continuing with combined batch):', dedupErr);
              break;
            }
          }

          let runningComplex = 0;
          let runningTf = 0;
          const cappedCombined = combinedList.map((q) => {
              if (q.questionType === 'pg_kompleks') {
                if (runningComplex < maxComplexTotal) {
                  runningComplex += 1;
                  return q;
                }
                return { ...q, questionType: 'pg_tunggal' as const, correctIndices: undefined };
              }
              if (q.questionType === 'benar_salah') {
                if (runningTf < maxTrueFalseTotal) {
                  runningTf += 1;
                  return q;
                }
                const padded = [...q.options];
                while (padded.length < 5) {
                  padded.push(`Pilihan ${String.fromCharCode(65 + padded.length)}`);
                }
                return {
                  ...q,
                  questionType: 'pg_tunggal' as const,
                  options: padded.slice(0, 5),
                  correctIndex: Math.min(4, Math.max(0, q.correctIndex || 0)),
                  correctIndices: undefined,
                };
              }
              return q;
            });

          const mergedQuestions: QuestionItem[] = balanceAndShuffleOptions(cappedCombined).map(
            (q, idx) => ({
              ...q,
              id: idx + 1,
            })
          );

          recordGeneratedQuestionsToHistory(topicHistoryKey, mergedQuestions);

          const usage = isAdminBypass
            ? getAdminUnlimitedUsageStatus(dateKey, tzOffsetMinutes)
            : recordUsageSuccess(clientKey, dateKey, minKnownUsed, tzOffsetMinutes);
          if (isAdminBypass) {
            appendAuditLog(
              'package_generated',
              `Admin membuat paket "${batchResults[0].title}" (${mergedQuestions.length} soal) langsung dengan sesi admin.`,
              {
                alias: 'Admin (Login)',
                meta: {
                  questionCount: mergedQuestions.length,
                },
              }
            );
            if (genNonce) {
              processedGenNonces.set(`${nonceScope}:${genNonce}`, Date.now());
            }
            schedulePersistAccessControl();
          } else if (accessSessionId) {
            const activeGrant = accessState.grants[accessSessionId];
            if (activeGrant && computeGrantStatus(activeGrant) === 'active') {
              activeGrant.remainingQuota = Math.max(0, activeGrant.remainingQuota - 1);
              activeGrant.generatedCount += 1;
              appendAuditLog(
                'package_generated',
                `${activeGrant.alias} membuat paket "${batchResults[0].title}" (${mergedQuestions.length} soal).`,
                {
                  alias: activeGrant.alias,
                  requestId: activeGrant.requestId,
                  meta: {
                    questionCount: mergedQuestions.length,
                    remainingQuota: activeGrant.remainingQuota,
                  },
                }
              );
              if (activeGrant.remainingQuota <= 0) {
                appendAuditLog(
                  'quota_exhausted',
                  `Kuota paket akses AI milik ${activeGrant.alias} telah habis (${activeGrant.generatedCount}/${activeGrant.initialQuota}).`,
                  { alias: activeGrant.alias, requestId: activeGrant.requestId }
                );
              }
              if (genNonce) {
                processedGenNonces.set(`${nonceScope}:${genNonce}`, Date.now());
              }
              schedulePersistAccessControl();
            }
          }
          const updatedAccess = buildUserAccessStatus(accessSessionId);

          const successPayload: GeneratedQuiz & {
            usage: AiUsageStatus;
            accessStatus: AiAccessStatusResponse;
          } = {
            title: batchResults[0].title,
            topicSummary: batchResults[0].topicSummary,
            ...(batchResults[0].studyGuide ? { studyGuide: batchResults[0].studyGuide } : {}),
            questions: mergedQuestions,
            usage,
            accessStatus: updatedAccess,
          };

          deliverSuccess(successPayload as unknown as Record<string, unknown>);
          reportProgress({
            step: 'completed',
            percent: 100,
            label: 'Paket soal selesai dibuat!',
            detail: `${mergedQuestions.length} soal siap dikerjakan di Ruang Ujian`,
            completedBatches: batchTotal,
            totalBatches: batchTotal,
          });
          return;
        }

        let singleRagText = '';
        const singleUsedChunkIds = new Set<string>();
        if (ragIndex && ragIndex.chunks.length > 0) {
          const singleQuery = [effectiveKeyword, ...preparedMaterial.coverageSegments]
            .filter(Boolean)
            .join(' | ');
          const [singleQueryVec] = ragIndex.usesEmbeddings
            ? await embedTextsWithGemini([singleQuery], 'RETRIEVAL_QUERY')
            : [undefined];
          const retrievedSingle = retrieveRagContext(ragIndex, {
            queryText: singleQuery,
            queryEmbedding: singleQueryVec,
            topK: 18,
            charBudget: 28000,
            ensureBroadCoverage: true,
            diversityJitter,
          });
          for (const item of retrievedSingle) {
            singleUsedChunkIds.add(item.chunk.id);
          }
          singleRagText = formatRagContextForPrompt(retrievedSingle, ragIndex.chunks.length);
        }

        reportProgress({
          step: 'generating_batch',
          percent: 54,
          label: `Menyusun ${questionCount} soal, kunci jawaban, & pembahasan...`,
          detail:
            preparedMaterial.coverageSegments.length > 0
              ? `Menyelaraskan ${preparedMaterial.coverageSegments.length} indikator materi`
              : 'Merancang stimulus soal sesuai tingkat kesulitan',
          completedBatches: 0,
          totalBatches: 1,
        });

        let quiz: GeneratedQuiz;
        try {
          quiz = await generateQuizBatch({
            keyword: effectiveKeyword,
            batchCount: questionCount,
            difficulty,
            languageMode,
            complexCount: maxComplexTotal,
            trueFalseCount: maxTrueFalseTotal,
            blueprintCombinedText,
            ragContextText: singleRagText,
            binaryParts: extracted.binaryParts,
            enrichmentContext: preparedMaterial.mappedBlueprintSummary,
            languageGuidanceNote: preparedMaterial.languageGuidanceNote,
            avoidQuestionsSummary: baseAvoidPromptSummary,
            variationLens: selectVariationLens(variationSeed, 0),
            includeDiagrams,
            targetDiagramsInBatch: includeDiagrams ? Math.min(questionCount, 5) : 0,
            ...(preparedMaterial.coverageSegments.length > 0
              ? {
                  batchDirective: `Pastikan cakupan soal menyebar merata ke indikator materi berikut:\n${preparedMaterial.coverageSegments.map((s, sIdx) => `${sIdx + 1}. ${s}`).join('\n')}`,
                }
              : {}),
          });
        } catch (singleErr) {
          if (isAuthOrInvalidKeyError(singleErr) || questionCount < 8) {
            throw singleErr;
          }
          // Automatic split recovery: divide into two smaller sequential batches so token/timeout pressure drops by half
          const halfA = Math.ceil(questionCount / 2);
          const halfB = questionCount - halfA;
          const skipBinaryOnSplit =
            singleRagText.trim().length > 180 || blueprintCombinedText.trim().length > 300;
          reportProgress({
            step: 'generating_batch',
            percent: 62,
            label: `Memecah penyusunan ${questionCount} soal agar lebih stabil...`,
            detail: `Menyusun bagian 1 dari 2 (${halfA} soal)`,
            completedBatches: 0,
            totalBatches: 2,
          });
          const partA = await generateQuizBatch({
            keyword: effectiveKeyword,
            batchCount: halfA,
            difficulty,
            languageMode,
            complexCount: Math.min(halfA, maxComplexTotal),
            trueFalseCount: Math.min(Math.max(0, halfA - maxComplexTotal), maxTrueFalseTotal),
            blueprintCombinedText,
            ragContextText: singleRagText,
            binaryParts: skipBinaryOnSplit ? [] : extracted.binaryParts,
            enrichmentContext: preparedMaterial.mappedBlueprintSummary,
            languageGuidanceNote: preparedMaterial.languageGuidanceNote,
            avoidQuestionsSummary: baseAvoidPromptSummary,
            variationLens: selectVariationLens(variationSeed, 0),
            includeStudyGuide: true,
            includeDiagrams,
            targetDiagramsInBatch: includeDiagrams ? Math.min(halfA, 3) : 0,
            batchDirective: `Bagian 1 dari 2: susun ${halfA} soal pertama yang unik.`,
          });
          reportProgress({
            step: 'generating_batch',
            percent: 78,
            label: `Menyusun bagian lanjutan (${partA.questions.length}/${questionCount} soal)...`,
            detail: `Menyusun bagian 2 dari 2 (${halfB} soal)`,
            completedBatches: 1,
            totalBatches: 2,
          });
          const partBAvoidPrompt = formatAvoidQuestionsForPrompt(
            mergeAvoidQuestionLists(
              partA.questions.map(questionItemToAvoidSignature),
              mergedAvoidList
            ),
            40
          );
          const partB = await generateQuizBatch({
            keyword: effectiveKeyword,
            batchCount: halfB,
            difficulty,
            languageMode,
            complexCount: Math.max(0, maxComplexTotal - partA.questions.filter((q) => q.questionType === 'pg_kompleks').length),
            trueFalseCount: Math.max(0, maxTrueFalseTotal - partA.questions.filter((q) => q.questionType === 'benar_salah').length),
            blueprintCombinedText,
            ragContextText: singleRagText,
            binaryParts: skipBinaryOnSplit ? [] : extracted.binaryParts,
            enrichmentContext: preparedMaterial.mappedBlueprintSummary,
            languageGuidanceNote: preparedMaterial.languageGuidanceNote,
            avoidQuestionsSummary: partBAvoidPrompt,
            variationLens: selectVariationLens(variationSeed, 1),
            includeStudyGuide: false,
            includeDiagrams,
            targetDiagramsInBatch: includeDiagrams ? Math.min(halfB, 2) : 0,
            batchDirective: `Bagian 2 dari 2: susun ${halfB} soal lanjutan yang 100% berbeda dari Bagian 1 dan soal terdahulu.`,
          });
          quiz = {
            title: partA.title,
            topicSummary: partA.topicSummary,
            ...(partA.studyGuide ? { studyGuide: partA.studyGuide } : {}),
            questions: [...partA.questions, ...partB.questions].slice(0, questionCount),
          };
        }

        // Up to 2 strict deduplication & verified replacement rounds (intra-batch + cross-session history)
        for (let dedupRound = 0; dedupRound < 2; dedupRound++) {
          const singleDupIndices = findDuplicateQuestionIndices(quiz.questions, mergedAvoidList);
          if (singleDupIndices.length === 0) break;

          reportProgress({
            step: 'verifying_dedup',
            percent: 90 + dedupRound * 4,
            label: 'Memeriksa variasi & keunikan soal...',
            detail: `Menyegarkan ${singleDupIndices.length} soal agar tidak berulang (putaran ${dedupRound + 1})`,
            completedBatches: 1,
            totalBatches: 1,
          });
          try {
            const dupSet = new Set(singleDupIndices);
            const kept = quiz.questions.filter((_, idx) => !dupSet.has(idx));
            const existingDiagrams = kept.filter((q) => Boolean(q.diagramSvg)).length;
            const neededDiagrams = includeDiagrams
              ? Math.min(singleDupIndices.length, Math.max(0, Math.min(questionCount, 5) - existingDiagrams))
              : 0;

            const singleAvoidPrompt = formatAvoidQuestionsForPrompt(
              mergeAvoidQuestionLists(
                kept.map(questionItemToAvoidSignature),
                mergedAvoidList
              ),
              45
            );

            const refreshedRagText =
              ragIndex && ragIndex.chunks.length > 0
                ? (() => {
                    const retrieved = retrieveRagContext(ragIndex, {
                      queryText: `${effectiveKeyword} ${preparedMaterial.coverageSegments.join(' ')}`,
                      topK: 16,
                      charBudget: 24000,
                      ensureBroadCoverage: true,
                      penalizedChunkIds: singleUsedChunkIds,
                      diversityJitter: 0.06,
                    });
                    for (const item of retrieved) {
                      singleUsedChunkIds.add(item.chunk.id);
                    }
                    return formatRagContextForPrompt(retrieved, ragIndex.chunks.length);
                  })()
                : singleRagText;

            const replacementBatch = await generateQuizBatch({
              keyword: effectiveKeyword,
              batchCount: singleDupIndices.length,
              difficulty,
              languageMode,
              complexCount: 0,
              trueFalseCount: 0,
              blueprintCombinedText,
              ragContextText: refreshedRagText,
              binaryParts:
                refreshedRagText.length > 180 || blueprintCombinedText.length > 300
                  ? []
                  : extracted.binaryParts,
              enrichmentContext: preparedMaterial.mappedBlueprintSummary,
              languageGuidanceNote: preparedMaterial.languageGuidanceNote,
              avoidQuestionsSummary: singleAvoidPrompt,
              variationLens: selectVariationLens(variationSeed, 2 + dedupRound),
              includeStudyGuide: false,
              includeDiagrams,
              targetDiagramsInBatch: neededDiagrams,
              batchDirective: `PENGGANTI SOAL MIRIP/TERULANG: Susun tepat ${singleDupIndices.length} soal BARU dengan skenario, tokoh, angka, sudut analisis, dan jawaban yang SEPENUHNYA BERBEDA dari seluruh daftar soal terlarang di atas.`,
            });

            const verifiedCandidates: QuestionItem[] = [];
            const seenSoFar = [...kept];
            for (const cand of replacementBatch.questions) {
              const hitsSeen = seenSoFar.some((k) => areQuestionsDuplicateOrTooSimilar(k, cand));
              const hitsHistory = mergedAvoidList.some((av) =>
                doesQuestionMatchAvoidSignature(cand, av)
              );
              if (!hitsSeen && !hitsHistory) {
                verifiedCandidates.push(cand);
                seenSoFar.push(cand);
              }
            }
            let poolCursor = 0;
            quiz.questions = quiz.questions.map((orig, idx) => {
              if (!dupSet.has(idx)) return orig;
              if (poolCursor < verifiedCandidates.length) {
                return verifiedCandidates[poolCursor++];
              }
              return orig;
            });

            if (verifiedCandidates.length === 0) break;
          } catch (dedupErr) {
            console.warn('Single-batch duplicate replacement skipped:', dedupErr);
            break;
          }
        }

        const usage = isAdminBypass
          ? getAdminUnlimitedUsageStatus(dateKey, tzOffsetMinutes)
          : recordUsageSuccess(clientKey, dateKey, minKnownUsed, tzOffsetMinutes);
        const balancedQuestions = balanceAndShuffleOptions(quiz.questions).map((q, idx) => ({
          ...q,
          id: idx + 1,
        }));
        recordGeneratedQuestionsToHistory(topicHistoryKey, balancedQuestions);
        if (isAdminBypass) {
          appendAuditLog(
            'package_generated',
            `Admin membuat paket "${quiz.title}" (${balancedQuestions.length} soal) langsung dengan sesi admin.`,
            {
              alias: 'Admin (Login)',
              meta: {
                questionCount: balancedQuestions.length,
              },
            }
          );
          if (genNonce) {
            processedGenNonces.set(`${nonceScope}:${genNonce}`, Date.now());
          }
          schedulePersistAccessControl();
        } else if (accessSessionId) {
          const activeGrant = accessState.grants[accessSessionId];
          if (activeGrant && computeGrantStatus(activeGrant) === 'active') {
            activeGrant.remainingQuota = Math.max(0, activeGrant.remainingQuota - 1);
            activeGrant.generatedCount += 1;
            appendAuditLog(
              'package_generated',
              `${activeGrant.alias} membuat paket "${quiz.title}" (${balancedQuestions.length} soal).`,
              {
                alias: activeGrant.alias,
                requestId: activeGrant.requestId,
                meta: {
                  questionCount: balancedQuestions.length,
                  remainingQuota: activeGrant.remainingQuota,
                },
              }
            );
            if (activeGrant.remainingQuota <= 0) {
              appendAuditLog(
                'quota_exhausted',
                `Kuota paket akses AI milik ${activeGrant.alias} telah habis (${activeGrant.generatedCount}/${activeGrant.initialQuota}).`,
                { alias: activeGrant.alias, requestId: activeGrant.requestId }
              );
            }
            if (genNonce) {
              processedGenNonces.set(`${nonceScope}:${genNonce}`, Date.now());
            }
            schedulePersistAccessControl();
          }
        }
        const updatedAccess = buildUserAccessStatus(accessSessionId);

        const singleSuccessPayload = {
          ...quiz,
          questions: balancedQuestions,
          usage,
          accessStatus: updatedAccess,
        };

        deliverSuccess(singleSuccessPayload as unknown as Record<string, unknown>);
        reportProgress({
          step: 'completed',
          percent: 100,
          label: 'Paket soal selesai dibuat!',
          detail: `${balancedQuestions.length} soal siap dikerjakan di Ruang Ujian`,
          completedBatches: 1,
          totalBatches: 1,
        });
          } catch (jobErr) {
            const jobMsg = jobErr instanceof Error ? jobErr.message : String(jobErr);
            console.error('Error generating quiz:', jobMsg);
            const usage = isAdminBypass
              ? getAdminUnlimitedUsageStatus(dateKey, tzOffsetMinutes)
              : getUsageStatus(clientKey, dateKey, minKnownUsed, tzOffsetMinutes);

            if (
              jobMsg === 'MISSING_API_KEY' ||
              jobMsg.includes('API_KEY_INVALID') ||
              jobMsg.includes('403') ||
              jobMsg.includes('PERMISSION_DENIED')
            ) {
              deliverError(403, {
                error:
                  'Kunci API Gemini belum tersedia atau tidak valid. Silakan periksa pengaturan GEMINI_API_KEY (dan opsional GEMINI_API_KEY_BACKUP) pada panel Settings > Secrets.',
                usage,
              });
              return;
            }

            if (jobMsg.includes('429') || jobMsg.includes('RESOURCE_EXHAUSTED')) {
              deliverError(429, {
                error:
                  'Batas permintaan AI sementara tercapai. Tunggu beberapa saat lalu coba buat soal kembali.',
                code: 'GEMINI_RATE_LIMIT',
                retryAfterSeconds: 60,
                usage,
              });
              return;
            }

            if (
              jobMsg.includes('503') ||
              jobMsg.includes('UNAVAILABLE') ||
              jobMsg.toLowerCase().includes('high demand')
            ) {
              deliverError(503, {
                error:
                  'Server AI sedang mengalami lonjakan permintaan sementara. Mohon tunggu beberapa detik lalu tekan tombol Mulai Latihan kembali.',
                code: 'GEMINI_UNAVAILABLE',
                retryAfterSeconds: 15,
                usage,
              });
              return;
            }

            if (jobMsg.includes('400') || jobMsg.includes('INVALID_ARGUMENT')) {
              deliverError(400, {
                error:
                  'Format atau isi file lampiran tidak dapat diproses AI (misalnya PDF terenkripsi/terlalu padat). Coba unggah ulang sebagai file .docx/.pdf yang lebih ringkas atau salin teks kisi-kisinya.',
              });
              return;
            }

            deliverError(500, {
              error: `Gagal membuat soal latihan: ${jobMsg}`,
            });
          }
        };

        if (asyncMode) {
          res.status(202).json({
            accepted: true,
            jobId,
          });
          void executeGenerationJob();
          return;
        }

        await executeGenerationJob();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const rawErrJobId = String(
          ((req.body || {}) as GenerateRequestBody).jobId ||
            req.header('x-aksara-job-id') ||
            genNonce ||
            ''
        ).trim();
        if (JOB_ID_REGEX.test(rawErrJobId)) {
          emitGenerationProgress(rawErrJobId, clientKey, {
            step: 'error',
            percent: 100,
            label: 'Pembuatan soal terhenti.',
          });
        }
        console.error('Error generating quiz:', message);
        const usage = isAdminBypass
          ? getAdminUnlimitedUsageStatus(dateKey, tzOffsetMinutes)
          : getUsageStatus(clientKey, dateKey, minKnownUsed, tzOffsetMinutes);

        if (
          message === 'MISSING_API_KEY' ||
          message.includes('API_KEY_INVALID') ||
          message.includes('403') ||
          message.includes('PERMISSION_DENIED')
        ) {
          res.status(403).json({
            error:
              'Kunci API Gemini belum tersedia atau tidak valid. Silakan periksa pengaturan GEMINI_API_KEY (dan opsional GEMINI_API_KEY_BACKUP) pada panel Settings > Secrets.',
            usage,
          });
          return;
        }

        if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
          res.status(429).json({
            error:
              'Batas permintaan AI sementara tercapai. Tunggu beberapa saat lalu coba buat soal kembali.',
            code: 'GEMINI_RATE_LIMIT',
            retryAfterSeconds: 60,
            usage,
          });
          return;
        }

        if (message.includes('503') || message.includes('UNAVAILABLE') || message.toLowerCase().includes('high demand')) {
          res.status(503).json({
            error:
              'Server AI sedang mengalami lonjakan permintaan sementara. Mohon tunggu beberapa detik lalu tekan tombol Mulai Latihan kembali.',
            code: 'GEMINI_UNAVAILABLE',
            retryAfterSeconds: 15,
            usage,
          });
          return;
        }

        if (message.includes('400') || message.includes('INVALID_ARGUMENT')) {
          res.status(400).json({
            error:
              'Format atau isi file lampiran tidak dapat diproses AI (misalnya PDF terenkripsi/terlalu padat). Coba unggah ulang sebagai file .docx/.pdf yang lebih ringkas atau salin teks kisi-kisinya.',
          });
          return;
        }

        res.status(500).json({
          error: `Gagal membuat soal latihan: ${message}`,
        });
      }
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Aksara Latih server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
