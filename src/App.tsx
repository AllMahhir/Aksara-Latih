import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Clock, X } from 'lucide-react';
import { AdminView } from './components/AdminView';
import { BattleView } from './components/BattleView';
import { ExamRoomView } from './components/ExamRoomView';
import { GuideView } from './components/GuideView';
import { HistoryView, type HistorySectionTab } from './components/HistoryView';
import { InAppNotifications } from './components/InAppNotifications';
import { NameLoginView } from './components/NameLoginView';
import { PracticeStage } from './components/PracticeStage';
import { ReviewView } from './components/ReviewView';
import { SettingsView } from './components/SettingsView';
import { SetupWorkspace } from './components/SetupWorkspace';
import { ShareView } from './components/ShareView';
import { SplashScreen } from './components/SplashScreen';
import { TopBar, type AccentColor, type AppRoute, type ThemeMode } from './components/TopBar';
import { primeBattleMusic } from './utils/battleMusic';
import { loadSoundEnabled, saveSoundEnabled } from './utils/countdownAudio';
import {
  collectUnseenAdminNotifications,
  collectUnseenUserNotifications,
  hasSeenNotificationKey,
  markNotificationKeysSeen,
  type InAppNotification,
  type InAppNotificationDraft,
} from './utils/notifications';
import type {
  AdminDashboardData,
  AiAccessStatusResponse,
  AiUsageStatus,
  BattleHistoryEntry,
  BattleRoomClientView,
  ExamFocusMode,
  FocusExitEvent,
  GeneratedQuiz,
  GenerationProgressState,
  PracticeDraft,
  QuizAnswerValue,
  QuizConfig,
  QuizSessionResult,
  ReceivedSharedPackage,
  SharedQuizPayload,
  SharedSenderMeta,
  StagedExamPackage,
  StudyMode,
  TimeMilestone,
} from './types/quiz';
import { computeConceptStats } from './utils/analytics';
import {
  buildFocusedDrillPackage,
  collectAvoidQuestionSignatures,
  type FocusedDrillMode,
  getQuestionType,
  isAnswerCorrect,
  isQuestionAnswered,
} from './utils/questionHelpers';
import {
  clearBattleParamFromCurrentUrl,
  clearPaketFromCurrentUrl,
  decodeShareInput,
  extractBattleCodeFromCurrentUrl,
  extractShareParamFromCurrentUrl,
  fetchSharedPayloadByCode,
  loadBattleHostRecovery,
  restoreBattleHostRoomOnServer,
  syncSavedSentShortSharesToServer,
} from './utils/sharePackage';
import {
  addStagedExam,
  clearAllBattleHistory,
  clearAllHistory,
  clearPracticeDraft,
  clearUserName,
  createBattleHistoryEntry,
  DAILY_USAGE_STORAGE_KEY,
  deleteBattleHistoryItem,
  deleteHistoryItem,
  deleteReceivedPackage,
  formatReadableDurationId,
  getOrCreateClientId,
  getTodayDateKey,
  loadAdminToken,
  loadBattleHistory,
  loadHistory,
  loadLocalAiUsage,
  loadPracticeDraft,
  loadReceivedPackages,
  loadSavedAiAlias,
  loadStagedExams,
  loadUserName,
  loadWeeklyTarget,
  reconcileAiUsageStatus,
  recordLocalAiGeneration,
  removeStagedExam,
  saveAdminToken,
  saveBattleToHistory,
  savePracticeDraft,
  saveReceivedPackage,
  saveSessionToHistory,
  saveUserName,
  saveWeeklyTarget,
} from './utils/storage';

const DEFAULT_CONFIG: QuizConfig = {
  keyword: '',
  questionCount: 10,
  durationMinutes: 15,
  difficulty: 'menengah',
  languageMode: 'id',
  studyMode: 'ujian',
  allowComplexMcq: false,
  allowTrueFalse: false,
  includeDiagrams: true,
  focusMode: 'santai',
};

const GENERATION_STAGES = [
  'Menganalisis kata kunci dan cakupan sub-konsep...',
  'Menyusun butir soal dan teks stimulus sesuai tingkat kesulitan...',
  'Memverifikasi kunci jawaban dan menulis pembahasan lengkap...',
];

interface TimeAlertState {
  id: string;
  title: string;
  message: string;
  tone: 'warning' | 'danger';
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [userName, setUserName] = useState<string>(() => loadUserName());
  const [route, setRoute] = useState<AppRoute>('setup');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [config, setConfig] = useState<QuizConfig>(DEFAULT_CONFIG);
  const [history, setHistory] = useState<QuizSessionResult[]>(() => loadHistory());
  const [battleHistory, setBattleHistory] = useState<BattleHistoryEntry[]>(() =>
    loadBattleHistory()
  );
  const [historyTab, setHistoryTab] = useState<HistorySectionTab>('solo');
  const [receivedPackages, setReceivedPackages] = useState<ReceivedSharedPackage[]>(() =>
    loadReceivedPackages()
  );
  const [incomingSharedPackage, setIncomingSharedPackage] =
    useState<SharedQuizPayload | null>(null);
  const [incomingSharedError, setIncomingSharedError] = useState<string | null>(null);
  const [shareSelectedSessionId, setShareSelectedSessionId] = useState<string | null>(null);
  const [initialBattleCode, setInitialBattleCode] = useState<string | null>(null);
  const [weeklyTarget, setWeeklyTarget] = useState<number>(() => loadWeeklyTarget());
  const [pendingDraft, setPendingDraft] = useState<PracticeDraft | null>(() =>
    loadPracticeDraft()
  );
  const [stagedExams, setStagedExams] = useState<StagedExamPackage[]>(() =>
    loadStagedExams()
  );
  const [selectedStagedExamId, setSelectedStagedExamId] = useState<string | null>(() => {
    const initial = loadStagedExams();
    return initial[0]?.id || null;
  });
  const stagedExam =
    stagedExams.find((item) => item.id === selectedStagedExamId) || stagedExams[0] || null;

  // Theme & Accent state (persisted in localStorage, synced with pre-hydration script in index.html)
  // Defaults to Dark Mode + Green Accent when no preference has been stored yet.
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('aksara_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [accentColor, setAccentColor] = useState<AccentColor>(() => {
    try {
      return localStorage.getItem('aksara_accent') === 'blue' ? 'blue' : 'green';
    } catch {
      return 'green';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', themeMode === 'dark');
    try {
      localStorage.setItem('aksara_theme', themeMode);
    } catch {
      // Ignore storage errors
    }
  }, [themeMode]);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-accent', accentColor);
    try {
      localStorage.setItem('aksara_accent', accentColor);
    } catch {
      // Ignore storage errors
    }
  }, [accentColor]);

  // Daily AI quiz generation quota (max 5 generation requests/day).
  // Applies only to new AI quiz generation requests, not local practice/retake sessions.
  const [clientId] = useState<string>(() => getOrCreateClientId());
  const [aiGenerationQuota, setAiGenerationQuota] = useState<AiUsageStatus>(() =>
    loadLocalAiUsage()
  );
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => loadSoundEnabled());
  const [adminToken, setAdminTokenState] = useState<string | null>(() => loadAdminToken());
  const [adminDashboard, setAdminDashboard] = useState<AdminDashboardData | null>(null);
  const [isLoadingAdminDashboard, setIsLoadingAdminDashboard] = useState(false);
  const [adminDashboardError, setAdminDashboardError] = useState<string | null>(null);

  const [accessStatus, setAccessStatus] = useState<AiAccessStatusResponse>({
    status: 'none',
    hasSession: false,
    activeGrant: null,
    latestRequest: null,
  });
  const [isLoadingAccess, setIsLoadingAccess] = useState(true);
  const [hasLoadedInitialAccess, setHasLoadedInitialAccess] = useState(false);
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);

  // Generation state
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStageIdx, setGenerationStageIdx] = useState(0);
  const [generationProgress, setGenerationProgress] =
    useState<GenerationProgressState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const notificationTimersRef = useRef<Map<string, number>>(new Map());
  const accessFetchInFlightRef = useRef(false);
  const accessFailureCountRef = useRef(0);
  const adminFetchInFlightRef = useRef(false);
  const adminFailureCountRef = useRef(0);

  const updateAdminToken = useCallback((nextToken: string | null) => {
    const normalized = nextToken && nextToken.trim().length >= 16 ? nextToken.trim() : null;
    saveAdminToken(normalized);
    setAdminTokenState(normalized);
    if (!normalized) {
      setAdminDashboard(null);
      setAdminDashboardError(null);
    }
  }, []);

  const dismissNotification = useCallback((id: string) => {
    const timer = notificationTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      notificationTimersRef.current.delete(id);
    }
    setNotifications((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    const timers = notificationTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const pushNotifications = useCallback(
    (
      drafts: InAppNotificationDraft[],
      options?: { extraSeenKeys?: string[]; bypassSeenCheck?: boolean }
    ) => {
      if (drafts.length === 0) return;
      const seenKeysToMark: string[] = [...(options?.extraSeenKeys || [])];
      const freshItems: InAppNotification[] = [];

      for (const draft of drafts) {
        if (!options?.bypassSeenCheck && hasSeenNotificationKey(draft.dedupKey)) {
          continue;
        }
        seenKeysToMark.push(draft.dedupKey);
        const id = `notif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        freshItems.push({
          ...draft,
          id,
          createdAt: Date.now(),
        });
      }

      if (seenKeysToMark.length > 0) {
        markNotificationKeysSeen(seenKeysToMark);
      }
      if (freshItems.length === 0) return;

      setNotifications((prev) => {
        const existingKeys = new Set(prev.map((item) => item.dedupKey));
        const uniqueIncoming = freshItems.filter((item) => !existingKeys.has(item.dedupKey));
        if (uniqueIncoming.length === 0) return prev;

        for (const item of uniqueIncoming) {
          const timeoutMs = item.durationMs ?? 7000;
          const timer = window.setTimeout(() => {
            dismissNotification(item.id);
          }, timeoutMs);
          notificationTimersRef.current.set(item.id, timer);
        }

        return [...uniqueIncoming, ...prev].slice(0, 5);
      });
    },
    [dismissNotification]
  );

  const buildUsageHeaders = useCallback(() => {
    const localUsage = loadLocalAiUsage();
    return {
      'X-Aksara-Client-Id': clientId,
      'X-Aksara-Date-Key': getTodayDateKey(),
      'X-Aksara-Client-Used': String(localUsage.used),
      'X-Aksara-Tz-Offset': String(new Date().getTimezoneOffset()),
    };
  }, [clientId]);

  const fetchAccessStatus = useCallback(async (options?: { silent?: boolean }) => {
    if (accessFetchInFlightRef.current) return;
    accessFetchInFlightRef.current = true;
    const silent = Boolean(options?.silent);
    if (!silent) {
      setIsLoadingAccess(true);
    }
    try {
      const res = await fetch('/api/access/status', {
        credentials: 'same-origin',
        headers: {
          'X-Requested-With': 'AksaraLatih',
        },
      });
      if (!res.ok) {
        accessFailureCountRef.current = Math.min(5, accessFailureCountRef.current + 1);
        return;
      }
      const data = (await res.json()) as AiAccessStatusResponse;
      if (data && typeof data.status === 'string') {
        accessFailureCountRef.current = 0;
        setAccessStatus(data);
        setHasLoadedInitialAccess(true);
      }
    } catch {
      // Keep current state safely when offline & retry via backoff/online listener
      accessFailureCountRef.current = Math.min(5, accessFailureCountRef.current + 1);
    } finally {
      accessFetchInFlightRef.current = false;
      if (!silent) {
        setIsLoadingAccess(false);
      }
    }
  }, []);

  // Verify persisted admin session on mount and on reconnect
  const verifyAdminSession = useCallback(async () => {
    if (!adminToken) return;
    try {
      const res = await fetch('/api/admin/session', {
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'AksaraLatih',
        },
      });
      if (res.status === 401) {
        updateAdminToken(null);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as {
        authenticated?: boolean;
        upgradedToken?: string;
      };
      if (data?.authenticated && data.upgradedToken && data.upgradedToken !== adminToken) {
        updateAdminToken(data.upgradedToken);
      } else if (data && data.authenticated === false) {
        updateAdminToken(null);
      }
    } catch {
      // Keep persisted token safely when offline
    }
  }, [adminToken, updateAdminToken]);

  const fetchAdminDashboard = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!adminToken || adminFetchInFlightRef.current) return;
      adminFetchInFlightRef.current = true;
      const silent = Boolean(options?.silent);
      if (!silent) {
        setIsLoadingAdminDashboard(true);
        setAdminDashboardError(null);
      }
      try {
        const res = await fetch('/api/admin/dashboard', {
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'X-Requested-With': 'AksaraLatih',
          },
        });
        if (res.status === 401) {
          updateAdminToken(null);
          return;
        }
        const data = (await res.json().catch(() => ({}))) as {
          dashboard?: AdminDashboardData;
          error?: string;
        };
        if (!res.ok || !data.dashboard) {
          adminFailureCountRef.current = Math.min(5, adminFailureCountRef.current + 1);
          if (!silent) {
            setAdminDashboardError(data.error || 'Gagal memuat dashboard admin.');
          }
          return;
        }
        adminFailureCountRef.current = 0;
        setAdminDashboardError(null);
        setAdminDashboard(data.dashboard);
      } catch (err) {
        adminFailureCountRef.current = Math.min(5, adminFailureCountRef.current + 1);
        if (!silent) {
          setAdminDashboardError(
            err instanceof Error ? err.message : 'Gagal memuat data admin.'
          );
        }
      } finally {
        adminFetchInFlightRef.current = false;
        if (!silent) {
          setIsLoadingAdminDashboard(false);
        }
      }
    },
    [adminToken, updateAdminToken]
  );

  // Initial sync + reconnect/visibility/focus recovery for user, admin, and active share/battle codes
  useEffect(() => {
    let lastCodeSyncAt = 0;

    const syncActiveShareAndBattleCodes = async () => {
      const now = Date.now();
      if (now - lastCodeSyncAt < 25_000) return;
      lastCodeSyncAt = now;

      void syncSavedSentShortSharesToServer();

      const pendingBattle = loadBattleHostRecovery();
      if (pendingBattle && pendingBattle.clientId === clientId) {
        try {
          const checkRes = await fetch(`/api/battle/${encodeURIComponent(pendingBattle.code)}`, {
            headers: { 'X-Aksara-Client-Id': clientId },
          });
          if (checkRes.status === 404) {
            await restoreBattleHostRoomOnServer(pendingBattle);
          }
        } catch {
          // Ignore network blip while offline
        }
      }
    };

    void fetchAccessStatus();
    void syncActiveShareAndBattleCodes();
    if (adminToken) {
      void verifyAdminSession();
      void fetchAdminDashboard({ silent: true });
    }

    const handleReconnectOrFocus = () => {
      if (document.visibilityState === 'hidden') return;
      accessFailureCountRef.current = 0;
      adminFailureCountRef.current = 0;
      void fetchAccessStatus({ silent: true });
      void syncActiveShareAndBattleCodes();
      if (adminToken) {
        void verifyAdminSession();
        void fetchAdminDashboard({ silent: true });
      }
    };

    window.addEventListener('focus', handleReconnectOrFocus);
    window.addEventListener('online', handleReconnectOrFocus);
    document.addEventListener('visibilitychange', handleReconnectOrFocus);
    return () => {
      window.removeEventListener('focus', handleReconnectOrFocus);
      window.removeEventListener('online', handleReconnectOrFocus);
      document.removeEventListener('visibilitychange', handleReconnectOrFocus);
    };
  }, [clientId, fetchAccessStatus, adminToken, verifyAdminSession, fetchAdminDashboard]);

  // Adaptive visibility-aware polling with exponential backoff for user AI access status
  useEffect(() => {
    if (adminToken && accessStatus.status !== 'pending') return;
    let cancelled = false;
    let timerId: number | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const baseMs = accessStatus.status === 'pending' ? 5000 : 20000;
      const backoffFactor = Math.pow(2, Math.min(3, accessFailureCountRef.current));
      const delayMs = Math.min(60000, baseMs * backoffFactor);

      timerId = window.setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState !== 'hidden' && navigator.onLine !== false) {
          await fetchAccessStatus({ silent: true });
        }
        scheduleNext();
      }, delayMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [adminToken, accessStatus.status, fetchAccessStatus]);

  // Adaptive visibility-aware polling with exponential backoff for admin dashboard & new-request alerts
  useEffect(() => {
    if (!adminToken) return;
    let cancelled = false;
    let timerId: number | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const baseMs = route === 'admin' ? 10000 : 18000;
      const backoffFactor = Math.pow(2, Math.min(3, adminFailureCountRef.current));
      const delayMs = Math.min(60000, baseMs * backoffFactor);

      timerId = window.setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState !== 'hidden' && navigator.onLine !== false) {
          await fetchAdminDashboard({ silent: true });
        }
        scheduleNext();
      }, delayMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [adminToken, route, fetchAdminDashboard]);

  // Trigger an immediate refresh when entering Admin Dashboard
  useEffect(() => {
    if (adminToken && route === 'admin') {
      void fetchAdminDashboard({ silent: Boolean(adminDashboard) });
    }
  }, [adminToken, route, fetchAdminDashboard]);

  const handleSubmitAccessRequest = useCallback(
    async (alias: string, reason: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/access/request', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'AksaraLatih',
          },
          body: JSON.stringify({ alias, reason }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          accessStatus?: AiAccessStatusResponse;
          error?: string;
        };
        if (data.accessStatus) {
          setAccessStatus(data.accessStatus);
        }
        if (!res.ok) {
          return {
            ok: false,
            error: data.error || 'Gagal mengajukan permintaan akses AI.',
          };
        }
        return { ok: true };
      } catch {
        return {
          ok: false,
          error: 'Gagal menghubungi server saat mengajukan akses AI.',
        };
      }
    },
    []
  );

  // Keep quota synced across browser tabs via localStorage events
  useEffect(() => {
    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === DAILY_USAGE_STORAGE_KEY) {
        setAiGenerationQuota(loadLocalAiUsage());
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Sync authoritative server daily generation quota on mount and when admin login state changes
  useEffect(() => {
    let cancelled = false;
    if (!adminToken) {
      setAiGenerationQuota(loadLocalAiUsage());
    }
    fetch('/api/quiz/usage', {
      headers: {
        ...buildUsageHeaders(),
        ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
      },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((serverQuota: AiUsageStatus | null) => {
        if (!cancelled && serverQuota && typeof serverQuota.limit === 'number') {
          setAiGenerationQuota((prev) => reconcileAiUsageStatus(prev, serverQuota));
        }
      })
      .catch(() => {
        // Keep local cache cleanly when offline
      });
    return () => {
      cancelled = true;
    };
  }, [buildUsageHeaders, adminToken]);

  // Cooldown timer when Google Gemini rate-limits or returns temporary unavailability
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  // Active practice state
  const [draftId, setDraftId] = useState<string>('');
  const [activeQuiz, setActiveQuiz] = useState<GeneratedQuiz | null>(null);
  const [activeConfig, setActiveConfig] = useState<QuizConfig | null>(null);
  const [answers, setAnswers] = useState<Record<number, QuizAnswerValue>>({});
  const [flagged, setFlagged] = useState<number[]>([]);
  const [checkedQuestions, setCheckedQuestions] = useState<number[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [notifiedMilestones, setNotifiedMilestones] = useState<TimeMilestone[]>([]);
  const [activeSharedFrom, setActiveSharedFrom] = useState<SharedSenderMeta | undefined>(
    undefined
  );
  const [activeStagedExamId, setActiveStagedExamId] = useState<string | undefined>(undefined);
  const [timeAlert, setTimeAlert] = useState<TimeAlertState | null>(null);

  // Focus Mode screen-exit tracking state
  const [focusExitCount, setFocusExitCount] = useState(0);
  const [focusExitEvents, setFocusExitEvents] = useState<FocusExitEvent[]>([]);
  const [focusReturnWarning, setFocusReturnWarning] = useState<string | null>(null);

  // Completed session for ReviewView
  const [completedSession, setCompletedSession] = useState<QuizSessionResult | null>(null);

  // True when user is actively inside a Mode Fokus exam session.
  // Used in JS logic to lock sidebar drawer, navigation, settings, and pause control.
  const isFocusLocked =
    route === 'practice' && Boolean(activeQuiz) && activeConfig?.focusMode === 'fokus';

  // Ensure drawer automatically closes whenever Mode Fokus locks the session
  useEffect(() => {
    if (isFocusLocked && isDrawerOpen) {
      setIsDrawerOpen(false);
    }
  }, [isFocusLocked, isDrawerOpen]);

  // Evaluate deduplicated user in-app notifications (approval, rejection, low/empty quota, expiry)
  useEffect(() => {
    if (!hasLoadedInitialAccess || isFocusLocked) return;
    const drafts = collectUnseenUserNotifications({
      accessStatus,
      aiUsage: aiGenerationQuota,
      currentRoute: route,
      isAdminAuthenticated: Boolean(adminToken),
    });
    if (drafts.length > 0) {
      pushNotifications(drafts);
    }
  }, [
    hasLoadedInitialAccess,
    isFocusLocked,
    accessStatus,
    aiGenerationQuota,
    route,
    adminToken,
    pushNotifications,
  ]);

  // Evaluate deduplicated admin notifications whenever new pending AI access requests arrive
  useEffect(() => {
    if (!adminToken || !adminDashboard || isFocusLocked) return;
    const { drafts, keysToMark } = collectUnseenAdminNotifications({
      requests: adminDashboard.requests,
      currentRoute: route,
    });
    if (drafts.length > 0) {
      pushNotifications(drafts, { extraSeenKeys: keysToMark });
    }
  }, [adminToken, adminDashboard, isFocusLocked, route, pushNotifications]);

  const navigateTo = useCallback(
    (target: AppRoute) => {
      if (isFocusLocked && target !== 'practice') {
        return;
      }
      setIsDrawerOpen(false);
      setRoute(target);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [isFocusLocked]
  );

  const handleOpenDrawer = useCallback(() => {
    if (isFocusLocked) return;
    setIsDrawerOpen(true);
  }, [isFocusLocked]);

  // Detect battle room code (?tanding=...) or shared quiz payload (?kode=... or ?paket=...) on initial load
  useEffect(() => {
    const battleCode = extractBattleCodeFromCurrentUrl();
    if (battleCode) {
      setInitialBattleCode(battleCode);
      setRoute('battle');
      clearBattleParamFromCurrentUrl();
      return;
    }

    const { shortCode, paket } = extractShareParamFromCurrentUrl();
    if (!shortCode && !paket) return;

    let cancelled = false;
    const loadFromUrl = async (): Promise<SharedQuizPayload> => {
      if (shortCode) {
        try {
          return await fetchSharedPayloadByCode(shortCode);
        } catch (kodeErr) {
          if (paket) {
            return await decodeShareInput(paket);
          }
          throw kodeErr;
        }
      }
      return decodeShareInput(paket || '');
    };

    loadFromUrl()
      .then((payload) => {
        if (cancelled) return;
        setIncomingSharedError(null);
        setIncomingSharedPackage(payload);
        setReceivedPackages(saveReceivedPackage(payload));
        setRoute('share');
        clearPaketFromCurrentUrl();
      })
      .catch((err) => {
        if (cancelled) return;
        setRoute('share');
        setIncomingSharedError(
          err instanceof Error
            ? err.message
            : 'Kode paket tidak ditemukan atau sudah kedaluwarsa (berlaku 1 hari).'
        );
        clearPaketFromCurrentUrl();
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Cycle informative generation stage text while waiting on Gemini
  useEffect(() => {
    if (!isGenerating) {
      setGenerationStageIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setGenerationStageIdx((prev) =>
        prev < GENERATION_STAGES.length - 1 ? prev + 1 : prev
      );
    }, 2800);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  // Auto-save active practice progress into localStorage (including focus exit logs)
  useEffect(() => {
    if (!activeQuiz || !activeConfig || !draftId) return;

    savePracticeDraft({
      id: draftId,
      savedAt: new Date().toISOString(),
      ...(activeStagedExamId ? { stagedExamId: activeStagedExamId } : {}),
      config: activeConfig,
      quiz: activeQuiz,
      answers,
      flagged,
      checkedQuestions,
      currentIndex,
      remainingSeconds,
      elapsedSeconds,
      notifiedMilestones,
      focusExitCount,
      focusExitEvents,
      ...(activeSharedFrom ? { sharedFrom: activeSharedFrom } : {}),
    });
  }, [
    activeConfig,
    activeQuiz,
    activeSharedFrom,
    activeStagedExamId,
    answers,
    checkedQuestions,
    currentIndex,
    draftId,
    elapsedSeconds,
    flagged,
    focusExitCount,
    focusExitEvents,
    notifiedMilestones,
    remainingSeconds,
  ]);

  // Mode Fokus screen-exit detection (visibilitychange + blur/focus deduplicated + beforeunload)
  const isAwayRef = useRef(false);
  const lastExitTimestampRef = useRef(0);
  const focusExitCountRef = useRef(focusExitCount);
  focusExitCountRef.current = focusExitCount;

  useEffect(() => {
    if (!isFocusLocked) {
      isAwayRef.current = false;
      return;
    }

    const recordExit = (reason: 'visibilitychange' | 'blur') => {
      const now = Date.now();
      // Deduplicate simultaneous visibilitychange + blur fired by browsers/WebViews
      if (isAwayRef.current || now - lastExitTimestampRef.current < 1200) {
        isAwayRef.current = true;
        return;
      }

      isAwayRef.current = true;
      lastExitTimestampRef.current = now;

      const nextCount = focusExitCountRef.current + 1;
      focusExitCountRef.current = nextCount;
      setFocusExitCount(nextCount);
      setFocusExitEvents((prev) => [
        ...prev.slice(-99),
        {
          timestamp: new Date(now).toISOString(),
          reason,
        },
      ]);
    };

    const handleReturnToScreen = () => {
      if (!isAwayRef.current) return;
      if (document.hidden) return;
      isAwayRef.current = false;
      const recordedCount = focusExitCountRef.current;
      setFocusReturnWarning(
        `Terdeteksi berpindah atau keluar dari layar ujian (${recordedCount} kali). Kejadian ini dicatat pada hasil & riwayat tanpa mengurangi nilai maupun membatalkan sesi.`
      );
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        recordExit('visibilitychange');
      } else {
        handleReturnToScreen();
      }
    };

    const handleWindowBlur = () => {
      recordExit('blur');
    };

    const handleWindowFocus = () => {
      handleReturnToScreen();
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      isAwayRef.current = false;
    };
  }, [isFocusLocked]);

  const finishPractice = useCallback(
    (timedOut: boolean) => {
      if (!activeQuiz || !activeConfig) return;

      const totalQuestions = activeQuiz.questions.length;
      let correctCount = 0;
      let incorrectCount = 0;
      let unansweredCount = 0;

      for (const q of activeQuiz.questions) {
        const ans = answers[q.id];
        if (!isQuestionAnswered(q, ans)) {
          unansweredCount += 1;
        } else if (isAnswerCorrect(q, ans)) {
          correctCount += 1;
        } else {
          incorrectCount += 1;
        }
      }

      const score =
        totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
      const conceptStats = computeConceptStats(activeQuiz, answers);
      const sessionFocusMode: ExamFocusMode = activeConfig.focusMode || 'santai';

      const result: QuizSessionResult = {
        id: `session_${Date.now()}`,
        createdAt: new Date().toISOString(),
        config: activeConfig,
        quiz: activeQuiz,
        answers: { ...answers },
        flagged: [...flagged],
        elapsedSeconds,
        timedOut,
        score,
        correctCount,
        incorrectCount,
        unansweredCount,
        totalQuestions,
        conceptStats,
        focusMode: sessionFocusMode,
        focusExitCount: sessionFocusMode === 'fokus' ? focusExitCount : 0,
        focusExitEvents: sessionFocusMode === 'fokus' ? [...focusExitEvents] : [],
        ...(activeSharedFrom ? { sharedFrom: activeSharedFrom } : {}),
      };

      const updatedHistory = saveSessionToHistory(result);
      clearPracticeDraft();
      setPendingDraft(null);
      if (activeStagedExamId) {
        const remainingStaged = removeStagedExam(activeStagedExamId);
        setStagedExams(remainingStaged);
        if (selectedStagedExamId === activeStagedExamId) {
          setSelectedStagedExamId(remainingStaged[0]?.id || null);
        }
      }
      setActiveStagedExamId(undefined);
      setHistory(updatedHistory);
      setCompletedSession(result);
      setActiveQuiz(null);
      setActiveConfig(null);
      setActiveSharedFrom(undefined);
      setDraftId('');
      setIsPaused(false);
      setTimeAlert(null);
      setFocusExitCount(0);
      setFocusExitEvents([]);
      setFocusReturnWarning(null);
      setIsDrawerOpen(false);
      setRoute('review');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [
      activeQuiz,
      activeConfig,
      activeSharedFrom,
      activeStagedExamId,
      answers,
      flagged,
      elapsedSeconds,
      focusExitCount,
      focusExitEvents,
      selectedStagedExamId,
    ]
  );

  // Keep latest finishPractice in a ref for timer auto-submit
  const finishRef = useRef(finishPractice);
  finishRef.current = finishPractice;

  // Countdown / Elapsed Timer while in active practice
  useEffect(() => {
    const effectivelyPaused = isPaused && activeConfig?.focusMode !== 'fokus';
    if (route !== 'practice' || !activeQuiz || !activeConfig || effectivelyPaused) {
      return;
    }

    const hasLimit = activeConfig.durationMinutes > 0;
    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
      if (hasLimit) {
        setRemainingSeconds((prev) => {
          if (prev <= 1) {
            window.clearInterval(interval);
            finishRef.current(true);
            return 0;
          }
          return prev - 1;
        });
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [route, activeQuiz, activeConfig, isPaused]);

  // In-app time milestone warnings (at ~50% and ~10% remaining time, fired once per session)
  useEffect(() => {
    const effectivelyPaused = isPaused && activeConfig?.focusMode !== 'fokus';
    if (route !== 'practice' || !activeQuiz || !activeConfig || effectivelyPaused) {
      return;
    }
    if (activeConfig.durationMinutes <= 0 || remainingSeconds <= 0) {
      return;
    }

    const totalInitialSeconds = activeConfig.durationMinutes * 60;
    const halfThreshold = Math.round(totalInitialSeconds * 0.5);
    const tenPercentThreshold = Math.max(5, Math.round(totalInitialSeconds * 0.1));

    if (
      remainingSeconds <= tenPercentThreshold &&
      !notifiedMilestones.includes('10')
    ) {
      setNotifiedMilestones((prev) => {
        const next = new Set<TimeMilestone>(prev);
        next.add('50');
        next.add('10');
        return Array.from(next);
      });
      setTimeAlert({
        id: `alert_10_${Date.now()}`,
        title: 'Sisa Waktu Tinggal 10%',
        message: `Waktu tersisa ${formatReadableDurationId(
          remainingSeconds
        )}. Segera periksa kembali jawaban Anda.`,
        tone: 'danger',
      });
      return;
    }

    if (
      remainingSeconds <= halfThreshold &&
      remainingSeconds > tenPercentThreshold &&
      !notifiedMilestones.includes('50')
    ) {
      setNotifiedMilestones((prev) =>
        prev.includes('50') ? prev : [...prev, '50']
      );
      setTimeAlert({
        id: `alert_50_${Date.now()}`,
        title: 'Setengah Waktu Telah Berlalu',
        message: `Sisa waktu tinggal ${formatReadableDurationId(
          remainingSeconds
        )} dari durasi ${activeConfig.durationMinutes} menit.`,
        tone: 'warning',
      });
    }
  }, [
    activeConfig,
    activeQuiz,
    isPaused,
    notifiedMilestones,
    remainingSeconds,
    route,
  ]);

  // Auto-dismiss non-blocking time alert after 9 seconds
  useEffect(() => {
    if (!timeAlert) return;
    const timer = window.setTimeout(() => {
      setTimeAlert(null);
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [timeAlert]);

  // Starts a local practice session from a prepared quiz in Ruang Ujian.
  // Practice sessions (new, shared, resumed, or retaken from History/Review) are unlimited
  // and never count against the 5/day AI generation request limit.
  const startPracticeSession = (
    quiz: GeneratedQuiz,
    sessionConfig: QuizConfig,
    sharedFrom?: SharedSenderMeta,
    stagedId?: string
  ) => {
    primeBattleMusic();
    clearPracticeDraft();
    setPendingDraft(null);
    setDraftId(`draft_${Date.now()}`);
    setActiveStagedExamId(stagedId);
    setActiveQuiz(quiz);
    setActiveConfig({
      ...sessionConfig,
      focusMode: sessionConfig.focusMode || 'santai',
    });
    setActiveSharedFrom(sharedFrom);
    setAnswers({});
    setFlagged([]);
    setCheckedQuestions([]);
    setCurrentIndex(0);
    setElapsedSeconds(0);
    setRemainingSeconds(
      sessionConfig.durationMinutes > 0 ? sessionConfig.durationMinutes * 60 : 0
    );
    setNotifiedMilestones([]);
    setTimeAlert(null);
    setIsPaused(false);
    setFocusExitCount(0);
    setFocusExitEvents([]);
    setFocusReturnWarning(null);
    setIsDrawerOpen(false);
    setRoute('practice');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Stage any quiz (generated, shared, or retake) in Ruang Ujian so Mode Santai / Mode Fokus
  // is explicitly selected before the exam starts, while keeping unworked packages safely stored.
  const stageExamPackage = (
    quiz: GeneratedQuiz,
    packageConfig: QuizConfig,
    sharedFrom?: SharedSenderMeta,
    source: 'generated' | 'shared' | 'retake' = 'generated'
  ) => {
    if (isFocusLocked) return;
    const { items, added } = addStagedExam({
      quiz,
      config: packageConfig,
      sharedFrom,
      source,
    });
    setStagedExams(items);
    setSelectedStagedExamId(added.id);
    setIsDrawerOpen(false);
    setRoute('exam-room');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleRemoveStagedExam = (id: string) => {
    const next = removeStagedExam(id);
    setStagedExams(next);
    if (selectedStagedExamId === id) {
      setSelectedStagedExamId(next[0]?.id || null);
    }
  };

  const handleStartExamWithMode = (
    quiz: GeneratedQuiz,
    baseConfig: QuizConfig,
    focusMode: ExamFocusMode,
    studyMode: StudyMode,
    sharedFrom?: SharedSenderMeta
  ) => {
    const finalConfig: QuizConfig = {
      ...baseConfig,
      focusMode,
      studyMode,
    };
    startPracticeSession(quiz, finalConfig, sharedFrom, stagedExam?.id);
  };

  const handleExitFocusSession = () => {
    // Draft stays saved in localStorage via auto-save effect so progress & answers remain safe
    setPendingDraft(loadPracticeDraft());
    setActiveStagedExamId(undefined);
    setActiveQuiz(null);
    setActiveConfig(null);
    setActiveSharedFrom(undefined);
    setDraftId('');
    setIsPaused(false);
    setTimeAlert(null);
    setFocusExitCount(0);
    setFocusExitEvents([]);
    setFocusReturnWarning(null);
    setIsDrawerOpen(false);
    setRoute('exam-room');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleResumeDraft = () => {
    if (!pendingDraft || isFocusLocked) return;
    primeBattleMusic();
    setDraftId(pendingDraft.id);
    setActiveStagedExamId(pendingDraft.stagedExamId);
    setActiveQuiz(pendingDraft.quiz);
    setActiveConfig({
      ...pendingDraft.config,
      focusMode: pendingDraft.config.focusMode || 'santai',
    });
    setActiveSharedFrom(pendingDraft.sharedFrom);
    setAnswers(pendingDraft.answers || {});
    setFlagged(pendingDraft.flagged || []);
    setCheckedQuestions(pendingDraft.checkedQuestions || []);
    setCurrentIndex(
      Math.min(
        Math.max(0, pendingDraft.currentIndex || 0),
        Math.max(0, pendingDraft.quiz.questions.length - 1)
      )
    );
    setRemainingSeconds(pendingDraft.remainingSeconds || 0);
    setElapsedSeconds(pendingDraft.elapsedSeconds || 0);
    setNotifiedMilestones(pendingDraft.notifiedMilestones || []);
    setFocusExitCount(pendingDraft.focusExitCount || 0);
    setFocusExitEvents(pendingDraft.focusExitEvents || []);
    setFocusReturnWarning(null);
    setTimeAlert(null);
    setIsPaused(false);
    setPendingDraft(null);
    setIsDrawerOpen(false);
    setRoute('practice');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDiscardDraft = () => {
    clearPracticeDraft();
    setPendingDraft(null);
  };

  // Sends one AI quiz generation request (counts 1 toward the 5/day generation limit & admin package quota unless logged in as admin).
  const handleStartGeneration = async (nextConfig: QuizConfig, blueprintFiles: File[]) => {
    if (isGenerating) return;
    const isAdminBypass = Boolean(adminToken);
    if (!isAdminBypass && accessStatus.status !== 'active') {
      void fetchAccessStatus();
      setErrorMessage(
        'Akses AI Anda belum aktif atau sudah berakhir. Ajukan permintaan akses terlebih dahulu.'
      );
      return;
    }
    if (cooldownSeconds > 0) {
      setErrorMessage(
        `Mohon tunggu ${cooldownSeconds} detik sebelum membuat soal AI kembali.`
      );
      return;
    }
    if (!isAdminBypass) {
      const latestLocalQuota = loadLocalAiUsage();
      const effectiveQuota =
        latestLocalQuota.used > aiGenerationQuota.used &&
        latestLocalQuota.dateKey === aiGenerationQuota.dateKey
          ? latestLocalQuota
          : aiGenerationQuota;
      if (effectiveQuota.remaining <= 0) {
        setAiGenerationQuota(effectiveQuota);
        setErrorMessage(
          `Batas harian ${effectiveQuota.limit} kali pembuatan soal AI telah tercapai. Anda tetap dapat mengulang sesi latihan di tab Riwayat tanpa memakai kuota AI.`
        );
        return;
      }
    }

    const isExtendedRange =
      nextConfig.questionCount >= 40 && nextConfig.questionCount <= 50;
    const normalizedConfig: QuizConfig = {
      ...nextConfig,
      allowComplexMcq: isExtendedRange ? Boolean(nextConfig.allowComplexMcq) : false,
      allowTrueFalse: isExtendedRange ? Boolean(nextConfig.allowTrueFalse) : false,
    };

    const genNonce =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `gen_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    setConfig(normalizedConfig);
    setErrorMessage(null);
    setIsGenerating(true);
    setGenerationProgress({
      jobId: genNonce,
      step: 'queued',
      percent: 6,
      label: 'Mengirim materi ke server...',
      updatedAt: Date.now(),
    });

    const abortController = new AbortController();
    const timeoutId = window.setTimeout(() => abortController.abort(), 300_000);

    let progressEventSource: EventSource | null = null;
    let progressPollTimer: number | null = null;
    let progressWatchdogTimer: number | null = null;
    let progressClosed = false;
    let asyncAccepted = false;
    let consecutiveMissingPolls = 0;
    let terminalProgressStep: 'completed' | 'error' | null = null;
    let resolveProgressDone: ((step: 'completed' | 'error') => void) | null = null;
    let rejectProgressDone: ((err: Error) => void) | null = null;

    const cleanupProgressStream = () => {
      progressClosed = true;
      if (progressEventSource) {
        try {
          progressEventSource.close();
        } catch {
          // Ignore close error
        }
        progressEventSource = null;
      }
      if (progressPollTimer !== null) {
        window.clearInterval(progressPollTimer);
        progressPollTimer = null;
      }
      if (progressWatchdogTimer !== null) {
        window.clearTimeout(progressWatchdogTimer);
        progressWatchdogTimer = null;
      }
    };

    const handleProgressUpdate = (next: GenerationProgressState) => {
      if (progressClosed || !next || typeof next.percent !== 'number') return;
      consecutiveMissingPolls = 0;
      setGenerationProgress((prev) =>
        !prev || next.updatedAt >= prev.updatedAt || next.percent >= prev.percent
          ? next
          : prev
      );
      if (next.step === 'completed' || next.step === 'error') {
        terminalProgressStep = next.step;
        cleanupProgressStream();
        if (resolveProgressDone) {
          const done = resolveProgressDone;
          resolveProgressDone = null;
          rejectProgressDone = null;
          done(next.step);
        }
      }
    };

    const startProgressPolling = () => {
      if (progressClosed || progressPollTimer !== null) return;
      const runPoll = async () => {
        if (progressClosed) return;
        const pollUrl = `/api/quiz/generate/progress/${encodeURIComponent(genNonce)}?clientId=${encodeURIComponent(clientId)}&mode=poll${asyncAccepted ? '&afterAccept=1' : ''}`;
        try {
          const res = await fetch(pollUrl, {
            credentials: 'same-origin',
            headers: {
              'X-Aksara-Client-Id': clientId,
            },
          });
          if (res.status === 404 && asyncAccepted) {
            consecutiveMissingPolls += 1;
            if (consecutiveMissingPolls >= 3) {
              cleanupProgressStream();
              if (rejectProgressDone) {
                const rejectFn = rejectProgressDone;
                resolveProgressDone = null;
                rejectProgressDone = null;
                rejectFn(
                  new Error(
                    'Sesi pemrosesan di server terputus saat penyusunan berlangsung. Silakan tekan Lanjut ke Ujian lagi.'
                  )
                );
              }
            }
            return;
          }
          if (!res.ok || progressClosed) return;
          const next = (await res.json()) as GenerationProgressState;
          handleProgressUpdate(next);
        } catch {
          // Ignore transient poll errors on mobile networks
        }
      };
      void runPoll();
      progressPollTimer = window.setInterval(() => {
        void runPoll();
      }, 1100);
    };

    const resetProgressWatchdog = () => {
      if (progressWatchdogTimer !== null) {
        window.clearTimeout(progressWatchdogTimer);
      }
      if (progressClosed) return;
      progressWatchdogTimer = window.setTimeout(() => {
        if (!progressClosed) {
          startProgressPolling();
        }
      }, 15_000);
    };

    if (typeof EventSource === 'function') {
      try {
        const sseUrl = `/api/quiz/generate/progress/${encodeURIComponent(genNonce)}?clientId=${encodeURIComponent(clientId)}`;
        progressEventSource = new EventSource(sseUrl);
        resetProgressWatchdog();
        progressEventSource.onmessage = (evt) => {
          if (progressClosed) return;
          resetProgressWatchdog();
          try {
            const parsed = JSON.parse(evt.data) as GenerationProgressState;
            handleProgressUpdate(parsed);
          } catch {
            // Ignore malformed SSE payload
          }
        };
        progressEventSource.onerror = () => {
          if (progressEventSource) {
            try {
              progressEventSource.close();
            } catch {
              // Ignore
            }
            progressEventSource = null;
          }
          startProgressPolling();
        };
      } catch {
        startProgressPolling();
      }
    } else {
      startProgressPolling();
    }

    const waitForTerminalProgress = () =>
      new Promise<'completed' | 'error'>((resolve, reject) => {
        if (terminalProgressStep) {
          resolve(terminalProgressStep);
          return;
        }
        if (abortController.signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        startProgressPolling();
        resolveProgressDone = resolve;
        rejectProgressDone = reject;
        const onAbort = () => {
          resolveProgressDone = null;
          rejectProgressDone = null;
          reject(new DOMException('Aborted', 'AbortError'));
        };
        abortController.signal.addEventListener('abort', onAbort, { once: true });
      });

    try {
      const avoidSignatures = collectAvoidQuestionSignatures(
        {
          ...normalizedConfig,
          blueprintFileNames: blueprintFiles.map((f) => f.name),
        },
        history,
        stagedExams,
        45
      );

      const formData = new FormData();
      formData.append('jobId', genNonce);
      formData.append('asyncMode', '1');
      formData.append('variationSeed', genNonce);
      if (avoidSignatures.length > 0) {
        formData.append('avoidQuestions', JSON.stringify(avoidSignatures));
      }
      formData.append('keyword', normalizedConfig.keyword);
      formData.append('questionCount', String(normalizedConfig.questionCount));
      formData.append('difficulty', normalizedConfig.difficulty);
      formData.append('languageMode', normalizedConfig.languageMode);
      formData.append('allowComplexMcq', String(Boolean(normalizedConfig.allowComplexMcq)));
      formData.append('allowTrueFalse', String(Boolean(normalizedConfig.allowTrueFalse)));
      formData.append('includeDiagrams', String(Boolean(normalizedConfig.includeDiagrams !== false)));
      if (normalizedConfig.blueprintText) {
        formData.append('blueprintText', normalizedConfig.blueprintText);
      }
      for (const file of blueprintFiles) {
        formData.append('files', file);
      }

      const sendInitialPost = () =>
        fetch('/api/quiz/generate', {
          method: 'POST',
          credentials: 'same-origin',
          signal: abortController.signal,
          headers: {
            ...buildUsageHeaders(),
            'X-Requested-With': 'AksaraLatih',
            'X-Aksara-Gen-Nonce': genNonce,
            'X-Aksara-Async': '1',
            ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
          },
          body: formData,
        });

      let initialResponse: Response;
      try {
        initialResponse = await sendInitialPost();
      } catch (postErr) {
        const postMsg = postErr instanceof Error ? postErr.message : '';
        const isTransientNetworkPostErr =
          !(postErr instanceof DOMException && postErr.name === 'AbortError') &&
          /failed to fetch|networkerror|load failed|network request failed/i.test(postMsg);
        if (!isTransientNetworkPostErr) {
          throw postErr;
        }
        await new Promise((r) => window.setTimeout(r, 1200));
        initialResponse = await sendInitialPost();
      }

      const initialRawText = await initialResponse.text();
      let initialData: Record<string, unknown> = {};
      try {
        initialData = initialRawText
          ? (JSON.parse(initialRawText) as Record<string, unknown>)
          : {};
      } catch {
        // Non-JSON response (e.g., proxy 413/502/504)
      }

      let finalResponse = initialResponse;
      let data: Record<string, unknown> = initialData;

      if (
        initialResponse.status === 202 ||
        (initialResponse.ok && initialData.accepted === true)
      ) {
        asyncAccepted = true;
        await waitForTerminalProgress();

        const resultUrl = `/api/quiz/generate/result/${encodeURIComponent(genNonce)}?clientId=${encodeURIComponent(clientId)}`;
        let fetchedResult = false;
        for (let attempt = 0; attempt < 10; attempt++) {
          if (abortController.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          try {
            const res = await fetch(resultUrl, {
              method: 'GET',
              credentials: 'same-origin',
              signal: abortController.signal,
              headers: {
                ...buildUsageHeaders(),
                ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
              },
            });
            const txt = await res.text();
            let parsed: Record<string, unknown> = {};
            try {
              parsed = txt ? (JSON.parse(txt) as Record<string, unknown>) : {};
            } catch {
              // Non-JSON
            }
            if (res.status === 202 && parsed.pending) {
              await new Promise((r) => window.setTimeout(r, 750));
              continue;
            }
            finalResponse = res;
            data = parsed;
            fetchedResult = true;
            break;
          } catch (resultErr) {
            if (resultErr instanceof DOMException && resultErr.name === 'AbortError') {
              throw resultErr;
            }
            if (attempt === 9) {
              throw resultErr;
            }
            await new Promise((r) => window.setTimeout(r, 800 * Math.min(4, attempt + 1)));
          }
        }
        if (!fetchedResult) {
          throw new Error(
            'Hasil paket soal belum siap diambil dari server. Silakan coba lagi.'
          );
        }
      }

      if (data.accessStatus && typeof data.accessStatus === 'object') {
        const serverAccess = data.accessStatus as AiAccessStatusResponse;
        if (typeof serverAccess.status === 'string') {
          setAccessStatus(serverAccess);
        }
      }

      let syncedUsageFromServer = false;
      if (data.usage && typeof data.usage === 'object') {
        const serverUsage = data.usage as AiUsageStatus;
        if (typeof serverUsage.limit === 'number') {
          setAiGenerationQuota((prev) => reconcileAiUsageStatus(prev, serverUsage));
          syncedUsageFromServer = true;
        }
      }

      if (typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0) {
        setCooldownSeconds(Math.ceil(data.retryAfterSeconds));
      }

      if (!finalResponse.ok) {
        if (
          finalResponse.status === 403 &&
          adminToken &&
          typeof data.code === 'string' &&
          data.code.startsWith('AI_ACCESS_')
        ) {
          updateAdminToken(null);
        }
        if (finalResponse.status === 413) {
          throw new Error(
            'Ukuran file kisi-kisi terlalu besar untuk dikirim ke server. Coba perkecil ukuran file atau tempel teks kisi-kisinya.'
          );
        }
        throw new Error(
          typeof data.error === 'string' && data.error
            ? data.error
            : `Server mengembalikan status ${finalResponse.status}. Silakan coba beberapa saat lagi.`
        );
      }

      if (!Array.isArray(data.questions)) {
        throw new Error('Respons server tidak memuat daftar soal yang valid.');
      }

      // Ensure each completed non-admin AI generation request increments the 5/day quota locally if server usage was omitted
      if (!isAdminBypass && !syncedUsageFromServer) {
        setAiGenerationQuota((prev) => recordLocalAiGeneration(prev));
      }

      const generatedQuiz = data as unknown as GeneratedQuiz;
      stageExamPackage(generatedQuiz, normalizedConfig, undefined, 'generated');
      pushNotifications(
        [
          {
            dedupKey: `gen_success:${genNonce}`,
            tone: 'success',
            title: 'Paket Soal Berhasil Dibuat',
            message: `"${generatedQuiz.title}" (${generatedQuiz.questions.length} soal) siap dikerjakan di Ruang Ujian.`,
            durationMs: 6500,
          },
        ],
        { bypassSeenCheck: true }
      );
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const rawErrMsg = err instanceof Error ? err.message : '';
      const isNetworkFetchError =
        /failed to fetch|networkerror|load failed|network request failed/i.test(rawErrMsg);
      const msg = isAbort
        ? 'Pembuatan paket soal melebihi batas waktu koneksi. Coba kurangi jumlah soal atau ringkas ukuran lampiran.'
        : isNetworkFetchError
          ? 'Koneksi ke server terputus saat mengunggah materi atau mengambil hasil soal. Pastikan internet stabil, matikan sementara VPN/AdBlock jika aktif, atau muat ulang halaman lalu coba lagi.'
          : rawErrMsg || 'Gagal menghubungi server pembuat soal.';
      setErrorMessage(msg);
      pushNotifications(
        [
          {
            dedupKey: `gen_error:${genNonce}`,
            tone: 'danger',
            title: 'Gagal Membuat Paket Soal',
            message: msg,
            durationMs: 8500,
          },
        ],
        { bypassSeenCheck: true }
      );
    } finally {
      cleanupProgressStream();
      window.clearTimeout(timeoutId);
      setIsGenerating(false);
      setGenerationProgress(null);
    }
  };

  const handleStartFocusedDrill = (session: QuizSessionResult, mode: FocusedDrillMode) => {
    const drill = buildFocusedDrillPackage(session, mode);
    if (!drill) return;
    stageExamPackage(drill.quiz, drill.config, undefined, 'retake');
  };

  const handleSelectAnswer = (questionId: number, optionIndex: number) => {
    const targetQuestion = activeQuiz?.questions.find((q) => q.id === questionId);
    const qType = targetQuestion ? getQuestionType(targetQuestion) : 'pg_tunggal';

    if (qType === 'pg_kompleks') {
      setAnswers((prev) => {
        const existing = prev[questionId];
        const currentList = Array.isArray(existing) ? existing : [];
        const nextList = currentList.includes(optionIndex)
          ? currentList.filter((idx) => idx !== optionIndex)
          : [...currentList, optionIndex].sort((a, b) => a - b);
        return {
          ...prev,
          [questionId]: nextList.length > 0 ? nextList : null,
        };
      });
      return;
    }

    setAnswers((prev) => ({ ...prev, [questionId]: optionIndex }));

    if (activeConfig?.studyMode === 'belajar') {
      setCheckedQuestions((prev) =>
        prev.includes(questionId) ? prev : [...prev, questionId]
      );
    }
  };

  const handleToggleFlag = (questionId: number) => {
    setFlagged((prev) =>
      prev.includes(questionId)
        ? prev.filter((id) => id !== questionId)
        : [...prev, questionId]
    );
  };

  const handleCheckQuestion = (questionId: number) => {
    setCheckedQuestions((prev) =>
      prev.includes(questionId) ? prev : [...prev, questionId]
    );
  };

  const handleTogglePause = () => {
    // JS enforcement: Pause button is locked during Mode Fokus
    if (activeConfig?.focusMode === 'fokus') {
      return;
    }
    setIsPaused((prev) => !prev);
  };

  const handlePrimaryTopBarAction = () => {
    if (isFocusLocked) return;
    if (activeQuiz && route !== 'practice') {
      navigateTo('practice');
      return;
    }
    navigateTo('setup');
  };

  const handleChangeWeeklyTarget = (nextTarget: number) => {
    const saved = saveWeeklyTarget(nextTarget);
    setWeeklyTarget(saved);
  };

  const handleBattleFinished = useCallback(
    (finishedRoom: BattleRoomClientView) => {
      const entry = createBattleHistoryEntry(finishedRoom, clientId);
      if (!entry) return;
      setBattleHistory(saveBattleToHistory(entry));
    },
    [clientId]
  );

  const buildBattleEntryConfig = (entry: BattleHistoryEntry): QuizConfig => ({
    ...DEFAULT_CONFIG,
    ...(entry.config || {}),
    keyword: entry.config?.keyword || entry.title,
    questionCount: entry.quiz.questions.length,
    durationMinutes: entry.durationMinutes,
    difficulty: entry.difficulty,
  });

  const handleCompleteSplash = useCallback(() => {
    setShowSplash(false);
  }, []);

  const handleLoginWithName = useCallback((name: string) => {
    const saved = saveUserName(name);
    if (saved) {
      setUserName(saved);
    }
  }, []);

  const handleUpdateUserName = useCallback((nextName: string) => {
    const saved = saveUserName(nextName);
    if (saved) {
      setUserName(saved);
    }
  }, []);

  const handleLogoutUserName = useCallback(() => {
    clearUserName();
    setUserName('');
    setIsDrawerOpen(false);
    setRoute('setup');
  }, []);

  if (!userName) {
    return (
      <>
        {showSplash && <SplashScreen onComplete={handleCompleteSplash} />}
        <NameLoginView initialName={loadSavedAiAlias()} onLogin={handleLoginWithName} />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors">
      {showSplash && <SplashScreen onComplete={handleCompleteSplash} />}
      <TopBar
        currentRoute={route}
        userName={userName}
        isDrawerOpen={isDrawerOpen}
        isFocusLocked={isFocusLocked}
        hasActivePractice={Boolean(activeQuiz)}
        hasStagedExam={Boolean(stagedExam)}
        stagedExamCount={stagedExams.length}
        historyCount={history.length + battleHistory.length}
        isAdminAuthenticated={Boolean(adminToken)}
        adminPendingCount={adminDashboard?.summary.pendingCount ?? 0}
        onOpenDrawer={handleOpenDrawer}
        onCloseDrawer={() => setIsDrawerOpen(false)}
        onNavigate={navigateTo}
        onPrimaryAction={handlePrimaryTopBarAction}
      />

      {/* Non-blocking In-App Time Notification Toast (50% & 10% Remaining Time) */}
      {timeAlert && route === 'practice' && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 right-4 left-4 sm:left-auto sm:top-20 sm:right-6 sm:w-96 z-40 no-print"
        >
          <div
            className={`flex items-start gap-3 rounded-xl border p-3.5 shadow-lg backdrop-blur-md transition-all ${
              timeAlert.tone === 'danger'
                ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]'
                : 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]'
            }`}
          >
            {timeAlert.tone === 'danger' ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold sm:text-sm">{timeAlert.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-primary)]">
                {timeAlert.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTimeAlert(null)}
              aria-label="Tutup peringatan waktu"
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {!isFocusLocked && (
        <InAppNotifications
          notifications={notifications}
          hasTimeAlertOffset={Boolean(timeAlert && route === 'practice')}
          onDismiss={dismissNotification}
          onActionNavigate={(targetRoute, notificationId) => {
            dismissNotification(notificationId);
            navigateTo(targetRoute);
          }}
        />
      )}

      <div className="flex-1">
        {route === 'setup' && (
          <SetupWorkspace
            initialConfig={config}
            userName={userName}
            pendingDraft={!activeQuiz ? pendingDraft : null}
            stagedExamsCount={stagedExams.length}
            aiUsage={aiGenerationQuota}
            accessStatus={accessStatus}
            isLoadingAccess={isLoadingAccess}
            isAdminAuthenticated={Boolean(adminToken)}
            soundEnabled={soundEnabled}
            cooldownSeconds={cooldownSeconds}
            isGenerating={isGenerating}
            generationStage={GENERATION_STAGES[generationStageIdx]}
            generationProgress={generationProgress}
            errorMessage={errorMessage}
            onStartGeneration={handleStartGeneration}
            onSubmitAccessRequest={handleSubmitAccessRequest}
            onRefreshAccess={() => {
              void fetchAccessStatus();
            }}
            onResumeDraft={handleResumeDraft}
            onDiscardDraft={handleDiscardDraft}
            onGoToExamRoom={() => navigateTo('exam-room')}
            onClearError={() => setErrorMessage(null)}
          />
        )}

        {route === 'exam-room' && (
          <ExamRoomView
            stagedExam={stagedExam}
            stagedExams={stagedExams}
            activeQuiz={activeQuiz}
            activeConfig={activeConfig}
            pendingDraft={!activeQuiz ? pendingDraft : null}
            soundEnabled={soundEnabled}
            onStartExamWithMode={handleStartExamWithMode}
            onSelectStagedExam={setSelectedStagedExamId}
            onRemoveStagedExam={handleRemoveStagedExam}
            onResumeActiveSession={() => navigateTo('practice')}
            onResumePendingDraft={handleResumeDraft}
            onGoToSetup={() => navigateTo('setup')}
            onGoToHistory={() => navigateTo('history')}
            onGoToShare={() => navigateTo('share')}
            onShareStagedQuiz={() => {
              setShareSelectedSessionId('__staged__');
              navigateTo('share');
            }}
            onBattleStagedQuiz={() => navigateTo('battle')}
          />
        )}

        {route === 'share' && (
          <ShareView
            defaultUserName={userName}
            history={history}
            stagedExam={stagedExam}
            receivedPackages={receivedPackages}
            initialIncomingPackage={incomingSharedPackage}
            initialIncomingError={incomingSharedError}
            preselectedSessionId={shareSelectedSessionId}
            onStartSharedQuiz={(payload) => {
              setReceivedPackages(saveReceivedPackage(payload));
              stageExamPackage(payload.quiz, payload.config, payload.sender, 'shared');
            }}
            onSaveReceivedPackage={(payload) =>
              setReceivedPackages(saveReceivedPackage(payload))
            }
            onDeleteReceivedPackage={(id) =>
              setReceivedPackages(deleteReceivedPackage(id))
            }
            onCreateNew={() => navigateTo('setup')}
          />
        )}

        {route === 'battle' && (
          <BattleView
            clientId={clientId}
            defaultUserName={userName}
            stagedExam={stagedExam}
            history={history}
            receivedPackages={receivedPackages}
            battleHistoryCount={battleHistory.length}
            initialBattleCode={initialBattleCode}
            soundEnabled={soundEnabled}
            onClearInitialBattleCode={() => setInitialBattleCode(null)}
            onBattleFinished={handleBattleFinished}
            onOpenBattleHistory={() => {
              setHistoryTab('battle');
              navigateTo('history');
            }}
            onCreateNewQuiz={() => navigateTo('setup')}
          />
        )}

        {route === 'practice' && activeQuiz && activeConfig && (
          <PracticeStage
            config={activeConfig}
            quiz={activeQuiz}
            answers={answers}
            flagged={flagged}
            checkedQuestions={checkedQuestions}
            currentIndex={currentIndex}
            remainingSeconds={remainingSeconds}
            elapsedSeconds={elapsedSeconds}
            isPaused={isPaused && activeConfig.focusMode !== 'fokus'}
            focusExitCount={focusExitCount}
            focusReturnWarning={focusReturnWarning}
            onDismissFocusWarning={() => setFocusReturnWarning(null)}
            onChangeIndex={setCurrentIndex}
            onSelectAnswer={handleSelectAnswer}
            onToggleFlag={handleToggleFlag}
            onCheckQuestion={handleCheckQuestion}
            onTogglePause={handleTogglePause}
            onExitSession={handleExitFocusSession}
            onFinish={finishPractice}
          />
        )}

        {route === 'review' && completedSession && (
          <ReviewView
            session={completedSession}
            onRetakeSameQuiz={() =>
              stageExamPackage(
                completedSession.quiz,
                completedSession.config,
                completedSession.sharedFrom,
                'retake'
              )
            }
            onPracticeWrongOnly={() => handleStartFocusedDrill(completedSession, 'incorrect')}
            onPracticeFlaggedOnly={() => handleStartFocusedDrill(completedSession, 'flagged')}
            onShareQuiz={() => {
              setShareSelectedSessionId(completedSession.id);
              navigateTo('share');
            }}
            onCreateNewQuiz={() => navigateTo('setup')}
          />
        )}

        {route === 'history' && (
          <HistoryView
            activeTab={historyTab}
            onChangeTab={setHistoryTab}
            history={history}
            battleHistory={battleHistory}
            weeklyTarget={weeklyTarget}
            onChangeWeeklyTarget={handleChangeWeeklyTarget}
            onOpenReview={(session) => {
              setCompletedSession(session);
              navigateTo('review');
            }}
            onRetakeSession={(session) =>
              stageExamPackage(session.quiz, session.config, session.sharedFrom, 'retake')
            }
            onRetakeIncorrectSession={(session) => handleStartFocusedDrill(session, 'incorrect')}
            onShareSession={(session) => {
              setShareSelectedSessionId(session.id);
              navigateTo('share');
            }}
            onDeleteSession={(id) => setHistory(deleteHistoryItem(id))}
            onClearAll={() => setHistory(clearAllHistory())}
            onRetakeBattleSolo={(entry) =>
              stageExamPackage(entry.quiz, buildBattleEntryConfig(entry), undefined, 'retake')
            }
            onRematchBattle={(entry) => {
              const { items, added } = addStagedExam({
                quiz: entry.quiz,
                config: buildBattleEntryConfig(entry),
                source: 'retake',
              });
              setStagedExams(items);
              setSelectedStagedExamId(added.id);
              navigateTo('battle');
            }}
            onDeleteBattle={(id) => setBattleHistory(deleteBattleHistoryItem(id))}
            onClearAllBattle={() => setBattleHistory(clearAllBattleHistory())}
            onCreateNew={() => navigateTo('setup')}
            onGoToBattle={() => navigateTo('battle')}
          />
        )}

        {route === 'guide' && (
          <GuideView
            onApplyExampleKeyword={(exampleKeyword) => {
              setConfig((prev) => ({ ...prev, keyword: exampleKeyword }));
              navigateTo('setup');
            }}
          />
        )}

        {route === 'settings' && (
          <SettingsView
            userName={userName}
            themeMode={themeMode}
            accentColor={accentColor}
            soundEnabled={soundEnabled}
            onUpdateUserName={handleUpdateUserName}
            onLogoutUserName={handleLogoutUserName}
            onChangeTheme={setThemeMode}
            onChangeAccent={setAccentColor}
            onChangeSoundEnabled={(enabled) => setSoundEnabled(saveSoundEnabled(enabled))}
          />
        )}

        {route === 'admin' && (
          <AdminView
            adminToken={adminToken}
            dashboard={adminDashboard}
            isLoadingDashboard={isLoadingAdminDashboard}
            dashboardError={adminDashboardError}
            onSetAdminToken={updateAdminToken}
            onRefreshDashboard={() => fetchAdminDashboard({ silent: false })}
            onUpdateDashboard={setAdminDashboard}
            onClearDashboardError={() => setAdminDashboardError(null)}
            onAccessMutated={() => {
              void fetchAccessStatus({ silent: true });
            }}
          />
        )}
      </div>

      {route !== 'practice' && (
        <footer
          className={`border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] pt-5 no-print ${
            route === 'setup' || route === 'exam-room' ? 'pb-24 lg:pb-5' : 'pb-safe sm:pb-5'
          }`}
        >
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 text-center text-xs text-[var(--text-muted)] sm:flex-row sm:px-6 sm:text-left">
            <span>Aksara Latih · Pembelajaran Terstruktur Berbasis AI</span>
            <span>Kunci jawaban dan pembahasan lengkap tersedia di setiap akhir sesi</span>
          </div>
        </footer>
      )}
    </div>
  );
}
