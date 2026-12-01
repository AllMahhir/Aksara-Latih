import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Flag,
  History,
  LayoutGrid,
  Link2,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  ShieldAlert,
  Swords,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { BattleChatDrawer } from './BattleChatDrawer';
import { BattleMusicControl } from './BattleMusicControl';
import { BattleResultPanel } from './BattleResultPanel';
import { CountdownOverlay } from './CountdownOverlay';
import type { StagedExamPackage } from './ExamRoomView';
import { QuestionDiagram } from './QuestionDiagram';
import { RichContent } from './RichContent';
import { ThemedSelect } from './ThemedSelect';
import {
  getCurrentBattleMusicTrackName,
  loadBattleMusicEnabled,
  loadBattleMusicVolume,
  primeBattleMusic,
  saveBattleMusicEnabled,
  saveBattleMusicVolume,
  setBattleMusicVolume,
  startBattleMusic,
  stopBattleMusic,
  subscribeBattleMusicAutoplayBlocked,
  subscribeBattleMusicTrack,
  unlockBattleMusicFromGesture,
} from '../utils/battleMusic';
import { primeCountdownAudio } from '../utils/countdownAudio';
import {
  containsArabic,
  detectDominantDirection,
  stripRedundantBenarSalahPrompt,
} from '../utils/mathAndText';
import type {
  BattleChatMessage,
  BattleRoomClientView,
  BattleViolationType,
  GeneratedQuiz,
  QuizAnswerValue,
  QuizConfig,
  QuizSessionResult,
  ReceivedSharedPackage,
  SharedQuizPayload,
} from '../types/quiz';
import { copyTextSafely } from '../utils/pdfExport';
import {
  formatShortQuizName,
  getQuestionType,
  getQuestionTypeLabel,
  getSelectedIndices,
  isQuestionAnswered,
  OPTION_LETTERS,
} from '../utils/questionHelpers';
import {
  buildBattleUrl,
  buildSharedPayloadFromQuiz,
  clearBattleHostRecovery,
  extractBattleCodeFromText,
  loadBattleHostRecovery,
  restoreBattleHostRoomOnServer,
  saveBattleHostRecovery,
  tryNativeShare,
} from '../utils/sharePackage';
import { formatDateId, formatDifficultyLabel, formatSeconds } from '../utils/storage';
import { stripInlineSvgMarkup } from '../utils/svgSanitizer';

interface BattleViewProps {
  clientId: string;
  defaultUserName?: string;
  stagedExam: StagedExamPackage | null;
  history: QuizSessionResult[];
  receivedPackages: ReceivedSharedPackage[];
  battleHistoryCount: number;
  initialBattleCode: string | null;
  soundEnabled: boolean;
  onClearInitialBattleCode: () => void;
  onBattleFinished: (room: BattleRoomClientView) => void;
  onOpenBattleHistory: () => void;
  onCreateNewQuiz: () => void;
}

interface PackageOption {
  id: string;
  label: string;
  meta: string;
  quiz: GeneratedQuiz;
  config: QuizConfig;
}

const ACTIVE_BATTLE_SESSION_KEY = 'aksara_active_battle_code_v1';
const ACTIVE_BATTLE_LOCAL_KEY = 'aksara_active_battle_session_v2';
const BATTLE_DURATION_OPTIONS = [5, 10, 15, 20, 30, 45, 60] as const;

export function BattleView({
  clientId,
  defaultUserName = '',
  stagedExam,
  history,
  receivedPackages,
  battleHistoryCount,
  initialBattleCode,
  soundEnabled,
  onClearInitialBattleCode,
  onBattleFinished,
  onOpenBattleHistory,
  onCreateNewQuiz,
}: BattleViewProps) {
  const packageOptions = useMemo<PackageOption[]>(() => {
    const list: PackageOption[] = [];
    if (stagedExam) {
      list.push({
        id: '__staged__',
        label: formatShortQuizName(stagedExam.quiz.title, stagedExam.config.keyword),
        meta: `${stagedExam.quiz.questions.length} Soal · Paket Baru`,
        quiz: stagedExam.quiz,
        config: stagedExam.config,
      });
    }
    for (const h of history) {
      list.push({
        id: `hist:${h.id}`,
        label: formatShortQuizName(h.quiz.title, h.config.keyword),
        meta: `${h.quiz.questions.length} Soal · Riwayat · ${formatDateId(h.createdAt)}`,
        quiz: h.quiz,
        config: h.config,
      });
    }
    for (const r of receivedPackages) {
      list.push({
        id: `recv:${r.id}`,
        label: formatShortQuizName(r.payload.quiz.title, r.payload.config.keyword),
        meta: `${r.payload.quiz.questions.length} Soal · Diterima · ${formatDateId(r.receivedAt)}`,
        quiz: r.payload.quiz,
        config: r.payload.config,
      });
    }
    return list;
  }, [stagedExam, history, receivedPackages]);

  const [mobileHubTab, setMobileHubTab] = useState<'join' | 'create'>(() =>
    initialBattleCode ? 'join' : packageOptions.length > 0 ? 'create' : 'join'
  );

  // Create form state
  const [selectedSourceId, setSelectedSourceId] = useState<string>(
    () => packageOptions[0]?.id || ''
  );
  const [hostName, setHostName] = useState(() => defaultUserName);
  const [durationMinutes, setDurationMinutes] = useState<number>(() => {
    const firstDur = packageOptions[0]?.config.durationMinutes;
    return firstDur && firstDur >= 5 ? Math.min(60, firstDur) : 10;
  });
  const [isCreating, setIsCreating] = useState(false);

  // Join form state
  const [joinCodeInput, setJoinCodeInput] = useState(() => initialBattleCode || '');
  const [guestName, setGuestName] = useState(() => defaultUserName);
  const [previewRoom, setPreviewRoom] = useState<BattleRoomClientView | null>(null);
  const [isCheckingRoom, setIsCheckingRoom] = useState(false);
  const [isJoining, setIsJoining] = useState(false);

  // Active battle room state
  const [room, setRoom] = useState<BattleRoomClientView | null>(null);
  const [hubError, setHubError] = useState<string | null>(null);
  const [roomNotice, setRoomNotice] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [isStartingMatch, setIsStartingMatch] = useState(false);

  // Live WebSocket & synced clock state
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const serverOffsetMsRef = useRef<number>(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [battleCountdownSecs, setBattleCountdownSecs] = useState<number>(0);

  // Active answering state
  const [localAnswers, setLocalAnswers] = useState<Record<number, QuizAnswerValue>>({});
  const [flagged, setFlagged] = useState<number[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showMobileNavSheet, setShowMobileNavSheet] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [integrityWarning, setIntegrityWarning] = useState<string | null>(null);
  const isAwayRef = useRef(false);
  const lastExitTsRef = useRef(0);
  const lastCopyTsRef = useRef(0);
  const savedFinishedRoomsRef = useRef<Set<string>>(new Set());

  // Battle BGM preferences (persisted) & autoplay status
  const [musicEnabled, setMusicEnabled] = useState<boolean>(() => loadBattleMusicEnabled());
  const [musicVolume, setMusicVolume] = useState<number>(() => loadBattleMusicVolume());
  const [musicAutoplayBlocked, setMusicAutoplayBlocked] = useState(false);
  const [activeTrackName, setActiveTrackName] = useState<string>(() =>
    getCurrentBattleMusicTrackName()
  );
  const musicVolumeRef = useRef(musicVolume);
  musicVolumeRef.current = musicVolume;

  // Live in-duel chat state (active in lobby & duel, omitted from results)
  const [chatMessages, setChatMessages] = useState<BattleChatMessage[]>([]);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isChatMuted, setIsChatMuted] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatError, setChatError] = useState<string | null>(null);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const isChatOpenRef = useRef(false);
  const isChatMutedRef = useRef(false);
  const seenChatIdsRef = useRef<Set<string>>(new Set());
  const hydratedChatRoomCodeRef = useRef<string | null>(null);

  useEffect(() => {
    isChatOpenRef.current = isChatOpen;
    if (isChatOpen) {
      setUnreadChatCount(0);
    }
  }, [isChatOpen]);

  useEffect(() => {
    isChatMutedRef.current = isChatMuted;
    if (isChatMuted) {
      setUnreadChatCount(0);
    }
  }, [isChatMuted]);

  useEffect(() => {
    if (
      packageOptions.length > 0 &&
      (!selectedSourceId || !packageOptions.some((o) => o.id === selectedSourceId))
    ) {
      setSelectedSourceId(packageOptions[0].id);
      const dur = packageOptions[0].config.durationMinutes;
      setDurationMinutes(dur && dur >= 5 ? Math.min(60, dur) : 10);
    }
  }, [packageOptions, selectedSourceId]);

  const appendIncomingChatMessage = useCallback(
    (incoming: BattleChatMessage) => {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === incoming.id)) return prev;
        return [...prev.slice(-79), incoming];
      });
      if (!seenChatIdsRef.current.has(incoming.id)) {
        seenChatIdsRef.current.add(incoming.id);
        if (
          incoming.senderClientId !== clientId &&
          !isChatOpenRef.current &&
          !isChatMutedRef.current
        ) {
          setUnreadChatCount((prev) => prev + 1);
        }
      }
    },
    [clientId]
  );

  const applyIncomingRoom = useCallback((nextRoom: BattleRoomClientView) => {
    if (typeof nextRoom.serverNowMs === 'number') {
      serverOffsetMsRef.current = nextRoom.serverNowMs - Date.now();
    }
    setRoom((prev) => {
      // Reset question cursor only when transitioning into a freshly started active battle
      if (prev?.status !== 'active' && nextRoom.status === 'active') {
        setCurrentIndex(0);
        setFlagged([]);
        setShowSubmitModal(false);
        setShowMobileNavSheet(false);
      }
      return nextRoom;
    });
    if (nextRoom.myAnswers && Object.keys(nextRoom.myAnswers).length > 0) {
      setLocalAnswers((prev) => {
        // Prefer local clicks if not yet finished, merge server answers for recovery
        if (nextRoom.myFinished || nextRoom.status === 'finished') {
          return nextRoom.myAnswers;
        }
        return Object.keys(prev).length > 0 ? prev : nextRoom.myAnswers;
      });
    }
    if (nextRoom.status === 'finished') {
      setChatMessages([]);
      setIsChatOpen(false);
      setUnreadChatCount(0);
      setChatError(null);
      hydratedChatRoomCodeRef.current = null;
      seenChatIdsRef.current.clear();
    } else if (Array.isArray(nextRoom.chatMessages)) {
      const incomingList = nextRoom.chatMessages;
      const isInitialHydration = hydratedChatRoomCodeRef.current !== nextRoom.code;
      hydratedChatRoomCodeRef.current = nextRoom.code;

      if (isInitialHydration) {
        for (const m of incomingList) {
          seenChatIdsRef.current.add(m.id);
        }
      } else {
        let newlyUnread = 0;
        for (const m of incomingList) {
          if (!seenChatIdsRef.current.has(m.id)) {
            seenChatIdsRef.current.add(m.id);
            if (
              m.senderClientId !== clientId &&
              !isChatOpenRef.current &&
              !isChatMutedRef.current
            ) {
              newlyUnread += 1;
            }
          }
        }
        if (newlyUnread > 0) {
          setUnreadChatCount((prev) => prev + newlyUnread);
        }
      }

      setChatMessages((prev) => {
        const merged = new Map<string, BattleChatMessage>();
        for (const m of incomingList) merged.set(m.id, m);
        for (const m of prev) {
          if (!merged.has(m.id)) merged.set(m.id, m);
        }
        return Array.from(merged.values())
          .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
          .slice(-80);
      });
    }
    if (nextRoom.status === 'active' || nextRoom.status === 'finished') {
      clearBattleHostRecovery(nextRoom.code);
    }
    if (nextRoom.status === 'finished' && nextRoom.myRole && nextRoom.quiz) {
      const finishKey = `${nextRoom.code}_${nextRoom.startedAtMs ?? nextRoom.finishedAtMs ?? 0}`;
      if (!savedFinishedRoomsRef.current.has(finishKey)) {
        savedFinishedRoomsRef.current.add(finishKey);
        onBattleFinished(nextRoom);
      }
    }
  }, [clientId, onBattleFinished]);

  const fetchRoomState = useCallback(
    async (code: string) => {
      const response = await fetch(`/api/battle/${encodeURIComponent(code)}`, {
        headers: {
          'X-Aksara-Client-Id': clientId,
        },
      });
      const data = (await response.json().catch(() => ({}))) as {
        room?: BattleRoomClientView;
        error?: string;
      };
      if (response.status === 404) {
        const recovery = loadBattleHostRecovery();
        if (recovery && recovery.code === code && recovery.clientId === clientId) {
          const restored = await restoreBattleHostRoomOnServer<BattleRoomClientView>(recovery);
          if (restored) {
            return restored;
          }
        }
      }
      if (!response.ok || !data.room) {
        throw new Error(data.error || 'Gagal memuat status room tanding.');
      }
      return data.room;
    },
    [clientId]
  );

  // Check initial deep link (?tanding=TND-XXXXXX) or saved session/local room on mount
  useEffect(() => {
    const codeToRestore =
      initialBattleCode ||
      (() => {
        try {
          const fromSession = sessionStorage.getItem(ACTIVE_BATTLE_SESSION_KEY);
          if (fromSession) return fromSession;
          const rawLocal = localStorage.getItem(ACTIVE_BATTLE_LOCAL_KEY);
          if (rawLocal) {
            const parsed = JSON.parse(rawLocal) as { code?: string; expiresAt?: string };
            if (
              parsed?.code &&
              parsed?.expiresAt &&
              Date.parse(parsed.expiresAt) > Date.now()
            ) {
              return parsed.code;
            }
            localStorage.removeItem(ACTIVE_BATTLE_LOCAL_KEY);
          }
          return loadBattleHostRecovery()?.code || null;
        } catch {
          return null;
        }
      })();

    if (!codeToRestore) return;
    const normalized = extractBattleCodeFromText(codeToRestore);
    if (!normalized) return;

    if (initialBattleCode) {
      setJoinCodeInput(normalized);
      setMobileHubTab('join');
    }

    let cancelled = false;
    setIsCheckingRoom(true);
    fetchRoomState(normalized)
      .then((fetched) => {
        if (cancelled) return;
        if (fetched.myRole) {
          applyIncomingRoom(fetched);
        } else {
          setPreviewRoom(fetched);
        }
        if (initialBattleCode) {
          onClearInitialBattleCode();
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (initialBattleCode) {
          setHubError(err instanceof Error ? err.message : 'Room tanding tidak ditemukan.');
          onClearInitialBattleCode();
        } else {
          try {
            sessionStorage.removeItem(ACTIVE_BATTLE_SESSION_KEY);
            localStorage.removeItem(ACTIVE_BATTLE_LOCAL_KEY);
          } catch {
            // ignore
          }
        }
      })
      .finally(() => {
        if (!cancelled) setIsCheckingRoom(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialBattleCode, fetchRoomState, applyIncomingRoom, onClearInitialBattleCode]);

  // Persist active battle code in sessionStorage + localStorage so refreshes & mobile tab switches reconnect seamlessly
  useEffect(() => {
    try {
      if (room?.code && room.myRole) {
        sessionStorage.setItem(ACTIVE_BATTLE_SESSION_KEY, room.code);
        if (room.status === 'waiting' || room.status === 'active') {
          localStorage.setItem(
            ACTIVE_BATTLE_LOCAL_KEY,
            JSON.stringify({ code: room.code, expiresAt: room.expiresAt })
          );
        } else {
          localStorage.removeItem(ACTIVE_BATTLE_LOCAL_KEY);
        }
      } else {
        sessionStorage.removeItem(ACTIVE_BATTLE_SESSION_KEY);
        localStorage.removeItem(ACTIVE_BATTLE_LOCAL_KEY);
      }
    } catch {
      // ignore
    }
  }, [room?.code, room?.myRole, room?.status, room?.expiresAt]);

  // Maintain live WebSocket subscription whenever user is inside a room
  useEffect(() => {
    if (!room?.code || !room.myRole) {
      setWsConnected(false);
      return;
    }

    const roomCode = room.code;
    const myRole = room.myRole;
    let disposed = false;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/battle?code=${encodeURIComponent(
        roomCode
      )}&clientId=${encodeURIComponent(clientId)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data || '')) as {
            type?: string;
            room?: BattleRoomClientView;
            message?: BattleChatMessage;
            error?: string;
            serverNowMs?: number;
          };
          if (msg.type === 'battle:state' && msg.room) {
            applyIncomingRoom(msg.room);
          } else if (msg.type === 'battle:chat_message' && msg.message) {
            appendIncomingChatMessage(msg.message);
          } else if (msg.type === 'battle:chat_error' && msg.error) {
            setChatError(msg.error);
          } else if (msg.type === 'pong' && typeof msg.serverNowMs === 'number') {
            serverOffsetMsRef.current = msg.serverNowMs - Date.now();
          } else if (msg.type === 'battle:error' && msg.error) {
            if (myRole === 'host') {
              fetchRoomState(roomCode)
                .then((fresh) => {
                  if (!disposed) applyIncomingRoom(fresh);
                })
                .catch(() => {
                  if (!disposed) setRoomNotice(msg.error || null);
                });
            } else {
              setRoomNotice(msg.error);
            }
          }
        } catch {
          // Ignore invalid messages
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        setWsConnected(false);
        if (!disposed) {
          const delay = Math.min(6000, 1200 * Math.pow(1.5, attempt));
          attempt += 1;
          reconnectTimerRef.current = window.setTimeout(() => {
            fetchRoomState(roomCode)
              .then((fresh) => {
                if (!disposed) {
                  applyIncomingRoom(fresh);
                  connect();
                }
              })
              .catch(() => {
                if (!disposed) connect();
              });
          }, delay);
        }
      };
    };

    connect();

    // Keepalive ping + fallback periodic state check while waiting/finishing
    const heartbeatInterval = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }));
      } else {
        fetchRoomState(roomCode)
          .then((fresh) => {
            if (!disposed) applyIncomingRoom(fresh);
          })
          .catch(() => {
            // ignore
          });
      }
    }, 5000);

    const handleResumeSync = () => {
      if (document.visibilityState === 'hidden' || disposed) return;
      fetchRoomState(roomCode)
        .then((fresh) => {
          if (!disposed) {
            applyIncomingRoom(fresh);
            const ws = wsRef.current;
            if (!ws || ws.readyState !== WebSocket.OPEN) {
              connect();
            }
          }
        })
        .catch(() => {
          // ignore
        });
    };

    window.addEventListener('focus', handleResumeSync);
    window.addEventListener('online', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    return () => {
      disposed = true;
      setWsConnected(false);
      window.removeEventListener('focus', handleResumeSync);
      window.removeEventListener('online', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      window.clearInterval(heartbeatInterval);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [room?.code, room?.myRole, clientId, applyIncomingRoom, appendIncomingChatMessage, fetchRoomState]);

  // Live synced countdown timer (3-second pre-start + active duel clock)
  useEffect(() => {
    if (!room || room.status !== 'active' || !room.endsAtMs) {
      setBattleCountdownSecs(0);
      setRemainingSeconds(0);
      return;
    }

    let triggeredExpirySync = false;
    const updateTimer = () => {
      const syncedNow = Date.now() + serverOffsetMsRef.current;
      if (typeof room.startedAtMs === 'number' && syncedNow < room.startedAtMs) {
        const preSecs = Math.min(3, Math.max(1, Math.ceil((room.startedAtMs - syncedNow) / 1000)));
        setBattleCountdownSecs(preSecs);
        setRemainingSeconds(room.durationMinutes * 60);
        return;
      }

      setBattleCountdownSecs(0);
      const secs = Math.max(0, Math.ceil((room.endsAtMs! - syncedNow) / 1000));
      setRemainingSeconds(secs);
      if (secs <= 0 && !triggeredExpirySync) {
        triggeredExpirySync = true;
        fetchRoomState(room.code)
          .then((fresh) => applyIncomingRoom(fresh))
          .catch(() => {
            // ignore
          });
      }
    };

    updateTimer();
    const interval = window.setInterval(updateTimer, 250);
    return () => window.clearInterval(interval);
  }, [room, fetchRoomState, applyIncomingRoom]);

  const syncedNowForMusic = Date.now() + serverOffsetMsRef.current;
  const shouldPlayBattleMusic = Boolean(
    musicEnabled &&
      room?.code &&
      room.myRole &&
      room.status === 'active' &&
      !room.myFinished &&
      battleCountdownSecs === 0 &&
      typeof room.startedAtMs === 'number' &&
      syncedNowForMusic >= room.startedAtMs &&
      typeof room.endsAtMs === 'number' &&
      syncedNowForMusic < room.endsAtMs
  );

  // Stop music automatically if BattleView unmounts (user navigates to another page)
  useEffect(() => {
    const unsub = subscribeBattleMusicAutoplayBlocked(setMusicAutoplayBlocked);
    const unsubTrack = subscribeBattleMusicTrack(setActiveTrackName);
    return () => {
      unsub();
      unsubTrack();
      stopBattleMusic();
    };
  }, []);

  // Idempotently start BGM after 3s countdown completes, and stop when match ends/cancels/muted
  useEffect(() => {
    if (shouldPlayBattleMusic) {
      startBattleMusic(musicVolumeRef.current);
    } else {
      stopBattleMusic();
    }
  }, [shouldPlayBattleMusic]);

  // Smoothly update BGM volume without restarting playback
  useEffect(() => {
    setBattleMusicVolume(musicVolume);
  }, [musicVolume]);

  const handleToggleBattleMusic = useCallback(() => {
    setMusicEnabled((prev) => {
      const next = saveBattleMusicEnabled(!prev);
      if (next) {
        primeBattleMusic();
        void unlockBattleMusicFromGesture();
      } else {
        stopBattleMusic();
      }
      return next;
    });
  }, []);

  const handleChangeBattleMusicVolume = useCallback((nextVolume: number) => {
    const saved = saveBattleMusicVolume(nextVolume);
    setMusicVolume(saved);
    primeBattleMusic();
    void unlockBattleMusicFromGesture();
  }, []);

  const handleCreateRoom = async () => {
    const selected = packageOptions.find((o) => o.id === selectedSourceId);
    if (!selected) {
      setHubError('Pilih paket soal terlebih dahulu.');
      return;
    }

    primeBattleMusic();
    setHubError(null);
    setRoomNotice(null);
    setIsCreating(true);
    try {
      const payload: SharedQuizPayload = buildSharedPayloadFromQuiz(
        selected.quiz,
        selected.config,
        { senderLabel: hostName.trim() || undefined }
      );
      const response = await fetch('/api/battle/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Aksara-Client-Id': clientId,
        },
        body: JSON.stringify({
          payload,
          hostName: hostName.trim() || 'Pembuat Room',
          durationMinutes,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        room?: BattleRoomClientView;
        error?: string;
      };
      if (!response.ok || !data.room) {
        throw new Error(data.error || 'Gagal membuat room tanding 1 vs 1.');
      }
      saveBattleHostRecovery({
        code: data.room.code,
        clientId,
        hostName: hostName.trim() || 'Pembuat Room',
        durationMinutes,
        payload,
        createdAt: data.room.createdAt,
        expiresAt: data.room.expiresAt,
      });
      setLocalAnswers({});
      applyIncomingRoom(data.room);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'Gagal membuat room tanding.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleLookupRoom = async () => {
    const extracted = extractBattleCodeFromText(joinCodeInput);
    if (!extracted) {
      setHubError('Masukkan kode room yang valid (format: TND-XXXXXX) atau tautan tanding.');
      return;
    }

    setHubError(null);
    setPreviewRoom(null);
    setIsCheckingRoom(true);
    try {
      const fetched = await fetchRoomState(extracted);
      if (fetched.myRole) {
        applyIncomingRoom(fetched);
      } else {
        setPreviewRoom(fetched);
      }
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'Room tanding tidak ditemukan.');
    } finally {
      setIsCheckingRoom(false);
    }
  };

  const handleJoinRoom = async (codeOverride?: string) => {
    const code = codeOverride || previewRoom?.code || extractBattleCodeFromText(joinCodeInput);
    if (!code) {
      setHubError('Masukkan kode room tanding yang valid.');
      return;
    }

    primeBattleMusic();
    setHubError(null);
    setIsJoining(true);
    try {
      const response = await fetch(`/api/battle/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Aksara-Client-Id': clientId,
        },
        body: JSON.stringify({
          guestName: guestName.trim() || 'Penantang',
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        room?: BattleRoomClientView;
        error?: string;
      };
      if (!response.ok || !data.room) {
        throw new Error(data.error || 'Gagal bergabung ke room tanding.');
      }
      setPreviewRoom(null);
      setLocalAnswers(data.room.myAnswers || {});
      applyIncomingRoom(data.room);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'Gagal bergabung ke room tanding.');
    } finally {
      setIsJoining(false);
    }
  };

  const handleStartMatch = async () => {
    if (!room || isStartingMatch) return;
    primeCountdownAudio();
    primeBattleMusic();
    setRoomNotice(null);
    setIsStartingMatch(true);
    try {
      const response = await fetch(`/api/battle/${encodeURIComponent(room.code)}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Aksara-Client-Id': clientId,
        },
      });
      const data = (await response.json().catch(() => ({}))) as {
        room?: BattleRoomClientView;
        error?: string;
      };
      if (!response.ok || !data.room) {
        throw new Error(data.error || 'Gagal memulai pertandingan.');
      }
      applyIncomingRoom(data.room);
    } catch (err) {
      setRoomNotice(err instanceof Error ? err.message : 'Gagal memulai pertandingan.');
    } finally {
      setIsStartingMatch(false);
    }
  };

  const syncViolationToServer = useCallback(
    (code: string, violationType: BattleViolationType, detail: string) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'battle:violation',
            violationType,
            detail,
          })
        );
        return;
      }
      fetch(`/api/battle/${encodeURIComponent(code)}/violation`, {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-Aksara-Client-Id': clientId,
        },
        body: JSON.stringify({ violationType, detail }),
      }).catch(() => {
        // Ignore transient offline sync error
      });
    },
    [clientId]
  );

  // Track screen exits, tab/app switches, and floating-window touches smoothly while active
  const isActivelyCompeting = Boolean(
    room?.code &&
      room.myRole &&
      room.status === 'active' &&
      !room.myFinished &&
      battleCountdownSecs <= 0
  );
  const activeRoomCode = room?.code || '';

  useEffect(() => {
    if (!isActivelyCompeting || !activeRoomCode) {
      isAwayRef.current = false;
      setIntegrityWarning(null);
      return;
    }

    const triggerScreenExit = (reasonLabel: string) => {
      const now = Date.now();
      if (isAwayRef.current || now - lastExitTsRef.current < 1500) {
        isAwayRef.current = true;
        return;
      }
      isAwayRef.current = true;
      lastExitTsRef.current = now;
      syncViolationToServer(activeRoomCode, 'screen_exit', reasonLabel);
    };

    const handleReturn = () => {
      if (!isAwayRef.current || document.hidden) return;
      isAwayRef.current = false;
      setIntegrityWarning(
        'Terdeteksi berpindah layar atau membuka aplikasi lain. Nilai duel tidak dikurangi, namun jumlah kejadian akan ditampilkan di hasil akhir.'
      );
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        triggerScreenExit('Keluar layar / pindah aplikasi');
      } else {
        handleReturn();
      }
    };

    const handleBlur = () => {
      triggerScreenExit('Fokus layar berpindah');
    };

    const handleFocus = () => {
      handleReturn();
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    const handleCopyShortcut = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        const now = Date.now();
        if (now - lastCopyTsRef.current >= 1200) {
          lastCopyTsRef.current = now;
          syncViolationToServer(activeRoomCode, 'copy_attempt', 'Pintasan salin');
          setIntegrityWarning(
            'Menyalin teks soal dinonaktifkan selama duel 1 vs 1 berlangsung. Kejadian ini dicatat di laporan hasil akhir tanpa pengurangan nilai.'
          );
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('keydown', handleCopyShortcut);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('keydown', handleCopyShortcut);
      isAwayRef.current = false;
    };
  }, [isActivelyCompeting, activeRoomCode, syncViolationToServer]);

  const handleBlockCopyAttempt = useCallback(
    (detail: string) => {
      if (!isActivelyCompeting || !activeRoomCode) return;
      const now = Date.now();
      if (now - lastCopyTsRef.current < 1200) return;
      lastCopyTsRef.current = now;
      syncViolationToServer(activeRoomCode, 'copy_attempt', detail);
      setIntegrityWarning(
        'Menyalin teks soal dinonaktifkan selama duel 1 vs 1 berlangsung. Kejadian ini dicatat di laporan hasil akhir tanpa pengurangan nilai.'
      );
    },
    [isActivelyCompeting, activeRoomCode, syncViolationToServer]
  );

  const syncAnswersToServer = useCallback(
    (code: string, nextAnswers: Record<number, QuizAnswerValue>) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'battle:sync_answers', answers: nextAnswers }));
        return;
      }
      fetch(`/api/battle/${encodeURIComponent(code)}/answers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Aksara-Client-Id': clientId,
        },
        body: JSON.stringify({ answers: nextAnswers }),
      }).catch(() => {
        // ignore transient background sync error
      });
    },
    [clientId]
  );

  const handleSelectBattleAnswer = (questionId: number, optionIndex: number) => {
    if (
      !room ||
      room.status !== 'active' ||
      room.myFinished ||
      !room.quiz ||
      battleCountdownSecs > 0
    ) {
      return;
    }
    const targetQ = room.quiz.questions.find((q) => q.id === questionId);
    if (!targetQ) return;
    const qType = getQuestionType(targetQ);

    setLocalAnswers((prev) => {
      let next: Record<number, QuizAnswerValue>;
      if (qType === 'pg_kompleks') {
        const currentList = Array.isArray(prev[questionId]) ? (prev[questionId] as number[]) : [];
        const nextList = currentList.includes(optionIndex)
          ? currentList.filter((idx) => idx !== optionIndex)
          : [...currentList, optionIndex].sort((a, b) => a - b);
        next = { ...prev, [questionId]: nextList.length > 0 ? nextList : null };
      } else {
        next = { ...prev, [questionId]: optionIndex };
      }
      syncAnswersToServer(room.code, next);
      return next;
    });
  };

  const handleSubmitBattle = async () => {
    if (!room || room.status !== 'active' || room.myFinished || battleCountdownSecs > 0) return;
    setIsSubmitting(true);
    try {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'battle:submit', answers: localAnswers }));
      }
      const response = await fetch(`/api/battle/${encodeURIComponent(room.code)}/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Aksara-Client-Id': clientId,
        },
        body: JSON.stringify({ answers: localAnswers }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        room?: BattleRoomClientView;
      };
      if (data.room) {
        applyIncomingRoom(data.room);
      }
    } catch {
      setRoomNotice('Koneksi terganggu saat mengirim jawaban. Mencoba sinkron ulang...');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendChatMessage = async (rawText: string) => {
    if (!room || room.status === 'finished') return;
    const cleaned = rawText.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!cleaned) return;

    setChatError(null);
    const clientMsgId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'battle:chat',
          text: cleaned,
          clientMsgId,
        })
      );
      return;
    }

    setIsSendingChat(true);
    try {
      const response = await fetch(`/api/battle/${encodeURIComponent(room.code)}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Aksara-Client-Id': clientId,
        },
        body: JSON.stringify({ text: cleaned, clientMsgId }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        message?: BattleChatMessage;
        error?: string;
      };
      if (!response.ok || !data.message) {
        setChatError(data.error || 'Gagal mengirim pesan.');
        return;
      }
      appendIncomingChatMessage(data.message);
    } catch {
      setChatError('Koneksi terganggu saat mengirim pesan.');
    } finally {
      setIsSendingChat(false);
    }
  };

  const handleLeaveRoom = () => {
    clearBattleHostRecovery(room?.code);
    setRoom(null);
    setLocalAnswers({});
    setFlagged([]);
    setRoomNotice(null);
    setHubError(null);
    setChatMessages([]);
    setIsChatOpen(false);
    setUnreadChatCount(0);
    setChatError(null);
    hydratedChatRoomCodeRef.current = null;
    seenChatIdsRef.current.clear();
    try {
      sessionStorage.removeItem(ACTIVE_BATTLE_SESSION_KEY);
      localStorage.removeItem(ACTIVE_BATTLE_LOCAL_KEY);
    } catch {
      // ignore
    }
  };

  const handleCopyBattleCode = async () => {
    if (!room) return;
    const ok = await copyTextSafely(room.code);
    if (ok) {
      setCopiedType('code');
      setRoomNotice(`Kode room ${room.code} tersalin. Kirim ke 1 teman untuk duel 1 vs 1.`);
      window.setTimeout(() => setCopiedType(null), 2500);
    }
  };

  const handleShareBattleLink = async () => {
    if (!room) return;
    const url = buildBattleUrl(room.code);
    const message = url
      ? `Ayo tanding 1 vs 1 di Aksara Latih (${room.title}, ${room.questionCount} soal · ${room.durationMinutes} menit):\n${url}\n\nAtau masukkan kode room: ${room.code}`
      : `Ayo tanding 1 vs 1 di Aksara Latih! Buka menu Tanding 1 vs 1 lalu masukkan kode room: ${room.code}`;
    const native = await tryNativeShare(`Tanding 1 vs 1: ${room.title}`, message, url);
    if (native === 'shared' || native === 'cancelled') return;

    const copied = await copyTextSafely(url || room.code);
    if (copied) {
      setCopiedType('link');
      setRoomNotice('Tautan room tanding tersalin! Kirim ke lawan agar langsung bergabung.');
      window.setTimeout(() => setCopiedType(null), 2500);
    }
  };

  // =========================================================
  // RENDER: ACTIVE BATTLE OR LOBBY OR FINISHED
  // =========================================================
  if (room && room.myRole) {
    const me = room.participants.find((p) => p.clientId === clientId) || null;
    const opponent = room.participants.find((p) => p.clientId !== clientId) || null;

    const chatDrawerNode =
      room.status === 'waiting' || room.status === 'active' ? (
        <BattleChatDrawer
          clientId={clientId}
          messages={chatMessages}
          opponentName={opponent?.name || null}
          opponentConnected={Boolean(opponent?.connected)}
          isOpen={isChatOpen}
          isMuted={isChatMuted}
          unreadCount={unreadChatCount}
          chatError={chatError}
          isSending={isSendingChat}
          onToggleOpen={() => setIsChatOpen((prev) => !prev)}
          onToggleMute={() => setIsChatMuted((prev) => !prev)}
          onSendMessage={handleSendChatMessage}
          onClearError={() => setChatError(null)}
        />
      ) : null;

    // 1. LOBBY (WAITING)
    if (room.status === 'waiting') {
      const canHostStart = room.myRole === 'host' && room.participants.length >= 2;
      return (
        <>
          <main className="mx-auto max-w-4xl px-4 pt-6 pb-20 sm:px-6 lg:py-10 lg:pb-24">
          <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-text)]">
                <Swords className="h-4 w-4" aria-hidden="true" />
                <span>Lobi Tanding 1 vs 1 (Live)</span>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      wsConnected ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
                    }`}
                    aria-hidden="true"
                  />
                  {wsConnected ? 'Terhubung Live' : 'Menghubungkan...'}
                </span>
              </div>
              <h1 className="mt-1.5 text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                {room.title}
              </h1>
              <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                {room.questionCount} Soal · Durasi Live {room.durationMinutes} Menit · Tingkat{' '}
                {formatDifficultyLabel(room.difficulty)}
              </p>
            </div>

            <button
              type="button"
              onClick={handleLeaveRoom}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap self-start sm:self-center"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Keluar Lobi</span>
            </button>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left: Room Code & Invite */}
            <section className="lg:col-span-5 rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-text)]">
                  Kode Room Tanding
                </p>
                <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] shrink-0">
                  Berlaku 1 hari
                </span>
              </div>
              <p className="mt-1 font-mono text-2xl font-bold tracking-wider text-[var(--text-primary)] tabular-nums sm:text-3xl">
                {room.code}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                Bagikan kode atau tautan di bawah ke 1 teman. Soal &amp; timer akan dimulai secara
                bersamaan begitu pembuat room menekan tombol mulai.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
                <button
                  type="button"
                  onClick={handleCopyBattleCode}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    copiedType === 'code'
                      ? 'bg-[var(--success)] text-white'
                      : 'bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]'
                  }`}
                >
                  {copiedType === 'code' ? (
                    <>
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>Kode Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      <span>Salin Kode ({room.code})</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleShareBattleLink}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  <span>{copiedType === 'link' ? 'Tautan Tersalin' : 'Bagikan Tautan Tanding'}</span>
                </button>
              </div>
            </section>

            {/* Right: 2-Player Roster & Start Trigger */}
            <section className="lg:col-span-7 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  Peserta Duel ({room.participants.length}/2)
                </h2>
                <button
                  type="button"
                  onClick={() => fetchRoomState(room.code).then(applyIncomingRoom).catch(() => {})}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Segarkan</span>
                </button>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Slot 1 (Host) */}
                {(() => {
                  const host = room.participants.find((p) => p.role === 'host');
                  return (
                    <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--bg-surface-subtle)] p-4">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-text)]">
                        Pembuat Room {host?.clientId === clientId ? '(Anda)' : ''}
                      </p>
                      <p className="mt-1 truncate text-base font-bold text-[var(--text-primary)]">
                        {host?.name || 'Pembuat Room'}
                      </p>
                      <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            host?.connected ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{host?.connected ? 'Siap di lobi' : 'Menghubungkan...'}</span>
                      </p>
                    </div>
                  );
                })()}

                {/* Slot 2 (Guest) */}
                {opponent && opponent.role === 'guest' ? (
                  <div className="rounded-xl border border-[var(--success-border)] bg-[var(--success-soft)]/50 p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--success)]">
                      Penantang {opponent.clientId === clientId ? '(Anda)' : ''}
                    </p>
                    <p className="mt-1 truncate text-base font-bold text-[var(--text-primary)]">
                      {opponent.name}
                    </p>
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          opponent.connected ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
                        }`}
                        aria-hidden="true"
                      />
                      <span>{opponent.connected ? 'Sudah masuk & siap' : 'Menyambung...'}</span>
                    </p>
                  </div>
                ) : me?.role === 'guest' ? (
                  <div className="rounded-xl border border-[var(--success-border)] bg-[var(--success-soft)]/50 p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--success)]">
                      Penantang (Anda)
                    </p>
                    <p className="mt-1 truncate text-base font-bold text-[var(--text-primary)]">
                      {me.name}
                    </p>
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                      <span className="h-2 w-2 rounded-full bg-[var(--success)]" aria-hidden="true" />
                      <span>Siap bertanding</span>
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col justify-center rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-subtle)]/40 p-4 text-center">
                    <Users className="mx-auto h-5 w-5 text-[var(--text-muted)]" aria-hidden="true" />
                    <p className="mt-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                      Menunggu Lawan Masuk...
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      Slot penantang (0/1) masih kosong
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                Aturan duel 1 vs 1: progres, status selesai, dan skor lawan{' '}
                <strong className="text-[var(--text-primary)]">disembunyikan penuh</strong> selama
                pertandingan dan baru dibuka bersama pemenangnya setelah kedua peserta selesai atau
                waktu habis. Keluar layar atau menyalin soal akan dicatat di hasil akhir tanpa
                pengurangan nilai.
              </div>

              {roomNotice && (
                <div
                  role="status"
                  className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                  <span>{roomNotice}</span>
                </div>
              )}

              <div className="mt-5">
                {room.myRole === 'host' ? (
                  <button
                    type="button"
                    disabled={!canHostStart || isStartingMatch}
                    onClick={handleStartMatch}
                    className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-semibold text-[var(--accent-contrast)] transition-all hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isStartingMatch ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Memulai Pertandingan...</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {canHostStart
                            ? 'Mulai Tanding Sekarang (Live)'
                            : 'Menunggu Penantang Masuk (1/2)'}
                        </span>
                      </>
                    )}
                  </button>
                ) : (
                  <div className="flex items-center justify-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-4 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                    <span>Menunggu pembuat room memulai pertandingan secara serentak...</span>
                  </div>
                )}
              </div>
            </section>
          </div>
          </main>
          {chatDrawerNode}
        </>
      );
    }

    // 2. ACTIVE BATTLE
    if (room.status === 'active' && room.quiz) {
      const questions = room.quiz.questions;
      const totalQuestions = questions.length;
      const answeredCount = questions.filter((q) =>
        isQuestionAnswered(q, localAnswers[q.id])
      ).length;

      // Player submitted early: strictly hide opponent's progress/score until both finish or timer ends!
      if (room.myFinished) {
        return (
          <>
            <main className="mx-auto max-w-2xl px-4 pt-10 pb-20 sm:px-6">
            <section className="rounded-2xl border border-[var(--accent-border)] bg-[var(--bg-surface)] p-6 text-center sm:p-8">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-xl font-bold text-[var(--text-primary)] sm:text-2xl">
                Jawaban Anda Sudah Terkirim
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                Skor dan progres lawan disembunyikan sementara pertandingan masih berlangsung. Hasil
                akhir, perbandingan skor, dan pemenang akan langsung muncul otomatis begitu lawan
                selesai atau waktu tanding berakhir.
              </p>

              <div className="mt-6 grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4">
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Waktu Pengerjaan Anda
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">
                    {formatSeconds(room.myElapsedSeconds || 0)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Sisa Waktu Room
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold text-[var(--accent-text)] tabular-nums">
                    {formatSeconds(remainingSeconds)}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-text)]" aria-hidden="true" />
                <span>Menunggu duel selesai ({opponent?.name || 'Lawan'})...</span>
              </div>
            </section>
          </main>
          {chatDrawerNode}
        </>
        );
      }

      const currentQuestion = questions[currentIndex] || questions[0];
      const currentType = getQuestionType(currentQuestion);
      const selectedIndices = getSelectedIndices(currentQuestion, localAnswers[currentQuestion.id]);
      const isCurrentFlagged = flagged.includes(currentQuestion.id);
      const isLowTime = remainingSeconds > 0 && remainingSeconds <= 60;
      const unansweredCount = totalQuestions - answeredCount;
      const progressPercent =
        totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;

      const renderBattleGrid = (colsClass: string) => (
        <div className={`grid ${colsClass} gap-2 max-h-72 overflow-y-auto pr-0.5`}>
          {questions.map((q, idx) => {
            const isActive = idx === currentIndex;
            const isAnswered = isQuestionAnswered(q, localAnswers[q.id]);
            const isFlaggedItem = flagged.includes(q.id);

            let btnStyle =
              'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]';
            if (isActive) {
              btnStyle =
                'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)] font-bold shadow-xs';
            } else if (isFlaggedItem) {
              btnStyle =
                'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)] font-semibold';
            } else if (isAnswered) {
              btnStyle =
                'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold';
            }

            return (
              <button
                key={q.id}
                type="button"
                onClick={() => {
                  setCurrentIndex(idx);
                  setShowMobileNavSheet(false);
                }}
                className={`relative flex h-11 items-center justify-center rounded-xl border font-mono text-sm tabular-nums transition-all active:scale-95 ${btnStyle}`}
              >
                {idx + 1}
                {isFlaggedItem && !isActive && (
                  <Flag
                    className="absolute right-1 top-1 h-2.5 w-2.5 text-[var(--warning)]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      );

      return (
        <>
          <main className="mx-auto max-w-6xl px-4 pt-5 pb-20 sm:px-6 lg:py-8 lg:pb-24">
          {/* Header */}
          <div className="mb-4 border-b border-[var(--border-hairline)] pb-4 sm:mb-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-text)]">
                    <Swords className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tanding 1 vs 1</span>
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--text-primary)]">
                    vs {opponent?.name || 'Lawan'}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span>Progres lawan disembunyikan hingga selesai</span>
                </div>
                <h1 className="mt-1 text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                  <RichContent text={room.title} inline />
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <BattleMusicControl
                  enabled={musicEnabled}
                  volume={musicVolume}
                  autoplayBlocked={musicAutoplayBlocked}
                  trackName={activeTrackName}
                  titleLabel="Volume Musik Tanding"
                  onToggleEnabled={handleToggleBattleMusic}
                  onChangeVolume={handleChangeBattleMusicVolume}
                  onUnlockTap={() => {
                    void unlockBattleMusicFromGesture();
                  }}
                />

                <button
                  type="button"
                  onClick={() => setShowSubmitModal(true)}
                  className="min-h-[40px] rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 sm:text-sm"
                >
                  Kumpulkan Jawaban
                </button>
              </div>
            </div>

            <div className="mt-3.5 flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface-subtle)]">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <span className="font-mono text-xs font-medium text-[var(--text-secondary)] tabular-nums shrink-0">
                {answeredCount}/{totalQuestions} ({progressPercent}%)
              </span>
            </div>
          </div>

          {integrityWarning && (
            <div
              role="status"
              className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-3 text-xs sm:text-sm"
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 text-[var(--warning)] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-semibold text-[var(--warning)]">
                    Catatan Pengawasan Duel
                    {typeof room.myViolationCount === 'number' && room.myViolationCount > 0
                      ? ` (Tercatat: ${room.myViolationCount}x)`
                      : ''}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-primary)]">
                    {integrityWarning}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIntegrityWarning(null)}
                aria-label="Tutup peringatan"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Mobile Quick Bar */}
          <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 lg:hidden">
            <div
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 ${
                isLowTime
                  ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                  : 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)]'
              }`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="font-mono text-sm font-semibold tabular-nums">
                {formatSeconds(remainingSeconds)}
              </span>
              <span className="text-[11px] font-medium opacity-75">Live</span>
            </div>

            <button
              type="button"
              onClick={() => setShowMobileNavSheet(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap shrink-0"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              <span className="tabular-nums">
                Daftar ({currentIndex + 1}/{totalQuestions})
              </span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            {/* Question Stage (copy/cut/contextmenu blocked smoothly during active duel) */}
            <section
              onCopy={(e) => {
                e.preventDefault();
                handleBlockCopyAttempt('Menyalin teks soal');
              }}
              onCut={(e) => {
                e.preventDefault();
                handleBlockCopyAttempt('Memotong teks soal');
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                handleBlockCopyAttempt('Menu salin');
              }}
              className="lg:col-span-8 select-none rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-7"
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--accent-text)]">
                    {getQuestionTypeLabel(currentType)}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span className="font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums">
                    Soal {currentIndex + 1} / {totalQuestions}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span>
                    <RichContent text={currentQuestion.conceptTag} inline />
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setFlagged((prev) =>
                      prev.includes(currentQuestion.id)
                        ? prev.filter((id) => id !== currentQuestion.id)
                        : [...prev, currentQuestion.id]
                    )
                  }
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    isCurrentFlagged
                      ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isCurrentFlagged ? 'Ditandai Ragu' : 'Tandai Ragu-ragu'}</span>
                </button>
              </div>

              {currentQuestion.passage && (() => {
                const passageText =
                  stripInlineSvgMarkup(currentQuestion.passage).cleanText || currentQuestion.passage;
                return (
                  <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4 sm:p-5">
                    <p className="text-xs font-semibold tracking-wide text-[var(--text-secondary)]">
                      Teks Bacaan / Stimulus Soal
                    </p>
                    <div
                      className={`mt-2 space-y-3 text-[15px] text-[var(--text-primary)] whitespace-pre-line ${
                        containsArabic(passageText) ? 'leading-[1.95]' : 'leading-[1.7]'
                      }`}
                    >
                      <RichContent
                        text={passageText}
                        existingDiagramSvg={currentQuestion.diagramSvg}
                      />
                    </div>
                  </div>
                );
              })()}

              {currentQuestion.diagramSvg && (
                <QuestionDiagram
                  svg={currentQuestion.diagramSvg}
                  caption={currentQuestion.diagramCaption}
                />
              )}

              {(() => {
                const rawStem =
                  stripInlineSvgMarkup(currentQuestion.question).cleanText ||
                  currentQuestion.question;
                const cleanStem =
                  currentType === 'benar_salah' ? stripRedundantBenarSalahPrompt(rawStem) : rawStem;
                return (
                  <h2
                    dir={detectDominantDirection(cleanStem)}
                    className={`mt-4 text-start text-[16px] font-semibold text-[var(--text-primary)] sm:mt-5 sm:text-lg ${
                      containsArabic(cleanStem) ? 'leading-[1.9]' : 'leading-[1.65]'
                    }`}
                  >
                    <RichContent
                      text={cleanStem}
                      inline
                      existingDiagramSvg={currentQuestion.diagramSvg}
                    />
                  </h2>
                );
              })()}

              {currentType === 'pg_kompleks' && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs">
                  <span className="font-medium text-[var(--accent-text)]">
                    Pilih beberapa jawaban yang tepat (bisa lebih dari satu opsi).
                  </span>
                  <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                    Terpilih: {selectedIndices.length} opsi
                  </span>
                </div>
              )}

              {currentType === 'benar_salah' ? (
                <div className="mt-4 grid grid-cols-2 gap-3 sm:mt-5" role="radiogroup">
                  {(['Benar', 'Salah'] as const).map((label, idx) => {
                    const isSelected = selectedIndices.includes(idx);
                    return (
                      <button
                        key={label}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => handleSelectBattleAnswer(currentQuestion.id, idx)}
                        className={`min-h-[60px] flex items-center justify-center gap-2.5 rounded-xl border px-4 py-3.5 text-center font-medium transition-all active:scale-[0.98] ${
                          isSelected
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)] shadow-xs'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/60 text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                            isSelected
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {idx === 0 ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </span>
                        <span className="text-[15px] font-semibold sm:text-base">{label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4 space-y-2.5 sm:mt-5">
                  {currentQuestion.options.map((optionText, idx) => {
                    const isSelected = selectedIndices.includes(idx);
                    const isComplex = currentType === 'pg_kompleks';
                    return (
                      <button
                        key={idx}
                        type="button"
                        role={isComplex ? 'checkbox' : 'radio'}
                        aria-checked={isSelected}
                        onClick={() => handleSelectBattleAnswer(currentQuestion.id, idx)}
                        className={`min-h-[52px] flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-all active:scale-[0.99] ${
                          isSelected
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/40 text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-semibold ${
                            isSelected
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {isComplex && isSelected ? (
                            <Check className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            OPTION_LETTERS[idx]
                          )}
                        </span>
                        <span
                          dir={detectDominantDirection(optionText)}
                          className={`flex-1 text-start text-sm font-medium sm:text-[15px] ${
                            containsArabic(optionText) ? 'leading-[1.85]' : 'leading-[1.6]'
                          }`}
                        >
                          <RichContent text={optionText} inline disableZoom />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="mt-6 flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] disabled:opacity-40 whitespace-nowrap"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Sebelumnya</span>
                </button>

                {currentIndex < totalQuestions - 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentIndex((prev) => Math.min(totalQuestions - 1, prev + 1))
                    }
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] whitespace-nowrap"
                  >
                    <span>Selanjutnya</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowSubmitModal(true)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] whitespace-nowrap"
                  >
                    <span>Kumpulkan Jawaban</span>
                  </button>
                )}
              </div>
            </section>

            {/* Right Sidebar */}
            <aside className="hidden lg:block lg:col-span-4 space-y-5">
              <div
                className={`rounded-2xl border p-5 ${
                  isLowTime
                    ? 'border-[var(--danger-border)] bg-[var(--danger-soft)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                  <span className="flex items-center gap-2">
                    <Clock className="h-4 w-4" aria-hidden="true" />
                    <span>Sisa Waktu Live</span>
                  </span>
                  <span className="font-mono text-[11px] text-[var(--accent-text)]">Serentak</span>
                </div>
                <p
                  className={`mt-3 font-mono text-3xl font-semibold tabular-nums ${
                    isLowTime ? 'text-[var(--danger)]' : 'text-[var(--text-primary)]'
                  }`}
                >
                  {formatSeconds(remainingSeconds)}
                </p>
                <p className="mt-2 text-xs text-[var(--text-secondary)]">
                  Melawan <strong className="text-[var(--text-primary)]">{opponent?.name || 'Lawan'}</strong> ·
                  Skor lawan dibuka setelah duel berakhir.
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">Navigasi Soal</h2>
                  <span className="font-mono text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                    {answeredCount}/{totalQuestions} terjawab
                  </span>
                </div>
                {renderBattleGrid('grid-cols-5')}
              </div>
            </aside>
          </div>

          {showMobileNavSheet && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
              onClick={() => setShowMobileNavSheet(false)}
            >
              <div
                className="w-full rounded-t-2xl border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pt-3 pb-safe shadow-xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]" />
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-bold text-[var(--text-primary)]">
                    Daftar Soal ({answeredCount}/{totalQuestions})
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowMobileNavSheet(false)}
                    aria-label="Tutup daftar soal"
                    className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                {renderBattleGrid('grid-cols-5 sm:grid-cols-6')}
              </div>
            </div>
          )}

          {showSubmitModal && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
            >
              <div className="w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-xl">
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  Kumpulkan Jawaban Duel?
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                  Anda telah menjawab{' '}
                  <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                    {answeredCount} dari {totalQuestions}
                  </span>{' '}
                  soal.
                  {unansweredCount > 0 && ` Masih ada ${unansweredCount} soal kosong.`}
                </p>
                <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setShowSubmitModal(false)}
                    className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)]"
                  >
                    Periksa Lagi
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      setShowSubmitModal(false);
                      handleSubmitBattle();
                    }}
                    className="min-h-[44px] rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    {isSubmitting ? 'Mengirim...' : 'Kumpulkan Sekarang'}
                  </button>
                </div>
              </div>
            </div>
          )}
          </main>
          <CountdownOverlay
            open={battleCountdownSecs > 0}
            phaseId={`battle_${room.code}_${room.startedAtMs || 'start'}`}
            secondsLeft={battleCountdownSecs}
            totalSeconds={3}
            title="Duel 1 vs 1 Akan Dimulai"
            subtitle={`Bersiap melawan ${opponent?.name || 'Lawan'} · ${room.questionCount} soal serentak`}
            soundEnabled={soundEnabled}
            allowCancel={false}
          />
          {chatDrawerNode}
        </>
      );
    }

    // 3. FINISHED VERDICT & FULL REVIEW
    if (room.status === 'finished') {
      return (
        <BattleResultPanel
          code={room.code}
          title={room.title}
          myClientId={clientId}
          winnerClientId={room.winnerClientId}
          winReason={room.winReason}
          participants={room.participants}
          quiz={room.quiz}
          primaryActionLabel="Tanding Baru"
          onPrimaryAction={handleLeaveRoom}
          secondaryActionLabel="Riwayat Duel"
          onSecondaryAction={() => {
            handleLeaveRoom();
            onOpenBattleHistory();
          }}
        />
      );
    }
  }

  // =========================================================
  // RENDER: HUB (JOIN OR CREATE 1 VS 1 ROOM)
  // =========================================================
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-10">
      <div className="border-b border-[var(--border-hairline)] pb-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-text)]">
              <Swords className="h-4 w-4" aria-hidden="true" />
              <span>Mode Tanding 1 vs 1</span>
            </div>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
              Duel Soal Langsung Bersama Teman
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
              Kerjakan paket soal yang sama secara bersamaan dengan timer live. Progres dan skor lawan
              disembunyikan selama bertanding, lalu pemenangnya diumumkan otomatis saat selesai.
            </p>
          </div>

          {battleHistoryCount > 0 && (
            <button
              type="button"
              onClick={onOpenBattleHistory}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap self-start sm:self-auto shrink-0"
            >
              <History className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              <span className="tabular-nums">Riwayat Duel ({battleHistoryCount})</span>
            </button>
          )}
        </div>

        {/* Mobile Segmented Tabs */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileHubTab('join')}
            className={`min-h-[42px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              mobileHubTab === 'join'
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            Gabung Room
          </button>
          <button
            type="button"
            onClick={() => setMobileHubTab('create')}
            className={`min-h-[42px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              mobileHubTab === 'create'
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            Buat Room 1 vs 1
          </button>
        </div>
      </div>

      {hubError && (
        <div
          role="alert"
          className="mt-5 flex items-start gap-2.5 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs sm:text-sm text-[var(--danger)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="text-[var(--text-primary)]">{hubError}</span>
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
        {/* LEFT: JOIN ROOM */}
        <section
          className={`lg:col-span-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 ${
            mobileHubTab === 'join' ? 'block' : 'hidden lg:block'
          }`}
        >
          <h2 className="text-base font-bold text-[var(--text-primary)] sm:text-lg">
            Gabung Room Lawan
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            Masukkan kode room (misalnya <code>TND-7K9P2M</code>) atau tempel tautan undangan dari
            teman Anda (<strong>0 kuota AI</strong>).
          </p>

          <div className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="battle-code-input"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Kode atau Tautan Room
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="battle-code-input"
                  type="text"
                  value={joinCodeInput}
                  onChange={(e) => {
                    setJoinCodeInput(e.target.value);
                    if (hubError) setHubError(null);
                  }}
                  placeholder="cth: TND-7K9P2M"
                  className="min-h-[44px] flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 font-mono text-sm text-[var(--text-primary)] placeholder:font-sans placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={isCheckingRoom || !joinCodeInput.trim()}
                  onClick={handleLookupRoom}
                  className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  {isCheckingRoom ? 'Mengecek...' : 'Cek Room'}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="battle-guest-name"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Nama Panggilan Anda
              </label>
              <input
                id="battle-guest-name"
                type="text"
                maxLength={32}
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="cth: Raka"
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {previewRoom && (
              <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-4">
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-secondary)]">
                  <span className="font-mono font-bold text-[var(--accent-text)]">
                    {previewRoom.code}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{previewRoom.questionCount} Soal</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{previewRoom.durationMinutes} Menit</span>
                  <span aria-hidden="true">·</span>
                  <span>Peserta {previewRoom.participants.length}/2</span>
                </div>
                <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">
                  {previewRoom.title}
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  <UserCheck className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                  <span>
                    Pembuat room: {previewRoom.participants[0]?.name || 'Pembuat Room'}
                  </span>
                </p>
              </div>
            )}

            <button
              type="button"
              disabled={isJoining || !extractBattleCodeFromText(joinCodeInput)}
              onClick={() => handleJoinRoom()}
              className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isJoining ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Masuk ke Lobi...</span>
                </>
              ) : (
                <>
                  <Swords className="h-4 w-4" aria-hidden="true" />
                  <span>Gabung Duel 1 vs 1</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* RIGHT: CREATE ROOM */}
        <section
          className={`lg:col-span-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 ${
            mobileHubTab === 'create' ? 'block' : 'hidden lg:block'
          }`}
        >
          <h2 className="text-base font-bold text-[var(--text-primary)] sm:text-lg">
            Buat Room Tanding Baru
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            Gunakan paket soal yang baru saja Anda buat (tidak perlu dikerjakan dulu) atau pilih dari
            riwayat latihan.
          </p>

          {packageOptions.length === 0 ? (
            <div className="mt-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-6 text-center">
              <Swords className="mx-auto h-7 w-7 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
                Belum Ada Paket Soal Tersedia
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                Buat paket soal terlebih dahulu di menu Buat Latihan, lalu langsung jadikan room
                tanding 1 vs 1.
              </p>
              <button
                type="button"
                onClick={onCreateNewQuiz}
                className="mt-4 min-h-[44px] rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
              >
                Buat Paket Soal Sekarang
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="battle-source-select"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Pilih Paket Soal
                </label>
                <ThemedSelect
                  id="battle-source-select"
                  label="Pilih Paket Soal"
                  modalTitle="Pilih Paket Soal Tanding"
                  value={selectedSourceId}
                  options={packageOptions.map((opt) => ({
                    value: opt.id,
                    label: opt.label,
                    meta: opt.meta,
                  }))}
                  onChange={(nextId) => {
                    setSelectedSourceId(nextId);
                    const found = packageOptions.find((o) => o.id === nextId);
                    if (found && found.config.durationMinutes >= 5) {
                      setDurationMinutes(Math.min(60, found.config.durationMinutes));
                    }
                  }}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="battle-host-name"
                    className="block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Nama Anda (Pembuat Room)
                  </label>
                  <input
                    id="battle-host-name"
                    type="text"
                    maxLength={32}
                    value={hostName}
                    onChange={(e) => setHostName(e.target.value)}
                    placeholder="cth: Dinda"
                    className="mt-1.5 min-h-[46px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="battle-duration-select"
                    className="block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Durasi Tanding Live
                  </label>
                  <ThemedSelect
                    id="battle-duration-select"
                    label="Durasi Tanding Live"
                    modalTitle="Pilih Durasi Tanding"
                    value={String(durationMinutes)}
                    options={BATTLE_DURATION_OPTIONS.map((mins) => ({
                      value: String(mins),
                      label: `${mins} Menit`,
                      meta: 'Waktu serentak kedua peserta',
                    }))}
                    onChange={(nextVal) => setDurationMinutes(Number(nextVal))}
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={isCreating || !selectedSourceId}
                onClick={handleCreateRoom}
                className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
              >
                {isCreating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Membuat Room...</span>
                  </>
                ) : (
                  <>
                    <Swords className="h-4 w-4" aria-hidden="true" />
                    <span>Buat Room Tanding 1 vs 1</span>
                  </>
                )}
              </button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
