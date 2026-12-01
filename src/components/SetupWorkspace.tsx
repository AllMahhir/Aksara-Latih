import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  Globe,
  GraduationCap,
  Hash,
  Image as ImageIcon,
  Info,
  KeyRound,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  ToggleRight,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import type {
  AiAccessStatusResponse,
  AiUsageStatus,
  DifficultyLevel,
  GenerationProgressState,
  LanguageMode,
  PracticeDraft,
  QuizConfig,
  StudyMode,
} from '../types/quiz';
import { CountdownOverlay } from './CountdownOverlay';
import { primeCountdownAudio, stopCountdownAudio } from '../utils/countdownAudio';
import {
  formatDateId,
  formatDifficultyLabel,
  formatDurationLabel,
  formatLanguageLabel,
  formatSeconds,
  formatStudyModeLabel,
  loadSavedAiAlias,
  saveAiAlias,
} from '../utils/storage';

interface SetupWorkspaceProps {
  initialConfig: QuizConfig;
  userName?: string;
  pendingDraft?: PracticeDraft | null;
  stagedExamsCount?: number;
  aiUsage: AiUsageStatus;
  accessStatus: AiAccessStatusResponse;
  isLoadingAccess?: boolean;
  isAdminAuthenticated?: boolean;
  soundEnabled: boolean;
  cooldownSeconds: number;
  isGenerating: boolean;
  generationStage: string;
  generationProgress?: GenerationProgressState | null;
  errorMessage: string | null;
  onStartGeneration: (config: QuizConfig, blueprintFiles: File[]) => void;
  onSubmitAccessRequest: (
    alias: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onRefreshAccess: () => void;
  onResumeDraft?: () => void;
  onDiscardDraft?: () => void;
  onGoToExamRoom?: () => void;
  onClearError: () => void;
}

type ActiveSheet =
  | 'count'
  | 'duration'
  | 'difficulty'
  | 'language'
  | 'advanced'
  | 'summary'
  | null;

const TOPIC_SUGGESTIONS: Array<{
  keyword: string;
  questionCount: number;
  durationMinutes: number;
  difficulty: DifficultyLevel;
  languageMode: LanguageMode;
}> = [
  {
    keyword: 'Analytical Exposition',
    questionCount: 10,
    durationMinutes: 15,
    difficulty: 'menengah',
    languageMode: 'en_id',
  },
  {
    keyword: 'Hukum Newton & Gerak',
    questionCount: 10,
    durationMinutes: 20,
    difficulty: 'menengah',
    languageMode: 'id',
  },
  {
    keyword: 'Penalaran Logika UTBK',
    questionCount: 20,
    durationMinutes: 25,
    difficulty: 'sulit',
    languageMode: 'id',
  },
  {
    keyword: 'Sistem Persamaan Linear',
    questionCount: 15,
    durationMinutes: 20,
    difficulty: 'campuran',
    languageMode: 'id',
  },
  {
    keyword: 'Bahasa Arab: Qiraah & Nahwu',
    questionCount: 10,
    durationMinutes: 15,
    difficulty: 'menengah',
    languageMode: 'ar_mix',
  },
  {
    keyword: 'Bahasa & Aksara Jawa',
    questionCount: 10,
    durationMinutes: 15,
    difficulty: 'menengah',
    languageMode: 'jv_mix',
  },
];

const QUESTION_COUNT_PRESETS = [5, 10, 20, 35, 50];
const DURATION_PRESETS = [10, 15, 30, 60, 0];
const ACCEPTED_FILE_EXTENSIONS =
  '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.odt,.odp,.ods,.txt,.md,.csv,.rtf,.png,.jpg,.jpeg,.webp';

const DIFFICULTY_OPTIONS: Array<{
  value: DifficultyLevel;
  label: string;
  description: string;
}> = [
  {
    value: 'dasar',
    label: 'Dasar',
    description: 'Fokus pemahaman konsep inti, definisi, dan penerapan langsung.',
  },
  {
    value: 'menengah',
    label: 'Menengah',
    description: 'Menguji aplikasi materi, analisis bacaan, dan inferensi.',
  },
  {
    value: 'sulit',
    label: 'Sulit / HOTS',
    description: 'Evaluasi mendalam dan penalaran tingkat tinggi.',
  },
  {
    value: 'campuran',
    label: 'Campuran',
    description: 'Distribusi bertahap mulai dari dasar hingga HOTS.',
  },
];

const ARAB_SUB_OPTIONS: Array<{
  value: Extract<LanguageMode, 'ar_full' | 'ar_mix'>;
  shortLabel: string;
  description: string;
}> = [
  {
    value: 'ar_full',
    shortLabel: 'Full Bahasa Arab',
    description: 'Seluruh soal, pilihan jawaban, & pembahasan berbahasa Arab berharakat lengkap (RTL).',
  },
  {
    value: 'ar_mix',
    shortLabel: 'Campuran Indonesia–Arab',
    description:
      'Menyesuaikan kisi-kisi yang diberikan (bisa mayoritas Arab jika kisi-kisi dominan Arab, tidak harus 50-50).',
  },
];

function isArabicMode(mode: LanguageMode): boolean {
  return mode === 'ar_full' || mode === 'ar_id' || mode === 'ar_mix';
}

function isJavaneseMode(mode: LanguageMode): boolean {
  return mode === 'jv_mix' || mode === 'jv_latin' || mode === 'jv_aksara';
}

function normalizeClientLanguageMode(mode: LanguageMode): LanguageMode {
  if (mode === 'jv_latin' || mode === 'jv_aksara') {
    return 'jv_mix';
  }
  if (mode === 'ar_id') {
    return 'ar_mix';
  }
  return mode;
}

function getCompactLanguageLabel(mode: LanguageMode): string {
  switch (mode) {
    case 'id':
      return 'Indonesia';
    case 'otomatis':
      return 'Otomatis';
    case 'en_id':
      return 'Inggris';
    case 'jv_mix':
    case 'jv_latin':
    case 'jv_aksara':
      return 'Jawa';
    case 'ar_full':
      return 'Arab · Full';
    case 'ar_id':
    case 'ar_mix':
      return 'Arab · Campuran';
    default:
      return 'Indonesia';
  }
}

function getLanguageDescription(mode: LanguageMode): string {
  switch (mode) {
    case 'id':
      return 'Seluruh soal, pilihan, dan pembahasan berbahasa Indonesia baku.';
    case 'en_id':
      return 'Soal & opsi Bahasa Inggris, pembahasan Bahasa Indonesia.';
    case 'jv_mix':
    case 'jv_latin':
    case 'jv_aksara':
      return 'Campuran terstruktur Bahasa Jawa (Latin) & Aksara Jawa Unicode yang bermakna dalam satu paket.';
    case 'ar_full':
      return 'Seluruh soal, pilihan, & pembahasan berbahasa Arab berharakat lengkap (RTL).';
    case 'ar_id':
    case 'ar_mix':
      return 'Campuran Indonesia–Arab berharakat yang porsinya mengikuti kisi-kisi atau materi (jika kisi-kisi dominan Arab, soal lebih banyak berbahasa Arab).';
    case 'otomatis':
    default:
      return 'Menyesuaikan topik secara otomatis; bahasa konsisten sepanjang paket.';
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SetupWorkspace({
  initialConfig,
  userName,
  pendingDraft,
  stagedExamsCount = 0,
  aiUsage,
  accessStatus,
  isLoadingAccess = false,
  isAdminAuthenticated = false,
  soundEnabled,
  cooldownSeconds,
  isGenerating,
  generationStage,
  generationProgress,
  errorMessage,
  onStartGeneration,
  onSubmitAccessRequest,
  onRefreshAccess,
  onResumeDraft,
  onDiscardDraft,
  onGoToExamRoom,
  onClearError,
}: SetupWorkspaceProps) {
  const [keyword, setKeyword] = useState(initialConfig.keyword);
  const [questionCount, setQuestionCount] = useState(initialConfig.questionCount);
  const [durationMinutes, setDurationMinutes] = useState(initialConfig.durationMinutes);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(initialConfig.difficulty);
  const [languageMode, setLanguageMode] = useState<LanguageMode>(() =>
    normalizeClientLanguageMode(initialConfig.languageMode)
  );
  const [studyMode, setStudyMode] = useState<StudyMode>(initialConfig.studyMode);
  const [allowComplexMcq, setAllowComplexMcq] = useState<boolean>(
    initialConfig.questionCount >= 40 && initialConfig.questionCount <= 50
      ? Boolean(initialConfig.allowComplexMcq)
      : false
  );
  const [allowTrueFalse, setAllowTrueFalse] = useState<boolean>(
    initialConfig.questionCount >= 40 && initialConfig.questionCount <= 50
      ? Boolean(initialConfig.allowTrueFalse)
      : false
  );
  const [includeDiagrams, setIncludeDiagrams] = useState<boolean>(
    initialConfig.includeDiagrams !== false
  );
  const [blueprintText, setBlueprintText] = useState(initialConfig.blueprintText || '');
  const [blueprintFiles, setBlueprintFiles] = useState<File[]>([]);
  const [blueprintTab, setBlueprintTab] = useState<'file' | 'text'>(
    initialConfig.blueprintText ? 'text' : 'file'
  );
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [genElapsedSec, setGenElapsedSec] = useState(0);

  useEffect(() => {
    if (!isGenerating) {
      setGenElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setGenElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [isViewportShrunk, setIsViewportShrunk] = useState(false);

  // AI Access Request Modal state
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [aliasInput, setAliasInput] = useState<string>(() => loadSavedAiAlias() || userName || '');
  const [reasonInput, setReasonInput] = useState('');
  const [requestError, setRequestError] = useState<string | null>(null);
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);

  // 5-second countdown before calling AI generation
  const [genCountdown, setGenCountdown] = useState(0);
  const [genCountdownPhaseId, setGenCountdownPhaseId] = useState('');
  const pendingGenPayloadRef = useRef<{
    config: QuizConfig;
    blueprintFiles: File[];
  } | null>(null);
  const onStartGenerationRef = useRef(onStartGeneration);
  onStartGenerationRef.current = onStartGeneration;

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Keyboard & WebView protection so sticky footer never covers virtual keyboards or active inputs
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let maxObservedHeight = Math.max(window.innerHeight, viewport.height);
    const handleResize = () => {
      if (viewport.height > maxObservedHeight) {
        maxObservedHeight = viewport.height;
      }
      const heightDiff = maxObservedHeight - viewport.height;
      setIsViewportShrunk(heightDiff > 150);
    };
    viewport.addEventListener('resize', handleResize);
    return () => viewport.removeEventListener('resize', handleResize);
  }, []);

  // Close open bottom sheet on Escape & prevent background scroll
  useEffect(() => {
    if (!activeSheet && !showRequestModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveSheet(null);
        setShowRequestModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeSheet, showRequestModal]);

  const hasActiveAccess =
    Boolean(isAdminAuthenticated) ||
    (accessStatus.status === 'active' && Boolean(accessStatus.activeGrant));
  const isPendingAccess = !isAdminAuthenticated && accessStatus.status === 'pending';

  // 5-second countdown interval before calling /api/quiz/generate
  useEffect(() => {
    if (genCountdown <= 0) return;
    const timer = window.setTimeout(() => {
      if (genCountdown <= 1) {
        const pending = pendingGenPayloadRef.current;
        pendingGenPayloadRef.current = null;
        setGenCountdown(0);
        if (pending && hasActiveAccess) {
          onStartGenerationRef.current(pending.config, pending.blueprintFiles);
        }
      } else {
        setGenCountdown((prev) => prev - 1);
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [genCountdown, hasActiveAccess]);

  // Cancel countdown automatically if access gets revoked/expired during wait
  useEffect(() => {
    if (genCountdown > 0 && !hasActiveAccess) {
      pendingGenPayloadRef.current = null;
      setGenCountdown(0);
      stopCountdownAudio();
    }
  }, [genCountdown, hasActiveAccess]);

  const isExtendedQuestionRange = questionCount >= 40 && questionCount <= 50;

  const updateQuestionCount = (nextCount: number) => {
    const clamped = Math.max(3, Math.min(50, Math.round(nextCount) || 3));
    setQuestionCount(clamped);
    if (clamped < 40 || clamped > 50) {
      setAllowComplexMcq(false);
      setAllowTrueFalse(false);
    }
  };

  const isUnlimitedAdmin = Boolean(isAdminAuthenticated || aiUsage.unlimited);
  const isDailyLimitReached = !isUnlimitedAdmin && aiUsage.remaining <= 0;
  const isCooldownActive = cooldownSeconds > 0;
  const hasBlueprint = blueprintText.trim().length > 0 || blueprintFiles.length > 0;
  const canGenerateNow =
    hasActiveAccess &&
    (keyword.trim().length > 0 || hasBlueprint) &&
    !isGenerating &&
    genCountdown === 0 &&
    !isDailyLimitReached &&
    !isCooldownActive;

  const usagePercent = isUnlimitedAdmin
    ? 0
    : aiUsage.limit > 0
      ? Math.min(100, Math.round((aiUsage.used / aiUsage.limit) * 100))
      : 0;

  const activeDifficulty =
    DIFFICULTY_OPTIONS.find((item) => item.value === difficulty) || DIFFICULTY_OPTIONS[1];

  const compactLanguageLabel = getCompactLanguageLabel(languageMode);
  const arabActive = isArabicMode(languageMode);
  const javaActive = isJavaneseMode(languageMode);

  const appendFiles = async (incomingList: FileList | File[] | null) => {
    if (!incomingList) return;
    const incoming = Array.isArray(incomingList) ? incomingList : Array.from(incomingList);
    if (incoming.length === 0) return;

    setFileNotice(null);
    if (errorMessage) onClearError();

    const oversized = incoming.filter((f) => f.size > 15 * 1024 * 1024);
    if (oversized.length > 0) {
      setFileNotice(`File "${oversized[0].name}" melebihi batas 15 MB per file.`);
      return;
    }

    // Eagerly read files into memory right when picked so Android WhatsApp/content://
    // temporary file permissions never fail mid-upload with ERR_UPLOAD_FILE_CHANGED / Failed to fetch.
    const bufferedIncoming: File[] = [];
    let failedReadName: string | null = null;
    for (const file of incoming) {
      try {
        const buffer = await file.arrayBuffer();
        bufferedIncoming.push(
          new File([buffer], file.name, {
            type: file.type || 'application/octet-stream',
            lastModified: file.lastModified || Date.now(),
          })
        );
      } catch {
        failedReadName = file.name;
      }
    }

    if (failedReadName && bufferedIncoming.length === 0) {
      setFileNotice(
        `File "${failedReadName}" tidak dapat dibaca dari penyimpanan HP (izin file sementara kedaluwarsa). Simpan dulu ke folder Download lalu lampirkan ulang.`
      );
      return;
    }

    setBlueprintFiles((prev) => {
      const merged = [...prev];
      for (const file of bufferedIncoming) {
        const duplicate = merged.some(
          (item) => item.name === file.name && item.size === file.size
        );
        if (!duplicate && merged.length < 5) {
          merged.push(file);
        }
      }
      if (prev.length + bufferedIncoming.length > 5) {
        setFileNotice('Maksimal 5 file kisi-kisi yang dapat dilampirkan.');
      } else if (failedReadName) {
        setFileNotice(
          `Sebagian file ("${failedReadName}") gagal dibaca dari HP. Coba simpan ke folder Download lalu lampirkan ulang.`
        );
      }
      return merged;
    });
    setBlueprintTab('file');
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    void appendFiles(picked);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (!isGenerating) {
      const dropped = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      void appendFiles(dropped);
    }
  };

  const removeFile = (index: number) => {
    setBlueprintFiles((prev) => prev.filter((_, idx) => idx !== index));
    setFileNotice(null);
  };

  const openRequestModal = () => {
    setRequestError(null);
    setAliasInput((prev) => prev || loadSavedAiAlias() || userName || '');
    setShowRequestModal(true);
  };

  const handleRequestAccessSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedAlias = aliasInput.replace(/\s+/g, ' ').trim();
    if (cleanedAlias.length < 3 || cleanedAlias.length > 30) {
      setRequestError('Nama alias wajib diisi antara 3 sampai 30 karakter.');
      return;
    }
    setRequestError(null);
    setIsSubmittingRequest(true);
    try {
      const result = await onSubmitAccessRequest(cleanedAlias, reasonInput.trim());
      if (!result.ok) {
        setRequestError(result.error || 'Gagal mengirim permintaan akses.');
        return;
      }
      saveAiAlias(cleanedAlias);
      setReasonInput('');
      setShowRequestModal(false);
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const handleCancelGenCountdown = () => {
    pendingGenPayloadRef.current = null;
    setGenCountdown(0);
    stopCountdownAudio();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!hasActiveAccess) {
      if (!isPendingAccess) {
        openRequestModal();
      }
      return;
    }
    if (!canGenerateNow) return;

    const effectiveKeyword = (
      keyword.trim() ||
      (blueprintFiles.length > 0
        ? `Kisi-kisi: ${blueprintFiles[0].name.replace(/\.[^.]+$/, '')}`
        : 'Latihan Kisi-kisi Guru')
    ).slice(0, 180);

    const payloadConfig: QuizConfig = {
      keyword: effectiveKeyword,
      questionCount,
      durationMinutes,
      difficulty,
      languageMode: normalizeClientLanguageMode(languageMode),
      studyMode,
      allowComplexMcq: isExtendedQuestionRange ? allowComplexMcq : false,
      allowTrueFalse: isExtendedQuestionRange ? allowTrueFalse : false,
      includeDiagrams,
      blueprintText: blueprintText.trim(),
      blueprintFileNames: blueprintFiles.map((f) => f.name),
    };

    primeCountdownAudio();
    pendingGenPayloadRef.current = {
      config: payloadConfig,
      blueprintFiles: [...blueprintFiles],
    };
    setGenCountdownPhaseId(`gen_${Date.now()}`);
    setGenCountdown(5);
  };

  const applyPreset = (preset: (typeof TOPIC_SUGGESTIONS)[number]) => {
    setKeyword(preset.keyword);
    updateQuestionCount(preset.questionCount);
    setDurationMinutes(preset.durationMinutes);
    setDifficulty(preset.difficulty);
    setLanguageMode(normalizeClientLanguageMode(preset.languageMode));
    if (errorMessage) onClearError();
  };

  const resetAdvancedToDefault = () => {
    setStudyMode('ujian');
    setIncludeDiagrams(true);
    setAllowComplexMcq(false);
    setAllowTrueFalse(false);
  };

  const secondsPerQuestion =
    durationMinutes > 0 ? Math.round((durationMinutes * 60) / questionCount) : 0;

  const questionMixSummary = (() => {
    if (!isExtendedQuestionRange) return `${questionCount} PG A–E`;
    const parts: string[] = [];
    if (allowComplexMcq) parts.push('maks. 5 PG Kompleks');
    if (allowTrueFalse) parts.push('maks. 10 Benar/Salah');
    if (parts.length === 0) return `${questionCount} PG A–E`;
    return `${questionCount} Soal (PG A–E + ${parts.join(' + ')})`;
  })();

  const blueprintSummaryText = (() => {
    const parts: string[] = [];
    if (blueprintText.trim()) parts.push('Teks kisi-kisi');
    if (blueprintFiles.length > 0) parts.push(`${blueprintFiles.length} file`);
    return parts.length > 0 ? parts.join(' + ') : 'Tidak dilampirkan';
  })();

  const advancedSummaryLine = (() => {
    const parts = [
      studyMode === 'ujian' ? 'Mode Ujian' : 'Mode Belajar',
      includeDiagrams ? 'Diagram Aktif' : 'Tanpa Diagram',
    ];
    if (isExtendedQuestionRange && (allowComplexMcq || allowTrueFalse)) {
      const types: string[] = [];
      if (allowComplexMcq) types.push('PG Kompleks');
      if (allowTrueFalse) types.push('Benar/Salah');
      parts.push(types.join(' & '));
    }
    return parts.join(' · ');
  })();

  const isAdvancedCustomized =
    studyMode !== 'ujian' || !includeDiagrams || allowComplexMcq || allowTrueFalse;

  const draftAnsweredCount = pendingDraft
    ? pendingDraft.quiz.questions.filter(
        (q) =>
          pendingDraft.answers[q.id] !== undefined &&
          pendingDraft.answers[q.id] !== null
      ).length
    : 0;
  const draftTotalQuestions = pendingDraft ? pendingDraft.quiz.questions.length : 0;

  const hideStickyFooter =
    isInputFocused ||
    isViewportShrunk ||
    activeSheet !== null ||
    showRequestModal ||
    genCountdown > 0;

  return (
    <main className="mx-auto max-w-6xl px-3.5 pt-3.5 pb-24 sm:px-6 sm:pt-5 lg:py-7 lg:pb-10">
      {/* Compact Draft Recovery Banner */}
      {pendingDraft && onResumeDraft && onDiscardDraft && (
        <section
          aria-label="Draft latihan belum selesai"
          className="mb-3 rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-3 sm:mb-4 sm:px-4"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[var(--accent-text)]">
                Sesi Tersimpan · {formatDateId(pendingDraft.savedAt)}
              </p>
              <h2 className="mt-0.5 truncate text-sm font-bold text-[var(--text-primary)]">
                {pendingDraft.quiz.title}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                {draftAnsweredCount}/{draftTotalQuestions} terjawab · #
                {pendingDraft.currentIndex + 1} ·{' '}
                {pendingDraft.config.durationMinutes > 0
                  ? `Sisa ${formatSeconds(pendingDraft.remainingSeconds)}`
                  : `Berjalan ${formatSeconds(pendingDraft.elapsedSeconds)}`}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onResumeDraft}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Lanjutkan</span>
              </button>
              <button
                type="button"
                onClick={onDiscardDraft}
                className="min-h-[38px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
              >
                Buang Draft
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Compact Staged Exam Queue Notice */}
      {stagedExamsCount > 0 && onGoToExamRoom && (
        <section
          aria-label="Paket soal tersimpan di Ruang Ujian"
          className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 sm:mb-4 sm:px-4"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] shrink-0">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)] sm:text-sm">
                {stagedExamsCount} paket siap di Ruang Ujian
              </p>
              <p className="truncate text-[11px] text-[var(--text-secondary)]">
                Paket belum dikerjakan tetap aman saat buat soal baru.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToExamRoom}
            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)] whitespace-nowrap shrink-0"
          >
            <span>Buka</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </section>
      )}

      {/* Compact Page Title */}
      <div className="mb-3.5 flex items-center justify-between gap-3 sm:mb-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] shrink-0 sm:h-10 sm:w-10">
            <BookOpen className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
              Buat Latihan Soal
            </h1>
            <p className="text-xs text-[var(--text-secondary)] sm:text-sm">
              {userName
                ? `Halo, ${userName} · Atur materi dan pengaturan latihan`
                : 'Atur materi dan pengaturan latihan'}
            </p>
          </div>
        </div>

        {/* Compact Mobile Quota / Access Indicator */}
        {isAdminAuthenticated ? (
          <div className="rounded-xl border border-[var(--success-border)]/50 bg-[var(--success-soft)] px-3 py-1.5 text-right lg:hidden shrink-0">
            <p className="text-[10px] font-semibold text-[var(--success)]">Akses Admin</p>
            <p className="font-mono text-xs font-bold text-[var(--text-primary)] tabular-nums">
              Tanpa batas
            </p>
          </div>
        ) : hasActiveAccess && accessStatus.activeGrant ? (
          <div className="rounded-xl border border-[var(--success-border)]/50 bg-[var(--success-soft)] px-3 py-1.5 text-right lg:hidden shrink-0">
            <p className="text-[10px] font-semibold text-[var(--success)]">Akses AI Aktif</p>
            <p className="font-mono text-xs font-bold text-[var(--text-primary)] tabular-nums">
              {accessStatus.activeGrant.remainingQuota}/{accessStatus.activeGrant.initialQuota} paket
            </p>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (isPendingAccess) {
                onRefreshAccess();
              } else {
                openRequestModal();
              }
            }}
            className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-right lg:hidden shrink-0"
          >
            <p className="text-[10px] font-semibold text-[var(--accent-text)]">
              {isPendingAccess ? 'Menunggu' : 'Akses AI'}
            </p>
            <p className="text-xs font-bold text-[var(--text-primary)]">
              {isPendingAccess ? 'Periksa Status' : 'Minta Akses'}
            </p>
          </button>
        )}
      </div>

      {/* AI ACCESS GATE STATUS BANNER */}
      {isAdminAuthenticated ? (
        <section
          aria-label="Status akses admin aktif"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--success-border)]/40 bg-[var(--success-soft)]/70 px-3.5 py-2.5 text-xs sm:mb-4 sm:px-4"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck
              className="h-4 w-4 shrink-0 text-[var(--success)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-semibold text-[var(--text-primary)]">
                Akses Admin Aktif · Buat Soal Tanpa Pengajuan
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Login admin terverifikasi · Kuota buat soal: Tanpa batas harian
              </p>
            </div>
          </div>
        </section>
      ) : accessStatus.status === 'active' && accessStatus.activeGrant ? (
        <section
          aria-label="Status akses AI aktif"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--success-border)]/40 bg-[var(--success-soft)]/70 px-3.5 py-2.5 text-xs sm:mb-4 sm:px-4"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2
              className="h-4 w-4 shrink-0 text-[var(--success)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-semibold text-[var(--text-primary)]">
                Akses AI Aktif · Sisa{' '}
                <span className="font-mono tabular-nums">
                  {accessStatus.activeGrant.remainingQuota}/{accessStatus.activeGrant.initialQuota}
                </span>{' '}
                paket
              </p>
              <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                Berlaku s/d {formatDateId(accessStatus.activeGrant.expiresAt)} · Limit harian:{' '}
                {aiUsage.remaining}/{aiUsage.limit}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshAccess}
            disabled={isLoadingAccess}
            className="min-h-[32px] inline-flex items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0"
          >
            <RefreshCw
              className={`h-3 w-3 ${isLoadingAccess ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Segarkan</span>
          </button>
        </section>
      ) : accessStatus.status === 'pending' && accessStatus.latestRequest ? (
        <section
          aria-label="Status permintaan akses AI menunggu persetujuan"
          className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--warning-border)]/60 bg-[var(--warning-soft)] px-3.5 py-3 text-xs sm:mb-4 sm:px-4"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <Clock
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-bold text-[var(--text-primary)]">
                Menunggu Persetujuan Admin
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                Alias: <strong className="text-[var(--text-primary)]">{accessStatus.latestRequest.alias}</strong> ·{' '}
                <span className="font-mono">{accessStatus.latestRequest.id}</span> ·{' '}
                {formatDateId(accessStatus.latestRequest.createdAt)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshAccess}
            disabled={isLoadingAccess}
            className="min-h-[34px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--warning-border)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingAccess ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Cek Status</span>
          </button>
        </section>
      ) : (
        <section
          aria-label="Permintaan akses generate soal AI"
          className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)]/70 px-3.5 py-3 text-xs sm:mb-4 sm:px-4"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <KeyRound
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-bold text-[var(--text-primary)]">
                {accessStatus.status === 'rejected'
                  ? 'Permintaan Akses AI Ditolak'
                  : accessStatus.status === 'revoked'
                    ? 'Akses AI Telah Dicabut Admin'
                    : accessStatus.status === 'expired'
                      ? 'Masa Berlaku Akses AI Habis'
                      : accessStatus.status === 'exhausted'
                        ? 'Kuota Paket AI Anda Habis'
                        : 'Akses Generate AI Diperlukan'}
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {accessStatus.status === 'rejected' && accessStatus.latestRequest?.rejectionReason
                  ? `Catatan admin: ${accessStatus.latestRequest.rejectionReason}`
                  : 'Ajukan permintaan akses ke admin agar dapat membuat paket soal AI baru. Paket di Ruang Ujian & Riwayat tetap terbuka.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={openRequestModal}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {accessStatus.status === 'none' ? 'Minta Akses AI' : 'Minta Akses Ulang'}
            </span>
          </button>
        </section>
      )}

      {/* Cooldown / Limit / Error Notices */}
      {isCooldownActive && (
        <div
          role="status"
          aria-live="polite"
          className="mb-3 flex items-start gap-2.5 rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning)]"
        >
          <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="text-[var(--text-primary)]">
            <p className="font-semibold">
              Batas sementara AI tercapai — tunggu{' '}
              <span className="font-mono font-bold tabular-nums">
                {formatSeconds(cooldownSeconds)}
              </span>
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              Tombol Lanjut ke Ujian aktif kembali otomatis setelah hitung mundur selesai.
            </p>
          </div>
        </div>
      )}

      {isDailyLimitReached && !isCooldownActive && hasActiveAccess && (
        <div
          role="status"
          className="mb-3 flex items-start gap-2.5 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="text-[var(--text-primary)]">
            <p className="font-semibold">
              Batas buat soal harian habis ({aiUsage.used}/{aiUsage.limit} kali)
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              Reset otomatis {formatDateId(aiUsage.resetAt)}. Sesi di Ruang Ujian & Riwayat tetap
              dapat dikerjakan tanpa kuota.
            </p>
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mb-3 flex items-start justify-between gap-3 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs sm:text-sm text-[var(--danger)]"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Gagal menyusun soal</p>
              <p className="mt-0.5 text-xs opacity-90">{errorMessage}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClearError}
            className="min-h-[32px] px-2 text-xs font-semibold underline whitespace-nowrap shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      <form id="setup-quiz-form" onSubmit={handleSubmit}>
        {/* Keep single hidden file input always mounted so both empty & attached states work */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_FILE_EXTENSIONS}
          onChange={handleFileChange}
          disabled={isGenerating}
          className="sr-only"
          aria-label="Unggah file kisi-kisi guru"
        />

        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12 lg:items-start lg:gap-6">
          {/* LEFT COLUMN: 1. Materi, 2. Pengaturan Latihan, 3. Pengaturan Lanjutan */}
          <div className="space-y-3.5 lg:col-span-7">
            {/* GROUP 1: MATERI */}
            <section
              aria-labelledby="section-materi"
              onDragOver={(e) => {
                e.preventDefault();
                if (!isGenerating) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-2xl border bg-[var(--bg-surface)] p-4 transition-colors sm:p-5 ${
                isDragging ? 'border-[var(--accent)] bg-[var(--accent-soft)]/30' : 'border-[var(--border-hairline)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  <h2 id="section-materi" className="text-sm font-bold text-[var(--text-primary)] sm:text-base">
                    Materi
                  </h2>
                </div>
                {hasBlueprint && (
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Topik opsional (kisi-kisi terisi)
                  </span>
                )}
              </div>

              <div className="mt-2.5">
                <label htmlFor="topic-keyword" className="sr-only">
                  Kata Kunci Materi
                </label>
                <input
                  id="topic-keyword"
                  type="text"
                  maxLength={200}
                  value={keyword}
                  onFocus={() => setIsInputFocused(true)}
                  onBlur={() => setIsInputFocused(false)}
                  onChange={(e) => {
                    setKeyword(e.target.value);
                    if (errorMessage) onClearError();
                  }}
                  placeholder="Kata kunci, topik, atau sub-konsep..."
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/60 px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20"
                  disabled={isGenerating}
                />

                {/* Compact Quick-Pick Preset Scroller */}
                <div className="mt-2.5 flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap shrink-0">
                    Coba:
                  </span>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                    {TOPIC_SUGGESTIONS.map((item) => {
                      const active =
                        keyword.trim().toLowerCase() === item.keyword.toLowerCase();
                      return (
                        <button
                          key={item.keyword}
                          type="button"
                          disabled={isGenerating}
                          onClick={() => applyPreset(item)}
                          className={`min-h-[30px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {item.keyword}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Compact Kisi-kisi Guru Row */}
              <div className="mt-3 border-t border-[var(--border-hairline)] pt-3">
                {blueprintTab === 'file' ? (
                  blueprintFiles.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText
                          className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[var(--text-primary)] sm:text-sm">
                            Kisi-kisi Guru{' '}
                            <span className="font-normal text-[var(--text-muted)]">(Opsional)</span>
                          </p>
                          <p className="text-[11px] text-[var(--text-secondary)]">
                            PDF, Word, PPT, Excel, atau Foto
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={() => fileInputRef.current?.click()}
                          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap"
                        >
                          <Upload className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                          <span>Upload</span>
                        </button>
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={() => setBlueprintTab('text')}
                          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap"
                        >
                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Tempel{blueprintText.trim() ? ' ✓' : ''}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Compact Attached Files View — replaces the upload area once file(s) are chosen */
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <CheckCircle2
                            className="h-4 w-4 shrink-0 text-[var(--success)]"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-semibold text-[var(--text-primary)] sm:text-sm">
                            Kisi-kisi Guru
                          </span>
                          <span className="font-mono text-xs font-semibold text-[var(--success)] tabular-nums">
                            {blueprintFiles.length}/5 file
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {blueprintFiles.length < 5 && (
                            <button
                              type="button"
                              disabled={isGenerating}
                              onClick={() => fileInputRef.current?.click()}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap"
                            >
                              <Upload className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                              <span>Tambah</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isGenerating}
                            onClick={() => setBlueprintTab('text')}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap"
                          >
                            <span>Tempel{blueprintText.trim() ? ' ✓' : ''}</span>
                          </button>
                        </div>
                      </div>

                      <ul
                        className="mt-2 space-y-1.5"
                        aria-label="Daftar file kisi-kisi terlampir"
                      >
                        {blueprintFiles.map((file, idx) => (
                          <li
                            key={`${file.name}-${file.size}`}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/65 px-2.5 py-1.5 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <FileText
                                className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
                                aria-hidden="true"
                              />
                              <span className="truncate font-medium text-[var(--text-primary)]">
                                {file.name}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                                ({formatFileSize(file.size)})
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={isGenerating}
                              onClick={() => removeFile(idx)}
                              aria-label={`Hapus file ${file.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--danger)] shrink-0"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                ) : (
                  /* Paste Text Mode */
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="blueprint-text"
                        className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] sm:text-sm"
                      >
                        <FileText className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>Teks Kisi-kisi Guru</span>
                      </label>
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => setBlueprintTab('file')}
                        className="min-h-[32px] inline-flex items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap"
                      >
                        <Upload className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>
                          Upload File{blueprintFiles.length > 0 ? ` (${blueprintFiles.length})` : ''}
                        </span>
                      </button>
                    </div>
                    <textarea
                      id="blueprint-text"
                      rows={3}
                      maxLength={120000}
                      value={blueprintText}
                      disabled={isGenerating}
                      onFocus={() => setIsInputFocused(true)}
                      onBlur={() => setIsInputFocused(false)}
                      onChange={(e) => {
                        setBlueprintText(e.target.value);
                        if (errorMessage) onClearError();
                      }}
                      placeholder="Tempel indikator soal, kompetensi dasar, atau catatan kisi-kisi guru..."
                      className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/60 px-3 py-2 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20"
                    />
                    <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                      <span>{blueprintFiles.length > 0 ? `${blueprintFiles.length} file juga terlampir` : 'Opsional'}</span>
                      <span
                        className={`font-mono tabular-nums ${
                          blueprintText.length >= 108000 ? 'font-semibold text-[var(--warning)]' : ''
                        }`}
                      >
                        {blueprintText.length.toLocaleString('id-ID')} / 120.000
                      </span>
                    </div>
                  </div>
                )}

                {fileNotice && (
                  <p className="mt-2 text-xs font-medium text-[var(--warning)]">{fileNotice}</p>
                )}
              </div>
            </section>

            {/* GROUP 2: PENGATURAN LATIHAN (Compact 2x2 Tile Grid) */}
            <section
              aria-labelledby="section-pengaturan"
              className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal
                    className="h-4 w-4 text-[var(--accent-text)]"
                    aria-hidden="true"
                  />
                  <h2
                    id="section-pengaturan"
                    className="text-sm font-bold text-[var(--text-primary)] sm:text-base"
                  >
                    Pengaturan Latihan
                  </h2>
                </div>
                <span className="text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                  {durationMinutes > 0 ? `~${secondsPerQuestion} dtk/soal` : 'Waktu bebas'}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2.5">
                {/* Tile 1: Jumlah Soal */}
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setActiveSheet('count')}
                  className="min-h-[60px] flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 px-3 py-2.5 text-left transition-all hover:border-[var(--accent-border)] active:scale-[0.98]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Hash className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
                        Jumlah Soal
                      </p>
                      <p className="truncate text-sm font-bold text-[var(--text-primary)] tabular-nums">
                        {questionCount} soal
                      </p>
                    </div>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </button>

                {/* Tile 2: Waktu Pengerjaan */}
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setActiveSheet('duration')}
                  className="min-h-[60px] flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 px-3 py-2.5 text-left transition-all hover:border-[var(--accent-border)] active:scale-[0.98]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Clock className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
                        Waktu
                      </p>
                      <p className="truncate text-sm font-bold text-[var(--text-primary)] tabular-nums">
                        {durationMinutes === 0 ? 'Bebas' : `${durationMinutes} menit`}
                      </p>
                    </div>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </button>

                {/* Tile 3: Tingkat Kesulitan */}
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setActiveSheet('difficulty')}
                  className="min-h-[60px] flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 px-3 py-2.5 text-left transition-all hover:border-[var(--accent-border)] active:scale-[0.98]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <BarChart3
                      className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
                        Kesulitan
                      </p>
                      <p className="truncate text-sm font-bold text-[var(--text-primary)]">
                        {activeDifficulty.label}
                      </p>
                    </div>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </button>

                {/* Tile 4: Bahasa Soal */}
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setActiveSheet('language')}
                  className="min-h-[60px] flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 px-3 py-2.5 text-left transition-all hover:border-[var(--accent-border)] active:scale-[0.98]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Globe className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
                        Bahasa Soal
                      </p>
                      <p className="truncate text-sm font-bold text-[var(--text-primary)]">
                        {compactLanguageLabel}
                      </p>
                    </div>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </button>
              </div>

              {/* Arabic Format Quick Switcher — strictly visible ONLY when Arab is active */}
              {arabActive && (
                <div className="mt-2.5 rounded-xl border border-[var(--accent-border)]/60 bg-[var(--accent-soft)]/50 p-2">
                  <p className="mb-1.5 px-1 text-[11px] font-semibold text-[var(--accent-text)]">
                    Format Bahasa Arab
                  </p>
                  <div className="grid grid-cols-3 gap-1">
                    {ARAB_SUB_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={isGenerating}
                        onClick={() => setLanguageMode(opt.value)}
                        className={`min-h-[34px] rounded-lg px-1.5 text-[11px] font-medium transition-colors ${
                          languageMode === opt.value
                            ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold shadow-xs'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* GROUP 3: PENGATURAN LANJUTAN (Trigger Card -> Bottom Sheet / Modal) */}
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => setActiveSheet('advanced')}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3.5 text-left transition-all hover:border-[var(--accent-border)] active:scale-[0.99]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--accent-border)]/50 bg-[var(--accent-soft)] text-[var(--accent-text)] shrink-0">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--text-primary)]">
                    Pengaturan Lanjutan
                  </p>
                  <p className="truncate text-xs text-[var(--text-secondary)]">
                    {advancedSummaryLine}
                  </p>
                </div>
              </div>
              <ChevronRight
                className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
                aria-hidden="true"
              />
            </button>

            {isGenerating && (() => {
              const stepOrder: Array<{ id: string; label: string; minPercent: number }> = [
                { id: 'reading_docs', label: 'Baca Dokumen', minPercent: 10 },
                { id: 'indexing_rag', label: 'Hybrid RAG', minPercent: 22 },
                { id: 'generating_batch', label: 'Susun Soal', minPercent: 44 },
                { id: 'verifying_dedup', label: 'Verifikasi', minPercent: 88 },
              ];
              const pct = Math.max(6, Math.min(100, generationProgress?.percent ?? 14));
              const activeLabel =
                generationProgress?.label ||
                generationStage ||
                'AI sedang merancang soal, kunci jawaban, dan pembahasan...';
              const activeDetail = generationProgress?.detail;
              return (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5 sm:p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Loader2
                        className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--accent-text)]"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                          {activeLabel}
                        </p>
                        {activeDetail && (
                          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                            {activeDetail}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 font-mono text-xs tabular-nums">
                      <span className="text-[var(--text-secondary)]">
                        {formatSeconds(genElapsedSec)}
                      </span>
                      <span className="font-bold text-[var(--accent-text)]">{pct}%</span>
                    </div>
                  </div>

                  <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-500 ease-out"
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="mt-2.5 grid grid-cols-4 gap-1.5">
                    {stepOrder.map((st, idx) => {
                      const nextThreshold = stepOrder[idx + 1]?.minPercent ?? 101;
                      const isDone = pct >= nextThreshold;
                      const isActive = !isDone && pct >= st.minPercent;
                      return (
                        <div
                          key={st.id}
                          className={`rounded-lg border px-2 py-1 text-center text-[10px] font-semibold transition-colors ${
                            isDone
                              ? 'border-[var(--success-border)]/60 bg-[var(--success-soft)] text-[var(--success)]'
                              : isActive
                                ? 'border-[var(--accent-border)] bg-[var(--bg-surface)] text-[var(--accent-text)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]/45 text-[var(--text-muted)]'
                          }`}
                        >
                          {st.label}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* RIGHT COLUMN / MOBILE BOTTOM SUMMARY: Compact Ringkasan Latihan */}
          <aside className="lg:col-span-5">
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-[var(--text-primary)] tabular-nums">
                      Ringkasan: {questionCount} soal ·{' '}
                      {durationMinutes === 0 ? 'Tanpa Batas' : `${durationMinutes} menit`} ·{' '}
                      {activeDifficulty.label}
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Bahasa: {compactLanguageLabel} ·{' '}
                      {studyMode === 'ujian' ? 'Mode Ujian' : 'Mode Belajar'}
                      {includeDiagrams ? ' · Diagram Aktif' : ''}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveSheet('summary')}
                  className="min-h-[34px] inline-flex items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap shrink-0"
                >
                  <Eye className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                  <span>Lihat Detail</span>
                </button>
              </div>

              {/* Desktop Quota & Primary CTA (Mobile uses sticky bottom bar) */}
              <div className="mt-4 hidden border-t border-[var(--border-hairline)] pt-4 lg:block">
                {isAdminAuthenticated ? (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[var(--text-primary)]">
                        Mode Admin Login
                      </span>
                      <span className="font-mono font-bold text-[var(--success)]">
                        Langsung Aktif
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[var(--text-secondary)]">Kuota Harian</span>
                      <span className="font-mono font-bold text-[var(--success)]">
                        Tanpa Batas
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Sesi admin bebas membuat soal tanpa limit harian dan tanpa pengajuan akses.
                    </p>
                  </div>
                ) : hasActiveAccess && accessStatus.activeGrant ? (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[var(--text-primary)]">
                        Kuota Paket AI Disetujui
                      </span>
                      <span className="font-mono font-bold text-[var(--success)] tabular-nums">
                        Sisa {accessStatus.activeGrant.remainingQuota} /{' '}
                        {accessStatus.activeGrant.initialQuota}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[var(--text-secondary)]">Kuota Harian</span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          isDailyLimitReached
                            ? 'text-[var(--danger)]'
                            : 'text-[var(--accent-text)]'
                        }`}
                      >
                        {aiUsage.used} / {aiUsage.limit} kali
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-hairline)]">
                      <div
                        className={`h-full transition-all duration-200 ${
                          isDailyLimitReached
                            ? 'bg-[var(--danger)]'
                            : usagePercent >= 80
                              ? 'bg-[var(--warning)]'
                              : 'bg-[var(--accent)]'
                        }`}
                        style={{ width: `${usagePercent}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      Berlaku s/d {formatDateId(accessStatus.activeGrant.expiresAt)}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 p-3.5 text-xs">
                    <p className="font-semibold text-[var(--text-primary)]">
                      {isPendingAccess
                        ? 'Menunggu Persetujuan Admin'
                        : 'Akses Generate AI Belum Aktif'}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {isPendingAccess
                        ? 'Permintaan Anda sedang ditinjau oleh admin. Status akan diperbarui otomatis.'
                        : 'Klik tombol di bawah untuk meminta akses pembuatan paket soal AI.'}
                    </p>
                  </div>
                )}

                {hasActiveAccess ? (
                  <button
                    type="submit"
                    disabled={!canGenerateNow}
                    className="mt-4 min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isGenerating ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span className="tabular-nums">
                          Menyusun Soal ({generationProgress?.percent ?? 10}%)
                        </span>
                      </>
                    ) : isCooldownActive ? (
                      <span>Tunggu {cooldownSeconds} detik...</span>
                    ) : isDailyLimitReached ? (
                      <span>
                        Kuota Harian Habis ({aiUsage.used}/{aiUsage.limit})
                      </span>
                    ) : (
                      <>
                        <span>Lanjut ke Ujian</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isPendingAccess}
                    onClick={openRequestModal}
                    className="mt-4 min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isPendingAccess ? 'Menunggu Persetujuan Admin' : 'Minta Akses AI'}
                    </span>
                  </button>
                )}
                <p className="mt-2 text-center text-xs text-[var(--text-secondary)]">
                  Paket soal otomatis masuk ke Ruang Ujian setelah dibuat.
                </p>
              </div>
            </div>
          </aside>
        </div>

        {/* Sticky Mobile/Tablet Bottom Footer — compact height, hidden cleanly while keyboard or sheet is active */}
        <div
          className={`fixed bottom-0 left-0 right-0 z-20 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-3.5 pt-2 backdrop-blur-md transition-transform duration-150 lg:hidden pb-safe ${
            hideStickyFooter ? 'translate-y-full pointer-events-none' : 'translate-y-0'
          }`}
        >
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[var(--text-primary)] tabular-nums">
                {questionCount} Soal ·{' '}
                {durationMinutes === 0 ? 'Bebas' : `${durationMinutes} mnt`}
              </p>
              <p className="truncate text-[11px] text-[var(--text-secondary)] tabular-nums">
                {isAdminAuthenticated
                  ? `${activeDifficulty.label} · ${compactLanguageLabel} · Mode Admin (Tanpa batas)`
                  : hasActiveAccess && accessStatus.activeGrant
                    ? `${activeDifficulty.label} · ${compactLanguageLabel} · Paket ${accessStatus.activeGrant.remainingQuota}/${accessStatus.activeGrant.initialQuota}`
                    : isPendingAccess
                      ? 'Status: Menunggu persetujuan admin'
                      : 'Akses AI diperlukan untuk generate'}
              </p>
            </div>
            {hasActiveAccess ? (
              <button
                type="submit"
                disabled={!canGenerateNow}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span className="tabular-nums">
                      {generationProgress?.percent ? `${generationProgress.percent}%` : 'Menyusun...'}
                    </span>
                  </>
                ) : isCooldownActive ? (
                  <span className="tabular-nums">Tunggu {cooldownSeconds}d</span>
                ) : isDailyLimitReached ? (
                  <span>Kuota Habis</span>
                ) : (
                  <>
                    <span>Lanjut ke Ujian</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={isPendingAccess}
                onClick={openRequestModal}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                <span>{isPendingAccess ? 'Menunggu...' : 'Minta Akses AI'}</span>
              </button>
            )}
          </div>
        </div>
      </form>

      {/* 5-SECOND COUNTDOWN BEFORE AI GENERATION */}
      <CountdownOverlay
        open={genCountdown > 0}
        phaseId={genCountdownPhaseId}
        secondsLeft={genCountdown}
        totalSeconds={5}
        title="Menyiapkan Generate Soal AI"
        subtitle="AI akan mulai menyusun paket soal setelah hitung mundur selesai."
        soundEnabled={soundEnabled}
        allowCancel
        cancelLabel="Batalkan Generate"
        onCancel={handleCancelGenCountdown}
      />

      {/* MODAL / BOTTOM SHEET: FORM MINTA AKSES AI */}
      {showRequestModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Form permintaan akses AI"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setShowRequestModal(false)}
        >
          <form
            onSubmit={handleRequestAccessSubmit}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] w-full overflow-y-auto rounded-t-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 pt-3.5 pb-6 shadow-2xl sm:max-w-md sm:rounded-2xl sm:p-5"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />

            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                <h3 className="text-base font-bold text-[var(--text-primary)]">
                  Minta Akses Generate AI
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRequestModal(false)}
                aria-label="Tutup form permintaan akses"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              <div>
                <label
                  htmlFor="ai-access-alias"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Nama Alias (Wajib · 3–30 karakter)
                </label>
                <input
                  id="ai-access-alias"
                  type="text"
                  minLength={3}
                  maxLength={30}
                  required
                  value={aliasInput}
                  onChange={(e) => {
                    setAliasInput(e.target.value);
                    if (requestError) setRequestError(null);
                  }}
                  placeholder="Contoh: Raka XII-IPA"
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20"
                />
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                  Disimpan lokal agar tidak perlu diisi ulang dan hanya terlihat oleh admin.
                </p>
              </div>

              <div>
                <label
                  htmlFor="ai-access-reason"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Alasan Meminta Akses (Opsional)
                </label>
                <textarea
                  id="ai-access-reason"
                  rows={2}
                  maxLength={300}
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  placeholder="Misalnya: Persiapan tryout minggu ini..."
                  className="mt-1.5 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-3.5 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20"
                />
              </div>

              {requestError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{requestError}</span>
                </div>
              )}
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setShowRequestModal(false)}
                className="min-h-[44px] flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)]"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSubmittingRequest}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {isSubmittingRequest ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Mengirim...</span>
                  </>
                ) : (
                  <span>Kirim Permintaan</span>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* BOTTOM SHEETS / MODALS FOR COMPACT EDITORS, ADVANCED SETTINGS & FULL SUMMARY */}
      {activeSheet && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setActiveSheet(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] w-full overflow-y-auto rounded-t-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pt-3 pb-6 shadow-2xl sm:max-w-lg sm:rounded-2xl sm:p-5"
          >
            {/* Mobile drag handle */}
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />

            {/* Sheet Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center gap-2 min-w-0">
                {activeSheet === 'count' && (
                  <Hash className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                )}
                {activeSheet === 'duration' && (
                  <Clock className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                )}
                {activeSheet === 'difficulty' && (
                  <BarChart3 className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                )}
                {activeSheet === 'language' && (
                  <Globe className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                )}
                {activeSheet === 'advanced' && (
                  <Sparkles className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                )}
                {activeSheet === 'summary' && (
                  <Eye className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                )}
                <h3 className="text-base font-bold text-[var(--text-primary)]">
                  {activeSheet === 'count'
                    ? 'Jumlah Soal'
                    : activeSheet === 'duration'
                      ? 'Waktu Pengerjaan'
                      : activeSheet === 'difficulty'
                        ? 'Tingkat Kesulitan'
                        : activeSheet === 'language'
                          ? 'Bahasa Soal'
                          : activeSheet === 'advanced'
                            ? 'Pengaturan Lanjutan'
                            : 'Detail Ringkasan Latihan'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                aria-label="Tutup panel"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* SHEET BODY 1: JUMLAH SOAL */}
            {activeSheet === 'count' && (
              <div className="mt-4 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-[var(--text-secondary)]">
                    Pilih atau isi jumlah (3–50 soal)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={3}
                      max={50}
                      aria-label="Jumlah soal kustom"
                      value={questionCount}
                      disabled={isGenerating}
                      onChange={(e) => {
                        const val = Math.max(3, Math.min(50, Number(e.target.value) || 3));
                        updateQuestionCount(val);
                      }}
                      className="h-10 w-16 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 text-center font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums focus:border-[var(--accent)] focus:outline-none"
                    />
                    <span className="text-xs text-[var(--text-secondary)]">soal</span>
                  </div>
                </div>

                <div className="grid grid-cols-5 gap-2">
                  {QUESTION_COUNT_PRESETS.map((count) => (
                    <button
                      key={count}
                      type="button"
                      disabled={isGenerating}
                      onClick={() => updateQuestionCount(count)}
                      className={`min-h-[42px] rounded-xl border text-sm font-semibold tabular-nums transition-all ${
                        questionCount === count
                          ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {count}
                    </button>
                  ))}
                </div>

                <div>
                  <input
                    id="question-count"
                    type="range"
                    min={3}
                    max={50}
                    step={1}
                    value={questionCount}
                    disabled={isGenerating}
                    onChange={(e) => updateQuestionCount(Number(e.target.value))}
                    className="w-full cursor-pointer accent-[var(--accent)]"
                  />
                  <div className="mt-1 flex justify-between text-xs text-[var(--text-secondary)] tabular-nums">
                    <span>3 soal</span>
                    <span>50 soal</span>
                  </div>
                </div>

                <p className="rounded-xl bg-[var(--bg-surface-subtle)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                  {isExtendedQuestionRange
                    ? 'Paket 40–50 soal mendukung tambahan PG Kompleks dan Benar/Salah di Pengaturan Lanjutan.'
                    : 'Untuk mengaktifkan tipe soal PG Kompleks & Benar/Salah, pilih 40–50 soal.'}
                </p>

                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                >
                  Simpan ({questionCount} Soal)
                </button>
              </div>
            )}

            {/* SHEET BODY 2: WAKTU PENGERJAAN */}
            {activeSheet === 'duration' && (
              <div className="mt-4 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-[var(--text-secondary)]">
                    Durasi ujian (menit)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="duration-minutes"
                      type="number"
                      min={0}
                      max={180}
                      value={durationMinutes}
                      disabled={isGenerating}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(180, Number(e.target.value) || 0));
                        setDurationMinutes(val);
                      }}
                      className="h-10 w-16 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 text-center font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums focus:border-[var(--accent)] focus:outline-none"
                    />
                    <span className="text-xs text-[var(--text-secondary)]">menit</span>
                  </div>
                </div>

                <div className="grid grid-cols-5 gap-2">
                  {DURATION_PRESETS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      disabled={isGenerating}
                      onClick={() => setDurationMinutes(mins)}
                      className={`min-h-[42px] rounded-xl border text-xs font-semibold tabular-nums transition-all whitespace-nowrap ${
                        durationMinutes === mins
                          ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {mins === 0 ? 'Bebas' : `${mins}m`}
                    </button>
                  ))}
                </div>

                <p className="rounded-xl bg-[var(--bg-surface-subtle)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                  Isi <span className="font-mono font-semibold text-[var(--text-primary)]">0</span>{' '}
                  menit untuk latihan santai tanpa batas waktu.
                  {durationMinutes > 0 && (
                    <> Target kecepatan saat ini: ~{secondsPerQuestion} detik per soal.</>
                  )}
                </p>

                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                >
                  Simpan ({formatDurationLabel(durationMinutes)})
                </button>
              </div>
            )}

            {/* SHEET BODY 3: TINGKAT KESULITAN */}
            {activeSheet === 'difficulty' && (
              <div className="mt-4 space-y-2.5">
                {DIFFICULTY_OPTIONS.map((opt) => {
                  const selected = difficulty === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isGenerating}
                      onClick={() => {
                        setDifficulty(opt.value);
                        setActiveSheet(null);
                      }}
                      className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-all ${
                        selected
                          ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[var(--text-primary)]">{opt.label}</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                          {opt.description}
                        </p>
                      </div>
                      {selected && (
                        <Check
                          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* SHEET BODY 4: BAHASA SOAL */}
            {activeSheet === 'language' && (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(
                    [
                      { id: 'id', label: 'Indonesia', active: languageMode === 'id' },
                      { id: 'otomatis', label: 'Otomatis', active: languageMode === 'otomatis' },
                      { id: 'en_id', label: 'Inggris', active: languageMode === 'en_id' },
                      { id: 'jawa', label: 'Jawa', active: javaActive },
                      { id: 'arab', label: 'Arab', active: arabActive },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={isGenerating}
                      onClick={() => {
                        if (item.id === 'jawa') {
                          setLanguageMode('jv_mix');
                        } else if (item.id === 'arab') {
                          if (!arabActive) {
                            setLanguageMode('ar_full');
                          }
                        } else {
                          setLanguageMode(item.id);
                        }
                      }}
                      className={`min-h-[44px] rounded-xl border px-3 text-sm font-semibold transition-all whitespace-nowrap ${
                        item.active
                          ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Arabic Sub-options — strictly shown ONLY when Arab is active */}
                {arabActive && (
                  <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)]/50 p-3">
                    <p className="mb-2 text-xs font-bold text-[var(--accent-text)]">
                      Format Bahasa Arab
                    </p>
                    <div className="space-y-1.5">
                      {ARAB_SUB_OPTIONS.map((opt) => {
                        const selected = languageMode === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={isGenerating}
                            onClick={() => setLanguageMode(opt.value)}
                            className={`flex w-full items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                              selected
                                ? 'border-[var(--accent-border)] bg-[var(--bg-surface)] shadow-xs'
                                : 'border-transparent bg-[var(--bg-surface)]/50 hover:bg-[var(--bg-surface)]'
                            }`}
                          >
                            <div>
                              <p className="text-xs font-bold text-[var(--text-primary)]">
                                {opt.shortLabel}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                                {opt.description}
                              </p>
                            </div>
                            {selected && (
                              <Check
                                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <p className="rounded-xl bg-[var(--bg-surface-subtle)] px-3 py-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {getLanguageDescription(languageMode)}
                </p>

                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                >
                  Simpan ({compactLanguageLabel})
                </button>
              </div>
            )}

            {/* SHEET BODY 5: PENGATURAN LANJUTAN */}
            {activeSheet === 'advanced' && (
              <div className="mt-4 space-y-4">
                {/* 1. Mode Pembelajaran */}
                <div>
                  <span className="block text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                    Mode Pembelajaran
                  </span>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => setStudyMode('ujian')}
                      className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-all sm:text-sm ${
                        studyMode === 'ujian'
                          ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Mode Ujian</span>
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => setStudyMode('belajar')}
                      className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-all sm:text-sm ${
                        studyMode === 'belajar'
                          ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <GraduationCap className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Mode Belajar</span>
                    </button>
                  </div>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                    {studyMode === 'ujian'
                      ? 'Kunci & pembahasan terbuka lengkap setelah sesi dikumpulkan.'
                      : 'Klik jawaban untuk langsung melihat benar/salah & pembahasannya.'}
                  </p>
                </div>

                {/* 2. Diagram / Grafik Visual Otomatis */}
                <button
                  type="button"
                  disabled={isGenerating}
                  role="switch"
                  aria-checked={includeDiagrams}
                  onClick={() => setIncludeDiagrams((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 p-3.5 text-left transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <ImageIcon
                      className={`mt-0.5 h-5 w-5 shrink-0 ${
                        includeDiagrams ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                        Diagram / Grafik Otomatis
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        Sertakan diagram geometri, grafik, tabel, atau fallback gambar rumus bila
                        dibutuhkan.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      includeDiagrams
                        ? 'bg-[var(--accent)] justify-end'
                        : 'bg-[var(--border-strong)] justify-start'
                    }`}
                  >
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-xs">
                      {includeDiagrams && (
                        <Check className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                      )}
                    </span>
                  </span>
                </button>

                {/* 3. Pengaturan Khusus Tipe Soal */}
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                        Format Khusus Tipe Soal
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        {isExtendedQuestionRange
                          ? `Aktif untuk paket ${questionCount} soal (total tetap ${questionCount}).`
                          : `Pilihan Ganda Kompleks & Benar/Salah tersedia untuk 40–50 soal.`}
                      </p>
                    </div>
                    {!isExtendedQuestionRange && (
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => updateQuestionCount(40)}
                        className="min-h-[34px] rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)] whitespace-nowrap shrink-0"
                      >
                        Ubah ke 40 Soal
                      </button>
                    )}
                  </div>

                  {isExtendedQuestionRange && (
                    <div className="mt-3 space-y-2">
                      <button
                        type="button"
                        disabled={isGenerating}
                        role="switch"
                        aria-checked={allowComplexMcq}
                        onClick={() => setAllowComplexMcq((prev) => !prev)}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                          allowComplexMcq
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CheckSquare
                            className={`h-4 w-4 shrink-0 ${
                              allowComplexMcq
                                ? 'text-[var(--accent-text)]'
                                : 'text-[var(--text-muted)]'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[var(--text-primary)]">
                              Pilihan Ganda Kompleks
                            </p>
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              Multi-pilih (maksimal 5 soal)
                            </p>
                          </div>
                        </div>
                        <span
                          className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                            allowComplexMcq
                              ? 'bg-[var(--accent)] justify-end'
                              : 'bg-[var(--border-strong)] justify-start'
                          }`}
                        >
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-xs">
                            {allowComplexMcq && (
                              <Check className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                            )}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isGenerating}
                        role="switch"
                        aria-checked={allowTrueFalse}
                        onClick={() => setAllowTrueFalse((prev) => !prev)}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                          allowTrueFalse
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ToggleRight
                            className={`h-4 w-4 shrink-0 ${
                              allowTrueFalse
                                ? 'text-[var(--accent-text)]'
                                : 'text-[var(--text-muted)]'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[var(--text-primary)]">
                              Benar / Salah
                            </p>
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              Pernyataan 2 opsi (maksimal 10 soal)
                            </p>
                          </div>
                        </div>
                        <span
                          className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                            allowTrueFalse
                              ? 'bg-[var(--accent)] justify-end'
                              : 'bg-[var(--border-strong)] justify-start'
                          }`}
                        >
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-xs">
                            {allowTrueFalse && (
                              <Check className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                            )}
                          </span>
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* 4. Info & Optional Reset */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60 px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Info className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    <span>Pengaturan ini opsional dan dapat diubah kapan saja.</span>
                  </div>
                  {isAdvancedCustomized && (
                    <button
                      type="button"
                      onClick={resetAdvancedToDefault}
                      className="inline-flex items-center gap-1 font-semibold text-[var(--accent-text)] hover:underline whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                >
                  Selesai
                </button>
              </div>
            )}

            {/* SHEET BODY 6: DETAIL RINGKASAN LATIHAN */}
            {activeSheet === 'summary' && (
              <div className="mt-4 space-y-4">
                <dl className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/50 px-3.5 text-xs sm:text-sm">
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-[var(--text-secondary)]">Topik Materi</dt>
                    <dd className="text-right font-semibold text-[var(--text-primary)] break-words max-w-[230px]">
                      {keyword.trim() || (hasBlueprint ? 'Sesuai Kisi-kisi Guru' : 'Belum diisi')}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-[var(--text-secondary)]">Kisi-kisi Guru</dt>
                    <dd className="text-right font-semibold text-[var(--text-primary)] max-w-[230px]">
                      {blueprintSummaryText}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-[var(--text-secondary)]">Tipe &amp; Jumlah Soal</dt>
                    <dd className="text-right font-semibold text-[var(--text-primary)] tabular-nums max-w-[230px]">
                      {questionMixSummary}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-[var(--text-secondary)]">Tingkat Kesulitan</dt>
                    <dd className="text-right font-semibold text-[var(--text-primary)]">
                      {formatDifficultyLabel(difficulty)}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-[var(--text-secondary)]">Waktu &amp; Kecepatan</dt>
                    <dd className="text-right font-semibold text-[var(--text-primary)] tabular-nums">
                      {formatDurationLabel(durationMinutes)}
                      {durationMinutes > 0 ? ` (~${secondsPerQuestion} dtk/soal)` : ''}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-[var(--text-secondary)]">Bahasa Soal</dt>
                    <dd className="text-right font-semibold text-[var(--text-primary)] max-w-[230px]">
                      {formatLanguageLabel(languageMode)}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-[var(--text-secondary)]">Mode Pembelajaran</dt>
                    <dd className="text-right font-semibold text-[var(--text-primary)] max-w-[230px]">
                      {formatStudyModeLabel(studyMode)}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-[var(--text-secondary)]">Diagram / Grafik SVG</dt>
                    <dd className="text-right font-semibold text-[var(--text-primary)]">
                      {includeDiagrams ? 'Aktif Otomatis' : 'Nonaktif (Teks Saja)'}
                    </dd>
                  </div>
                </dl>

                {/* Daily AI Quota inside Summary Detail */}
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Limit Harian Buat Soal
                    </span>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        isUnlimitedAdmin
                          ? 'text-[var(--success)]'
                          : isDailyLimitReached
                            ? 'text-[var(--danger)]'
                            : 'text-[var(--accent-text)]'
                      }`}
                    >
                      {isUnlimitedAdmin ? 'Tanpa Batas' : `${aiUsage.used} / ${aiUsage.limit} kali`}
                    </span>
                  </div>
                  {!isUnlimitedAdmin && (
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-hairline)]">
                      <div
                        className={`h-full transition-all duration-200 ${
                          isDailyLimitReached
                            ? 'bg-[var(--danger)]'
                            : usagePercent >= 80
                              ? 'bg-[var(--warning)]'
                              : 'bg-[var(--accent)]'
                        }`}
                        style={{ width: `${usagePercent}%` }}
                      />
                    </div>
                  )}
                  <p className="mt-1.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {isUnlimitedAdmin
                      ? 'Mode Admin Login aktif: tidak ada batas harian pembuatan soal.'
                      : `Sisa buat soal hari ini: ${aiUsage.remaining} kali · Mengulang di Riwayat atau Ruang Ujian bebas tanpa kuota.`}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                >
                  Tutup Detail
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
