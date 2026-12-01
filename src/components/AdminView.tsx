import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AccessAuditEventType,
  AccessAuditLogItem,
  AdminDashboardData,
  AiAccessGrantView,
  AiAccessRequestView,
} from '../types/quiz';
import { formatDateId } from '../utils/storage';

interface AdminViewProps {
  adminToken: string | null;
  dashboard?: AdminDashboardData | null;
  isLoadingDashboard?: boolean;
  dashboardError?: string | null;
  onSetAdminToken: (token: string | null) => void;
  onRefreshDashboard?: () => Promise<void> | void;
  onUpdateDashboard?: (dashboard: AdminDashboardData | null) => void;
  onClearDashboardError?: () => void;
  onAccessMutated?: () => void;
}

type AdminTab = 'requests' | 'grants' | 'history';
type HistoryFilter = 'all' | 'requests' | 'approvals' | 'generations' | 'lifecycle';

function getRequestBadge(status: AiAccessRequestView['status']) {
  if (status === 'approved') {
    return {
      label: 'Disetujui',
      className:
        'border-[var(--success-border)]/50 bg-[var(--success-soft)] text-[var(--success)]',
    };
  }
  if (status === 'rejected') {
    return {
      label: 'Ditolak',
      className:
        'border-[var(--danger-border)]/50 bg-[var(--danger-soft)] text-[var(--danger)]',
    };
  }
  return {
    label: 'Menunggu',
    className:
      'border-[var(--warning-border)]/50 bg-[var(--warning-soft)] text-[var(--warning)]',
  };
}

function getGrantBadge(status: AiAccessGrantView['status']) {
  switch (status) {
    case 'active':
      return {
        label: 'Aktif',
        className:
          'border-[var(--success-border)]/50 bg-[var(--success-soft)] text-[var(--success)]',
      };
    case 'revoked':
      return {
        label: 'Dicabut',
        className:
          'border-[var(--danger-border)]/50 bg-[var(--danger-soft)] text-[var(--danger)]',
      };
    case 'expired':
      return {
        label: 'Kedaluwarsa',
        className:
          'border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]',
      };
    case 'exhausted':
      return {
        label: 'Kuota Habis',
        className:
          'border-[var(--warning-border)]/50 bg-[var(--warning-soft)] text-[var(--warning)]',
      };
  }
}

function getAuditBadge(type: AccessAuditEventType) {
  switch (type) {
    case 'request_created':
      return {
        label: 'Pengajuan',
        className: 'border-[var(--accent-border)]/50 bg-[var(--accent-soft)] text-[var(--accent-text)]',
      };
    case 'request_approved':
      return {
        label: 'Disetujui',
        className: 'border-[var(--success-border)]/50 bg-[var(--success-soft)] text-[var(--success)]',
      };
    case 'request_rejected':
      return {
        label: 'Ditolak',
        className: 'border-[var(--danger-border)]/50 bg-[var(--danger-soft)] text-[var(--danger)]',
      };
    case 'package_generated':
      return {
        label: 'Buat Paket',
        className: 'border-[var(--accent-border)]/50 bg-[var(--accent-soft)] text-[var(--accent-text)]',
      };
    case 'quota_exhausted':
      return {
        label: 'Kuota Habis',
        className: 'border-[var(--warning-border)]/50 bg-[var(--warning-soft)] text-[var(--warning)]',
      };
    case 'access_expired':
      return {
        label: 'Masa Berlaku Habis',
        className: 'border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]',
      };
    case 'access_revoked':
      return {
        label: 'Dicabut',
        className: 'border-[var(--danger-border)]/50 bg-[var(--danger-soft)] text-[var(--danger)]',
      };
    case 'admin_code_changed':
      return {
        label: 'Kode Admin',
        className: 'border-[var(--warning-border)]/50 bg-[var(--warning-soft)] text-[var(--warning)]',
      };
  }
}

export function AdminView({
  adminToken,
  dashboard: syncedDashboard,
  isLoadingDashboard: syncedIsLoadingDashboard,
  dashboardError: syncedDashboardError,
  onSetAdminToken,
  onRefreshDashboard,
  onUpdateDashboard,
  onClearDashboardError,
  onAccessMutated,
}: AdminViewProps) {
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  // Login / First-run setup form
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);

  // Dashboard state (uses App-synced dashboard when provided so auto-refresh & notifications share one fetch)
  const [localDashboard, setLocalDashboard] = useState<AdminDashboardData | null>(null);
  const [localIsLoadingDashboard, setLocalIsLoadingDashboard] = useState(false);
  const [localDashboardError, setLocalDashboardError] = useState<string | null>(null);
  const dashboard = syncedDashboard !== undefined ? syncedDashboard : localDashboard;
  const isLoadingDashboard = Boolean(syncedIsLoadingDashboard || localIsLoadingDashboard);
  const dashboardError = localDashboardError ?? syncedDashboardError ?? null;

  const applyDashboard = useCallback(
    (next: AdminDashboardData | null) => {
      setLocalDashboard(next);
      onUpdateDashboard?.(next);
    },
    [onUpdateDashboard]
  );

  const clearAllDashboardErrors = useCallback(() => {
    setLocalDashboardError(null);
    onClearDashboardError?.();
  }, [onClearDashboardError]);

  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('requests');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [showOnlyActiveGrants, setShowOnlyActiveGrants] = useState(false);

  // Approval / Rejection modals
  const [approvingReq, setApprovingReq] = useState<AiAccessRequestView | null>(null);
  const [approveQuota, setApproveQuota] = useState(10);
  const [approveValidDays, setApproveValidDays] = useState(7);
  const [rejectingReq, setRejectingReq] = useState<AiAccessRequestView | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [isMutatingId, setIsMutatingId] = useState<string | null>(null);

  // Grant detail & Revoke confirm modals
  const [detailGrant, setDetailGrant] = useState<AiAccessGrantView | null>(null);
  const [revokingGrant, setRevokingGrant] = useState<AiAccessGrantView | null>(null);

  // Change admin code modal
  const [showChangeCodeModal, setShowChangeCodeModal] = useState(false);
  const [currentCodeInput, setCurrentCodeInput] = useState('');
  const [newCodeInput, setNewCodeInput] = useState('');
  const [confirmNewCodeInput, setConfirmNewCodeInput] = useState('');
  const [changeCodeError, setChangeCodeError] = useState<string | null>(null);
  const [isChangingCode, setIsChangingCode] = useState(false);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  const fetchDashboard = useCallback(
    async (tokenOverride?: string | null) => {
      if (!tokenOverride && onRefreshDashboard) {
        clearAllDashboardErrors();
        await onRefreshDashboard();
        return;
      }
      const token = tokenOverride ?? adminToken;
      if (!token) return;
      setLocalIsLoadingDashboard(true);
      clearAllDashboardErrors();
      try {
        const res = await fetch('/api/admin/dashboard', {
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Requested-With': 'AksaraLatih',
          },
        });
        const data = (await res.json().catch(() => ({}))) as {
          dashboard?: AdminDashboardData;
          error?: string;
        };
        if (res.status === 401) {
          onSetAdminToken(null);
          applyDashboard(null);
          setAuthError('Sesi admin berakhir. Silakan login kembali.');
          return;
        }
        if (!res.ok || !data.dashboard) {
          throw new Error(data.error || 'Gagal memuat dashboard admin.');
        }
        applyDashboard(data.dashboard);
      } catch (err) {
        setLocalDashboardError(
          err instanceof Error ? err.message : 'Gagal memuat data admin.'
        );
      } finally {
        setLocalIsLoadingDashboard(false);
      }
    },
    [adminToken, applyDashboard, clearAllDashboardErrors, onRefreshDashboard, onSetAdminToken]
  );

  // Check admin session/setup state on mount
  useEffect(() => {
    let cancelled = false;
    setIsCheckingSession(true);
    fetch('/api/admin/session', {
      headers: adminToken
        ? {
            Authorization: `Bearer ${adminToken}`,
            'X-Requested-With': 'AksaraLatih',
          }
        : { 'X-Requested-With': 'AksaraLatih' },
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as {
          authenticated?: boolean;
          needsSetup?: boolean;
          upgradedToken?: string;
        };
      })
      .then((data) => {
        if (cancelled || !data) return;
        setNeedsSetup(Boolean(data.needsSetup));
        if (data.authenticated && data.upgradedToken && data.upgradedToken !== adminToken) {
          onSetAdminToken(data.upgradedToken);
        } else if (adminToken && data.authenticated === false) {
          onSetAdminToken(null);
        }
      })
      .catch(() => {
        // Ignore network error on session probe so persisted login survives brief offline moments
      })
      .finally(() => {
        if (!cancelled) setIsCheckingSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, [adminToken, onSetAdminToken]);

  useEffect(() => {
    if (syncedDashboard !== undefined) return;
    if (adminToken) {
      void fetchDashboard();
    } else {
      setLocalDashboard(null);
    }
  }, [adminToken, syncedDashboard, fetchDashboard]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim() || isLoggingIn || lockoutSeconds > 0) return;

    setAuthError(null);
    setIsLoggingIn(true);
    try {
      const endpoint = needsSetup ? '/api/admin/bootstrap' : '/api/admin/login';
      if (needsSetup) {
        if (passcodeInput.trim().length < 6) {
          setAuthError('Kode admin baru minimal 6 karakter.');
          setIsLoggingIn(false);
          return;
        }
        if (passcodeInput !== confirmPasscodeInput) {
          setAuthError('Konfirmasi kode admin tidak cocok.');
          setIsLoggingIn(false);
          return;
        }
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'AksaraLatih',
        },
        body: JSON.stringify({ code: passcodeInput }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        error?: string;
        retryAfterSeconds?: number;
      };
      if (typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0) {
        setLockoutSeconds(Math.ceil(data.retryAfterSeconds));
      }
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Kode admin tidak valid.');
      }
      setPasscodeInput('');
      setConfirmPasscodeInput('');
      setNeedsSetup(false);
      onSetAdminToken(data.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal masuk sebagai admin.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    const token = adminToken;
    onSetAdminToken(null);
    applyDashboard(null);
    setActionNotice(null);
    if (!token) return;
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Requested-With': 'AksaraLatih',
        },
      });
    } catch {
      // Ignore logout network cleanup error
    }
  };

  const handleApproveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!adminToken || !approvingReq) return;
    setIsMutatingId(approvingReq.id);
    clearAllDashboardErrors();
    try {
      const res = await fetch(
        `/api/admin/requests/${encodeURIComponent(approvingReq.id)}/approve`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Requested-With': 'AksaraLatih',
          },
          body: JSON.stringify({
            quota: Math.max(1, Math.min(500, Math.round(approveQuota) || 10)),
            validDays: Math.max(1, Math.min(365, Math.round(approveValidDays) || 7)),
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        dashboard?: AdminDashboardData;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyetujui permintaan.');
      }
      if (data.dashboard) applyDashboard(data.dashboard);
      setActionNotice(
        `Akses AI untuk "${approvingReq.alias}" disetujui (${approveQuota} paket · ${approveValidDays} hari).`
      );
      setApprovingReq(null);
      onAccessMutated?.();
    } catch (err) {
      setLocalDashboardError(err instanceof Error ? err.message : 'Gagal menyetujui.');
    } finally {
      setIsMutatingId(null);
    }
  };

  const handleRejectSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!adminToken || !rejectingReq) return;
    setIsMutatingId(rejectingReq.id);
    clearAllDashboardErrors();
    try {
      const res = await fetch(
        `/api/admin/requests/${encodeURIComponent(rejectingReq.id)}/reject`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Requested-With': 'AksaraLatih',
          },
          body: JSON.stringify({ reason: rejectReason.trim() }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        dashboard?: AdminDashboardData;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menolak permintaan.');
      }
      if (data.dashboard) applyDashboard(data.dashboard);
      setActionNotice(`Permintaan akses dari "${rejectingReq.alias}" ditolak.`);
      setRejectingReq(null);
      setRejectReason('');
      onAccessMutated?.();
    } catch (err) {
      setLocalDashboardError(err instanceof Error ? err.message : 'Gagal menolak.');
    } finally {
      setIsMutatingId(null);
    }
  };

  const handleRevokeGrant = async (grant: AiAccessGrantView) => {
    if (!adminToken) return;
    setIsMutatingId(grant.sessionId);
    clearAllDashboardErrors();
    try {
      const res = await fetch(
        `/api/admin/grants/${encodeURIComponent(grant.sessionId)}/revoke`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'X-Requested-With': 'AksaraLatih',
          },
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        dashboard?: AdminDashboardData;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mencabut akses.');
      }
      if (data.dashboard) applyDashboard(data.dashboard);
      setActionNotice(`Akses AI milik "${grant.alias}" telah dicabut.`);
      setRevokingGrant(null);
      if (detailGrant?.sessionId === grant.sessionId) {
        setDetailGrant(null);
      }
      onAccessMutated?.();
    } catch (err) {
      setLocalDashboardError(err instanceof Error ? err.message : 'Gagal mencabut akses.');
    } finally {
      setIsMutatingId(null);
    }
  };

  const handleChangeAdminCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setChangeCodeError(null);
    if (newCodeInput.trim().length < 6) {
      setChangeCodeError('Kode admin baru minimal 6 karakter.');
      return;
    }
    if (newCodeInput !== confirmNewCodeInput) {
      setChangeCodeError('Konfirmasi kode baru tidak cocok.');
      return;
    }

    setIsChangingCode(true);
    try {
      const res = await fetch('/api/admin/change-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'AksaraLatih',
        },
        body: JSON.stringify({
          currentCode: currentCodeInput,
          newCode: newCodeInput.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mengubah kode admin.');
      }
      if (data.token) {
        onSetAdminToken(data.token);
      }
      setShowChangeCodeModal(false);
      setCurrentCodeInput('');
      setNewCodeInput('');
      setConfirmNewCodeInput('');
      setActionNotice('Kode rahasia admin berhasil diperbarui di backend.');
      if (data.token) {
        void fetchDashboard(data.token);
      } else {
        void fetchDashboard();
      }
    } catch (err) {
      setChangeCodeError(err instanceof Error ? err.message : 'Gagal mengubah kode.');
    } finally {
      setIsChangingCode(false);
    }
  };

  if (isCheckingSession && !adminToken) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 text-center">
        <Loader2 className="mx-auto h-7 w-7 animate-spin text-[var(--accent-text)]" />
        <p className="mt-3 text-sm text-[var(--text-secondary)]">Memeriksa sesi admin...</p>
      </main>
    );
  }

  // =========================================================
  // UNAUTHENTICATED LOGIN / BOOTSTRAP VIEW
  // =========================================================
  if (!adminToken) {
    return (
      <main className="mx-auto max-w-md px-4 py-8 sm:px-6 sm:py-12">
        <section className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-xl sm:p-7">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] shrink-0">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl">
                {needsSetup ? 'Atur Kode Admin Awal' : 'Masuk Dashboard Admin'}
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">
                Kontrol persetujuan akses AI &amp; kuota Aksara Latih
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="admin-passcode"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                {needsSetup ? 'Kode Rahasia Baru (Min. 6 Karakter)' : 'Kode Rahasia Admin'}
              </label>
              <div className="relative mt-1.5">
                <input
                  id="admin-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={passcodeInput}
                  onChange={(e) => {
                    setPasscodeInput(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Masukkan kode admin..."
                  disabled={isLoggingIn || lockoutSeconds > 0}
                  className="min-h-[46px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 pl-3.5 pr-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  aria-label={showPasscode ? 'Sembunyikan kode' : 'Lihat kode'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {showPasscode ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {needsSetup && (
              <div>
                <label
                  htmlFor="admin-passcode-confirm"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Konfirmasi Kode Baru
                </label>
                <input
                  id="admin-passcode-confirm"
                  type={showPasscode ? 'text' : 'password'}
                  value={confirmPasscodeInput}
                  onChange={(e) => {
                    setConfirmPasscodeInput(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Ulangi kode admin..."
                  className="mt-1.5 min-h-[46px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20"
                />
              </div>
            )}

            {lockoutSeconds > 0 && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2.5 text-xs text-[var(--warning)]"
              >
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Terlalu banyak percobaan gagal. Coba lagi dalam{' '}
                  <strong className="font-mono tabular-nums">{lockoutSeconds} detik</strong>.
                </span>
              </div>
            )}

            {authError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2.5 text-xs text-[var(--danger)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!passcodeInput.trim() || isLoggingIn || lockoutSeconds > 0}
              className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isLoggingIn ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Memverifikasi...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{needsSetup ? 'Simpan & Masuk Admin' : 'Masuk Dashboard Admin'}</span>
                </>
              )}
            </button>
          </form>

          <p className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            Kode rahasia divalidasi penuh di server dengan pembatasan percobaan gagal. Sesi login
            tersimpan permanen di perangkat ini hingga Anda menekan tombol Keluar atau menghapus
            data situs.
          </p>
        </section>
      </main>
    );
  }

  // =========================================================
  // AUTHENTICATED ADMIN DASHBOARD
  // =========================================================
  const pendingRequests =
    dashboard?.requests.filter((r) => r.status === 'pending') || [];
  const reviewedRequests =
    dashboard?.requests.filter((r) => r.status !== 'pending') || [];
  const filteredGrants = (dashboard?.grants || []).filter((g) =>
    showOnlyActiveGrants ? g.status === 'active' : true
  );
  const filteredLogs = (dashboard?.auditLogs || []).filter((item: AccessAuditLogItem) => {
    if (historyFilter === 'all') return true;
    if (historyFilter === 'requests') return item.type === 'request_created';
    if (historyFilter === 'approvals')
      return item.type === 'request_approved' || item.type === 'request_rejected';
    if (historyFilter === 'generations') return item.type === 'package_generated';
    return (
      item.type === 'quota_exhausted' ||
      item.type === 'access_expired' ||
      item.type === 'access_revoked' ||
      item.type === 'admin_code_changed'
    );
  });

  return (
    <main className="mx-auto max-w-5xl px-3.5 py-5 sm:px-6 lg:py-8">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] shrink-0">
            <Shield className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
              Dashboard Admin
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Kelola permintaan akses AI, kuota paket, dan aktivitas
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchDashboard()}
            disabled={isLoadingDashboard}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingDashboard ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Segarkan</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setChangeCodeError(null);
              setShowChangeCodeModal(true);
            }}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)]"
          >
            <KeyRound className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Ubah Kode</span>
          </button>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--danger-border)]/60 bg-[var(--danger-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Keluar</span>
          </button>
        </div>
      </div>

      {/* Notices */}
      {actionNotice && (
        <div
          role="status"
          className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-[var(--success-border)] bg-[var(--success-soft)] px-3.5 py-2.5 text-xs text-[var(--success)]"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="font-medium text-[var(--text-primary)]">{actionNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            aria-label="Tutup pemberitahuan"
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {dashboardError && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{dashboardError}</span>
          </div>
          <button type="button" onClick={clearAllDashboardErrors}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 3 Summary Stats Cards */}
      <section
        aria-label="Ringkasan admin akses AI"
        className="mt-4 grid grid-cols-3 gap-2.5 sm:gap-4"
      >
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-[var(--text-secondary)] sm:text-xs">
            Permintaan Menunggu
          </p>
          <p className="mt-1 font-mono text-xl font-bold text-[var(--warning)] tabular-nums sm:text-2xl">
            {dashboard?.summary.pendingCount ?? 0}
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-[var(--text-secondary)] sm:text-xs">
            Akses Aktif
          </p>
          <p className="mt-1 font-mono text-xl font-bold text-[var(--success)] tabular-nums sm:text-2xl">
            {dashboard?.summary.activeCount ?? 0}
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-[var(--text-secondary)] sm:text-xs">
            Total Paket Dibuat
          </p>
          <p className="mt-1 font-mono text-xl font-bold text-[var(--accent-text)] tabular-nums sm:text-2xl">
            {dashboard?.summary.totalPackagesGenerated ?? 0}
          </p>
        </div>
      </section>

      {/* Main 3 Tabs */}
      <div className="mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
        <button
          type="button"
          onClick={() => setActiveTab('requests')}
          className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition-colors sm:text-sm ${
            activeTab === 'requests'
              ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Permintaan</span>
          {pendingRequests.length > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                activeTab === 'requests'
                  ? 'bg-white/20 text-white'
                  : 'bg-[var(--warning-soft)] text-[var(--warning)]'
              }`}
            >
              {pendingRequests.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('grants')}
          className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition-colors sm:text-sm ${
            activeTab === 'grants'
              ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Akses Aktif</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition-colors sm:text-sm ${
            activeTab === 'history'
              ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Riwayat</span>
        </button>
      </div>

      {/* TAB 1: PERMINTAAN */}
      {activeTab === 'requests' && (
        <div className="mt-4 space-y-4">
          <section className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary)]">
              Menunggu Persetujuan ({pendingRequests.length})
            </h2>

            {pendingRequests.length === 0 ? (
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center text-xs text-[var(--text-secondary)]">
                Belum ada permintaan akses AI baru yang menunggu persetujuan.
              </div>
            ) : (
              pendingRequests.map((req) => (
                <article
                  key={req.id}
                  className="rounded-2xl border border-[var(--warning-border)]/50 bg-[var(--bg-surface)] p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-[var(--text-primary)] sm:text-base">
                          {req.alias}
                        </h3>
                        <span className="rounded-md border border-[var(--warning-border)]/50 bg-[var(--warning-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warning)]">
                          Menunggu
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {req.id} · {formatDateId(req.createdAt)}
                      </p>
                      {req.reason && (
                        <p className="mt-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs leading-relaxed text-[var(--text-primary)]">
                          {req.reason}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isMutatingId === req.id}
                        onClick={() => {
                          setApproveQuota(10);
                          setApproveValidDays(7);
                          setApprovingReq(req);
                        }}
                        className="min-h-[38px] inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Setujui</span>
                      </button>

                      <button
                        type="button"
                        disabled={isMutatingId === req.id}
                        onClick={() => {
                          setRejectReason('');
                          setRejectingReq(req);
                        }}
                        className="min-h-[38px] inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-[var(--danger-border)]/70 bg-[var(--danger-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white transition-colors"
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Tolak</span>
                      </button>
                    </div>
                  </div>
                </article>
              ))
            )}
          </section>

          {reviewedRequests.length > 0 && (
            <section className="space-y-2.5 pt-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary)]">
                Permintaan Sebelumnya ({reviewedRequests.length})
              </h2>
              {reviewedRequests.slice(0, 25).map((req) => {
                const badge = getRequestBadge(req.status);
                return (
                  <article
                    key={req.id}
                    className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[var(--text-primary)]">
                            {req.alias}
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {req.id} · Diajukan {formatDateId(req.createdAt)}
                          {req.reviewedAt ? ` · Diproses ${formatDateId(req.reviewedAt)}` : ''}
                        </p>
                      </div>
                    </div>
                    {req.rejectionReason && (
                      <p className="mt-2 text-xs text-[var(--danger)]">
                        Alasan penolakan: {req.rejectionReason}
                      </p>
                    )}
                  </article>
                );
              })}
            </section>
          )}
        </div>
      )}

      {/* TAB 2: AKSES AKTIF */}
      {activeTab === 'grants' && (
        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary)]">
              Daftar Akses Pengguna ({filteredGrants.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowOnlyActiveGrants((prev) => !prev)}
              className={`min-h-[32px] rounded-xl border px-3 py-1 text-xs font-semibold transition-colors ${
                showOnlyActiveGrants
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
            >
              {showOnlyActiveGrants ? 'Hanya Aktif' : 'Tampilkan Semua Status'}
            </button>
          </div>

          {filteredGrants.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center text-xs text-[var(--text-secondary)]">
              Belum ada data akses AI yang tercatat.
            </div>
          ) : (
            filteredGrants.map((grant) => {
              const badge = getGrantBadge(grant.status);
              return (
                <article
                  key={grant.sessionId}
                  className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-[var(--text-primary)] sm:text-base">
                          {grant.alias}
                        </h3>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)] tabular-nums">
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                          <Layers className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                          Sisa {grant.remainingQuota}/{grant.initialQuota} paket
                        </span>
                        <span>Terpakai: {grant.generatedCount} paket</span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                          Berlaku s/d {formatDateId(grant.expiresAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setDetailGrant(grant)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                      >
                        <Eye className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>Detail</span>
                      </button>

                      {grant.status === 'active' && (
                        <button
                          type="button"
                          disabled={isMutatingId === grant.sessionId}
                          onClick={() => setRevokingGrant(grant)}
                          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--danger-border)]/70 bg-[var(--danger-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white transition-colors"
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Cabut Akses</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: RIWAYAT AKTIVITAS */}
      {activeTab === 'history' && (
        <div className="mt-4 space-y-3">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'requests', label: 'Pengajuan' },
                { id: 'approvals', label: 'Persetujuan/Penolakan' },
                { id: 'generations', label: 'Pembuatan Paket' },
                { id: 'lifecycle', label: 'Cabut / Habis / Kode' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setHistoryFilter(f.id)}
                className={`min-h-[34px] rounded-xl border px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                  historyFilter === f.id
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredLogs.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center text-xs text-[var(--text-secondary)]">
              Belum ada catatan riwayat aktivitas pada kategori ini.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredLogs.map((log) => {
                const badge = getAuditBadge(log.type);
                return (
                  <div
                    key={log.id}
                    className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                        >
                          <Activity className="h-3 w-3" aria-hidden="true" />
                          {badge.label}
                        </span>
                        {log.alias && (
                          <span className="text-xs font-bold text-[var(--text-primary)]">
                            {log.alias}
                          </span>
                        )}
                        {log.requestId && (
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            {log.requestId}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {formatDateId(log.timestamp)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {log.message}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODAL: SETUJUI PERMINTAAN */}
      {approvingReq && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Setujui permintaan akses AI"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setApprovingReq(null)}
        >
          <form
            onSubmit={handleApproveSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 pt-4 pb-6 shadow-2xl sm:max-w-md sm:rounded-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                Setujui Akses AI
              </h3>
              <button
                type="button"
                onClick={() => setApprovingReq(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 text-xs">
                <p className="font-bold text-[var(--text-primary)]">{approvingReq.alias}</p>
                <p className="font-mono text-[11px] text-[var(--text-secondary)]">
                  {approvingReq.id}
                </p>
              </div>

              <div>
                <label
                  htmlFor="approve-quota"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Kuota Paket Soal (bawaan: 10 paket)
                </label>
                <input
                  id="approve-quota"
                  type="number"
                  min={1}
                  max={500}
                  value={approveQuota}
                  onChange={(e) =>
                    setApproveQuota(Math.max(1, Math.min(500, Number(e.target.value) || 1)))
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3 font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="approve-days"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Masa Berlaku (bawaan: 7 hari)
                </label>
                <input
                  id="approve-days"
                  type="number"
                  min={1}
                  max={365}
                  value={approveValidDays}
                  onChange={(e) =>
                    setApproveValidDays(Math.max(1, Math.min(365, Number(e.target.value) || 1)))
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3 font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setApprovingReq(null)}
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)]"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isMutatingId === approvingReq.id}
                className="min-h-[42px] flex-1 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
              >
                {isMutatingId === approvingReq.id ? 'Menyimpan...' : 'Aktifkan Akses'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: TOLAK PERMINTAAN */}
      {rejectingReq && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Tolak permintaan akses AI"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setRejectingReq(null)}
        >
          <form
            onSubmit={handleRejectSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 pt-4 pb-6 shadow-2xl sm:max-w-md sm:rounded-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                Tolak Permintaan
              </h3>
              <button
                type="button"
                onClick={() => setRejectingReq(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              Menolak permintaan dari <strong className="text-[var(--text-primary)]">{rejectingReq.alias}</strong> ({rejectingReq.id}).
            </p>

            <div className="mt-3">
              <label
                htmlFor="reject-reason"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Catatan Penolakan (Opsional)
              </label>
              <textarea
                id="reject-reason"
                rows={2}
                maxLength={240}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Misalnya: Kuota uji coba saat ini sudah penuh..."
                className="mt-1.5 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setRejectingReq(null)}
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)]"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isMutatingId === rejectingReq.id}
                className="min-h-[42px] flex-1 rounded-xl bg-[var(--danger)] text-xs font-semibold text-white hover:opacity-90"
              >
                {isMutatingId === rejectingReq.id ? 'Menyimpan...' : 'Tolak Permintaan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: DETAIL AKSES PENGGUNA */}
      {detailGrant && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Detail akses pengguna"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setDetailGrant(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] w-full overflow-y-auto rounded-t-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 pt-4 pb-6 shadow-2xl sm:max-w-md sm:rounded-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                Detail Akses AI
              </h3>
              <button
                type="button"
                onClick={() => setDetailGrant(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <dl className="mt-4 divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/50 px-3.5 text-xs">
              <div className="flex justify-between gap-3 py-2.5">
                <dt className="text-[var(--text-secondary)]">Nama Alias</dt>
                <dd className="font-bold text-[var(--text-primary)]">{detailGrant.alias}</dd>
              </div>
              <div className="flex justify-between gap-3 py-2.5">
                <dt className="text-[var(--text-secondary)]">ID Permintaan</dt>
                <dd className="font-mono text-[var(--text-primary)]">{detailGrant.requestId}</dd>
              </div>
              <div className="flex justify-between gap-3 py-2.5">
                <dt className="text-[var(--text-secondary)]">Status</dt>
                <dd className="font-semibold text-[var(--text-primary)]">
                  {getGrantBadge(detailGrant.status).label}
                </dd>
              </div>
              <div className="flex justify-between gap-3 py-2.5">
                <dt className="text-[var(--text-secondary)]">Kuota Paket</dt>
                <dd className="font-mono font-bold text-[var(--text-primary)] tabular-nums">
                  {detailGrant.remainingQuota} tersisa dari {detailGrant.initialQuota}
                </dd>
              </div>
              <div className="flex justify-between gap-3 py-2.5">
                <dt className="text-[var(--text-secondary)]">Paket Berhasil Dibuat</dt>
                <dd className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                  {detailGrant.generatedCount} paket
                </dd>
              </div>
              <div className="flex justify-between gap-3 py-2.5">
                <dt className="text-[var(--text-secondary)]">Disetujui Pada</dt>
                <dd className="font-mono text-[var(--text-primary)]">
                  {formatDateId(detailGrant.approvedAt)}
                </dd>
              </div>
              <div className="flex justify-between gap-3 py-2.5">
                <dt className="text-[var(--text-secondary)]">Berlaku Hingga</dt>
                <dd className="font-mono text-[var(--text-primary)]">
                  {formatDateId(detailGrant.expiresAt)}
                </dd>
              </div>
              {detailGrant.revokedAt && (
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[var(--text-secondary)]">Dicabut Pada</dt>
                  <dd className="font-mono text-[var(--danger)]">
                    {formatDateId(detailGrant.revokedAt)}
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-5 flex gap-2">
              {detailGrant.status === 'active' && (
                <button
                  type="button"
                  onClick={() => {
                    const g = detailGrant;
                    setDetailGrant(null);
                    setRevokingGrant(g);
                  }}
                  className="min-h-[42px] flex-1 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] text-xs font-semibold text-[var(--danger)]"
                >
                  Cabut Akses
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailGrant(null)}
                className="min-h-[42px] flex-1 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-contrast)]"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: KONFIRMASI CABUT AKSES */}
      {revokingGrant && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Konfirmasi cabut akses AI"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
          onClick={() => setRevokingGrant(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-base font-bold text-[var(--text-primary)]">
                  Cabut Akses AI?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                  Akses milik <strong className="text-[var(--text-primary)]">{revokingGrant.alias}</strong> akan
                  segera dinonaktifkan dan tidak dapat lagi membuat soal AI.
                </p>
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setRevokingGrant(null)}
                className="min-h-[40px] flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)]"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isMutatingId === revokingGrant.sessionId}
                onClick={() => void handleRevokeGrant(revokingGrant)}
                className="min-h-[40px] flex-1 rounded-xl bg-[var(--danger)] text-xs font-semibold text-white hover:opacity-90"
              >
                {isMutatingId === revokingGrant.sessionId ? 'Mencabut...' : 'Ya, Cabut Akses'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: UBAH KODE ADMIN */}
      {showChangeCodeModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Ubah kode rahasia admin"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setShowChangeCodeModal(false)}
        >
          <form
            onSubmit={handleChangeAdminCode}
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 pt-4 pb-6 shadow-2xl sm:max-w-md sm:rounded-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                Ubah Kode Rahasia Admin
              </h3>
              <button
                type="button"
                onClick={() => setShowChangeCodeModal(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="old-admin-code"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Kode Admin Saat Ini
                </label>
                <input
                  id="old-admin-code"
                  type="password"
                  value={currentCodeInput}
                  onChange={(e) => setCurrentCodeInput(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="new-admin-code"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Kode Admin Baru (Min. 6 Karakter)
                </label>
                <input
                  id="new-admin-code"
                  type="password"
                  value={newCodeInput}
                  onChange={(e) => setNewCodeInput(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="confirm-admin-code"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Konfirmasi Kode Baru
                </label>
                <input
                  id="confirm-admin-code"
                  type="password"
                  value={confirmNewCodeInput}
                  onChange={(e) => setConfirmNewCodeInput(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              {changeCodeError && (
                <p className="text-xs font-medium text-[var(--danger)]">{changeCodeError}</p>
              )}
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setShowChangeCodeModal(false)}
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)]"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isChangingCode}
                className="min-h-[42px] flex-1 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
              >
                {isChangingCode ? 'Menyimpan...' : 'Simpan Kode Baru'}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
