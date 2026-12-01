import type {
  AiAccessRequestView,
  AiAccessStatusResponse,
  AiUsageStatus,
} from '../types/quiz';
import type { AppRoute } from '../components/TopBar';
import { formatDateId, getTodayDateKey } from './storage';

export type InAppNotificationTone = 'info' | 'success' | 'warning' | 'danger';

export interface InAppNotificationAction {
  label: string;
  route: AppRoute;
}

export interface InAppNotificationDraft {
  dedupKey: string;
  tone: InAppNotificationTone;
  title: string;
  message: string;
  durationMs?: number;
  action?: InAppNotificationAction;
}

export interface InAppNotification extends InAppNotificationDraft {
  id: string;
  createdAt: number;
}

const SEEN_NOTIFICATIONS_KEY = 'aksara_latih_seen_notifications_v1';
const MAX_SEEN_KEYS = 250;

const inMemorySeenKeys = new Set<string>();

function readSeenKeys(): string[] {
  try {
    const raw = localStorage.getItem(SEEN_NOTIFICATIONS_KEY);
    if (!raw) return Array.from(inMemorySeenKeys);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return Array.from(inMemorySeenKeys);
    const cleaned = parsed.filter((item): item is string => typeof item === 'string' && item.length > 0);
    for (const k of cleaned) inMemorySeenKeys.add(k);
    return cleaned;
  } catch {
    return Array.from(inMemorySeenKeys);
  }
}

export function hasSeenNotificationKey(dedupKey: string): boolean {
  if (inMemorySeenKeys.has(dedupKey)) return true;
  const list = readSeenKeys();
  return list.includes(dedupKey);
}

export function markNotificationKeysSeen(keys: string[]): void {
  if (keys.length === 0) return;
  const existing = readSeenKeys();
  const seenSet = new Set(existing);
  for (const key of keys) {
    if (key) {
      seenSet.add(key);
      inMemorySeenKeys.add(key);
    }
  }
  const trimmed = Array.from(seenSet).slice(-MAX_SEEN_KEYS);
  try {
    localStorage.setItem(SEEN_NOTIFICATIONS_KEY, JSON.stringify(trimmed));
  } catch {
    // Fallback to in-memory Set when storage is unavailable
  }
}

function formatRemainingTimeShort(msRemaining: number): string {
  const totalMinutes = Math.max(1, Math.ceil(msRemaining / 60_000));
  if (totalMinutes < 60) {
    return `${totalMinutes} menit`;
  }
  const hours = Math.ceil(msRemaining / 3_600_000);
  return `${hours} jam`;
}

export function collectUnseenUserNotifications(params: {
  accessStatus: AiAccessStatusResponse;
  aiUsage: AiUsageStatus;
  currentRoute: AppRoute;
  isAdminAuthenticated: boolean;
}): InAppNotificationDraft[] {
  const { accessStatus, aiUsage, currentRoute, isAdminAuthenticated } = params;
  const drafts: InAppNotificationDraft[] = [];
  let emittedGrantQuotaLow = false;

  if (!isAdminAuthenticated) {
    const grant = accessStatus.activeGrant;
    const latestReq = accessStatus.latestRequest;

    // 1. Access request approved
    if (accessStatus.status === 'active' && grant) {
      const approvedKey = `user_req_approved:${grant.requestId}:${grant.approvedAt}`;
      if (!hasSeenNotificationKey(approvedKey)) {
        drafts.push({
          dedupKey: approvedKey,
          tone: 'success',
          title: 'Permintaan Akses AI Disetujui',
          message: `Kuota ${grant.initialQuota} paket soal aktif hingga ${formatDateId(grant.expiresAt)}.`,
          durationMs: 7500,
          action: currentRoute !== 'setup' ? { label: 'Buat Soal', route: 'setup' } : undefined,
        });
      }

      // 2. Grant quota almost exhausted
      const lowThreshold = grant.initialQuota >= 5 ? 2 : 1;
      if (
        grant.initialQuota > 1 &&
        grant.generatedCount > 0 &&
        grant.remainingQuota > 0 &&
        grant.remainingQuota <= lowThreshold
      ) {
        const lowKey = `user_grant_quota_low:${grant.requestId}:${grant.remainingQuota}`;
        if (!hasSeenNotificationKey(lowKey)) {
          emittedGrantQuotaLow = true;
          drafts.push({
            dedupKey: lowKey,
            tone: 'warning',
            title: 'Kuota Paket AI Hampir Habis',
            message: `Sisa kuota akses AI Anda tinggal ${grant.remainingQuota} dari ${grant.initialQuota} paket.`,
            durationMs: 7500,
          });
        }
      }

      // 3. Access expiring soon
      const nowMs = Date.now();
      const expMs = Date.parse(grant.expiresAt);
      const approvedMs = Date.parse(grant.approvedAt);
      if (Number.isFinite(expMs) && expMs > nowMs) {
        const totalDurationMs = Number.isFinite(approvedMs)
          ? Math.max(0, expMs - approvedMs)
          : 7 * 24 * 3_600_000;
        const thresholdMs =
          totalDurationMs > 30 * 3_600_000
            ? 24 * 3_600_000
            : Math.max(2 * 3_600_000, Math.round(totalDurationMs * 0.25));
        const msRemaining = expMs - nowMs;
        if (msRemaining <= thresholdMs) {
          const expKey = `user_access_expiring:${grant.requestId}:${grant.expiresAt}`;
          if (!hasSeenNotificationKey(expKey)) {
            drafts.push({
              dedupKey: expKey,
              tone: 'warning',
              title: 'Akses AI Akan Segera Kedaluwarsa',
              message: `Masa aktif akses AI Anda tersisa sekitar ${formatRemainingTimeShort(msRemaining)}.`,
              durationMs: 8000,
              action: currentRoute !== 'setup' ? { label: 'Lihat Status', route: 'setup' } : undefined,
            });
          }
        }
      }
    }

    // 4. Access request rejected
    if (accessStatus.status === 'rejected' && latestReq) {
      const rejectedKey = `user_req_rejected:${latestReq.id}:${latestReq.reviewedAt || latestReq.createdAt}`;
      if (!hasSeenNotificationKey(rejectedKey)) {
        drafts.push({
          dedupKey: rejectedKey,
          tone: 'danger',
          title: 'Permintaan Akses AI Ditolak',
          message: latestReq.rejectionReason
            ? `Catatan admin: ${latestReq.rejectionReason}`
            : 'Anda dapat mengajukan ulang permintaan akses AI.',
          durationMs: 8500,
          action: currentRoute !== 'setup' ? { label: 'Ajukan Ulang', route: 'setup' } : undefined,
        });
      }
    }

    // 5. Grant quota exhausted
    if (accessStatus.status === 'exhausted' && grant) {
      const emptyKey = `user_grant_quota_empty:${grant.requestId}:${grant.generatedCount}`;
      if (!hasSeenNotificationKey(emptyKey)) {
        drafts.push({
          dedupKey: emptyKey,
          tone: 'danger',
          title: 'Kuota Paket AI Habis',
          message: 'Kuota paket soal AI Anda telah habis. Ajukan permintaan baru untuk melanjutkan.',
          durationMs: 8500,
          action: currentRoute !== 'setup' ? { label: 'Minta Akses', route: 'setup' } : undefined,
        });
      }
    }

    // 6. Access expired or revoked while open
    if (accessStatus.status === 'expired' && grant) {
      const expiredKey = `user_access_expired:${grant.requestId}:${grant.expiresAt}`;
      if (!hasSeenNotificationKey(expiredKey)) {
        drafts.push({
          dedupKey: expiredKey,
          tone: 'warning',
          title: 'Masa Berlaku Akses AI Habis',
          message: 'Ajukan permintaan akses ulang jika ingin membuat paket soal AI baru.',
          durationMs: 8000,
          action: currentRoute !== 'setup' ? { label: 'Minta Akses', route: 'setup' } : undefined,
        });
      }
    }

    if (accessStatus.status === 'revoked' && grant) {
      const revokedKey = `user_access_revoked:${grant.requestId}:${grant.revokedAt || ''}`;
      if (!hasSeenNotificationKey(revokedKey)) {
        drafts.push({
          dedupKey: revokedKey,
          tone: 'danger',
          title: 'Akses AI Dicabut Admin',
          message: 'Akses generate paket baru dinonaktifkan. Paket di Ruang Ujian & Riwayat tetap terbuka.',
          durationMs: 8500,
        });
      }
    }
  }

  // 7. Daily AI generation quota warning / exhausted (applies to non-admin users only)
  const todayKey = getTodayDateKey();
  if (!isAdminAuthenticated && !aiUsage.unlimited && aiUsage.dateKey === todayKey && aiUsage.used > 0) {
    if (aiUsage.remaining <= 0) {
      const dailyEmptyKey = `user_daily_quota_empty:${aiUsage.dateKey}:${aiUsage.limit}`;
      if (!hasSeenNotificationKey(dailyEmptyKey)) {
        drafts.push({
          dedupKey: dailyEmptyKey,
          tone: 'danger',
          title: 'Kuota Harian AI Habis',
          message: `Batas ${aiUsage.limit} kali pembuatan paket AI hari ini sudah tercapai.`,
          durationMs: 8000,
        });
      }
    } else if (aiUsage.remaining === 1 && !emittedGrantQuotaLow) {
      const dailyLowKey = `user_daily_quota_low:${aiUsage.dateKey}:${aiUsage.limit}`;
      if (!hasSeenNotificationKey(dailyLowKey)) {
        drafts.push({
          dedupKey: dailyLowKey,
          tone: 'warning',
          title: 'Kuota Harian AI Hampir Habis',
          message: `Sisa 1 dari ${aiUsage.limit} kuota pembuatan paket AI untuk hari ini.`,
          durationMs: 7000,
        });
      }
    }
  }

  return drafts;
}

export function collectUnseenAdminNotifications(params: {
  requests: AiAccessRequestView[];
  currentRoute: AppRoute;
}): { drafts: InAppNotificationDraft[]; keysToMark: string[] } {
  const { requests, currentRoute } = params;
  const pending = requests.filter((req) => req.status === 'pending');
  const unseen = pending.filter(
    (req) => !hasSeenNotificationKey(`admin_pending_req:${req.id}`)
  );

  if (unseen.length === 0) {
    return { drafts: [], keysToMark: [] };
  }

  const keysToMark = unseen.map((req) => `admin_pending_req:${req.id}`);
  const action: InAppNotificationAction | undefined =
    currentRoute !== 'admin' ? { label: 'Tinjau', route: 'admin' } : undefined;

  if (unseen.length === 1) {
    const req = unseen[0];
    return {
      keysToMark,
      drafts: [
        {
          dedupKey: `admin_pending_req:${req.id}`,
          tone: 'info',
          title: 'Permintaan Akses AI Baru',
          message: `${req.alias} mengajukan akses generate AI.${req.reason ? ` "${req.reason}"` : ''}`,
          durationMs: 8000,
          action,
        },
      ],
    };
  }

  const aliasesPreview = unseen
    .slice(0, 2)
    .map((r) => r.alias)
    .join(', ');
  const extraCount = unseen.length - 2;
  const summaryAliases =
    extraCount > 0 ? `${aliasesPreview}, +${extraCount} lainnya` : aliasesPreview;

  return {
    keysToMark,
    drafts: [
      {
        dedupKey: `admin_pending_batch:${unseen.map((r) => r.id).join(',')}`,
        tone: 'info',
        title: `${unseen.length} Permintaan Akses AI Baru`,
        message: `${summaryAliases} menunggu persetujuan admin.`,
        durationMs: 8500,
        action,
      },
    ],
  };
}
