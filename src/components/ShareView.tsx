import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileUp,
  Inbox,
  Link2,
  Play,
  Send,
  Share2,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { StagedExamPackage } from './ExamRoomView';
import { RichContent } from './RichContent';
import { StudyGuideModal } from './StudyGuideModal';
import { ThemedSelect } from './ThemedSelect';
import type {
  GeneratedQuiz,
  QuizConfig,
  QuizSessionResult,
  ReceivedSharedPackage,
  SharedQuizPayload,
} from '../types/quiz';
import { copyTextSafely } from '../utils/pdfExport';
import { formatShortQuizName } from '../utils/questionHelpers';
import {
  buildSharedPayloadFromQuiz,
  buildSharedPayloadFromSession,
  buildShareUrl,
  buildShortShareUrl,
  createShortShareCode,
  decodeShareInput,
  downloadShareJsonFile,
  encodeSharePayload,
  loadSentShortShares,
  saveSentShortShare,
  tryNativeShare,
} from '../utils/sharePackage';
import {
  formatDateId,
  formatDifficultyLabel,
  formatDurationLabel,
  formatSeconds,
} from '../utils/storage';

interface ShareViewProps {
  defaultUserName?: string;
  history: QuizSessionResult[];
  stagedExam?: StagedExamPackage | null;
  receivedPackages: ReceivedSharedPackage[];
  initialIncomingPackage: SharedQuizPayload | null;
  initialIncomingError?: string | null;
  preselectedSessionId: string | null;
  onStartSharedQuiz: (payload: SharedQuizPayload) => void;
  onSaveReceivedPackage: (payload: SharedQuizPayload) => void;
  onDeleteReceivedPackage: (id: string) => void;
  onCreateNew: () => void;
}

interface ShareSourceOption {
  id: string;
  label: string;
  meta: string;
  quiz: GeneratedQuiz;
  config: QuizConfig;
  session?: QuizSessionResult;
}

export function ShareView({
  defaultUserName = '',
  history,
  stagedExam = null,
  receivedPackages,
  initialIncomingPackage,
  initialIncomingError = null,
  preselectedSessionId,
  onStartSharedQuiz,
  onSaveReceivedPackage,
  onDeleteReceivedPackage,
  onCreateNew,
}: ShareViewProps) {
  const [mobileSection, setMobileSection] = useState<'receive' | 'send'>(() =>
    preselectedSessionId && !initialIncomingPackage && !initialIncomingError ? 'send' : 'receive'
  );

  // Receive state
  const [rawInput, setRawInput] = useState('');
  const [previewPackage, setPreviewPackage] = useState<SharedQuizPayload | null>(
    initialIncomingPackage
  );
  const [receiveError, setReceiveError] = useState<string | null>(initialIncomingError);
  const [receiveNotice, setReceiveNotice] = useState<string | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);
  const [guidePackageToView, setGuidePackageToView] = useState<SharedQuizPayload | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Send state
  const [selectedSessionId, setSelectedSessionId] = useState<string>(() => {
    if (preselectedSessionId === '__staged__' && stagedExam) return '__staged__';
    if (preselectedSessionId) return preselectedSessionId;
    if (stagedExam) return '__staged__';
    return history[0]?.id || '';
  });
  const [senderLabel, setSenderLabel] = useState(() => defaultUserName);
  const [includeScore, setIncludeScore] = useState(true);
  const [shareCode, setShareCode] = useState('');
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shortCode, setShortCode] = useState<string | null>(null);
  const [shortUrl, setShortUrl] = useState<string | null>(null);
  const [isGeneratingShortCode, setIsGeneratingShortCode] = useState(false);
  const [shortCodeFallbackNote, setShortCodeFallbackNote] = useState<string | null>(null);
  const shortCodeCacheRef = useRef<Map<string, string>>(new Map());
  const [sendNotice, setSendNotice] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [showRawCodeBox, setShowRawCodeBox] = useState(false);

  // Sync incoming package or error from URL (?kode=... or ?paket=...)
  useEffect(() => {
    if (initialIncomingPackage) {
      setPreviewPackage(initialIncomingPackage);
      setMobileSection('receive');
      setReceiveNotice('Paket soal dari tautan siap dikerjakan tanpa kuota AI.');
      setReceiveError(null);
    } else if (initialIncomingError) {
      setMobileSection('receive');
      setReceiveError(initialIncomingError);
    }
  }, [initialIncomingPackage, initialIncomingError]);

  const shareablePackages = useMemo<ShareSourceOption[]>(() => {
    const list: ShareSourceOption[] = [];
    if (stagedExam) {
      list.push({
        id: '__staged__',
        label: formatShortQuizName(stagedExam.quiz.title, stagedExam.config.keyword),
        meta: `${stagedExam.quiz.questions.length} Soal · Paket Baru`,
        quiz: stagedExam.quiz,
        config: stagedExam.config,
      });
    }
    for (const item of history) {
      list.push({
        id: item.id,
        label: formatShortQuizName(item.quiz.title, item.config.keyword),
        meta: `${item.quiz.questions.length} Soal · Skor ${item.score}/100 · ${formatDateId(item.createdAt)}`,
        quiz: item.quiz,
        config: item.config,
        session: item,
      });
    }
    return list;
  }, [stagedExam, history]);

  // Sync preselected session (including newly staged quiz) when navigated from ExamRoomView, ReviewView, or HistoryView
  useEffect(() => {
    if (preselectedSessionId === '__staged__' && stagedExam) {
      setSelectedSessionId('__staged__');
      setMobileSection('send');
      return;
    }
    if (preselectedSessionId && history.some((h) => h.id === preselectedSessionId)) {
      setSelectedSessionId(preselectedSessionId);
      setMobileSection('send');
      return;
    }
    if (!selectedSessionId || !shareablePackages.some((p) => p.id === selectedSessionId)) {
      setSelectedSessionId(shareablePackages[0]?.id || '');
    }
  }, [preselectedSessionId, history, stagedExam, shareablePackages, selectedSessionId]);

  const selectedSource = useMemo(
    () =>
      shareablePackages.find((item) => item.id === selectedSessionId) ||
      shareablePackages[0] ||
      null,
    [shareablePackages, selectedSessionId]
  );

  const generatedPayload = useMemo(() => {
    if (!selectedSource) return null;
    if (selectedSource.session) {
      return buildSharedPayloadFromSession(selectedSource.session, {
        senderLabel,
        includeScore,
      });
    }
    return buildSharedPayloadFromQuiz(selectedSource.quiz, selectedSource.config, {
      senderLabel,
    });
  }, [selectedSource, senderLabel, includeScore]);

  // Always prepare offline fallback code (AKSARA1:...)
  useEffect(() => {
    let cancelled = false;
    if (!generatedPayload) {
      setShareCode('');
      setShareUrl(null);
      return;
    }

    encodeSharePayload(generatedPayload)
      .then((code) => {
        if (cancelled) return;
        setShareCode(code);
        setShareUrl(buildShareUrl(code));
      })
      .catch(() => {
        if (!cancelled) {
          setShareCode('');
          setShareUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [generatedPayload]);

  // Keep shortUrl updated with compressed offline payload fallback once shareCode finishes encoding
  useEffect(() => {
    if (!shortCode) {
      setShortUrl(null);
      return;
    }
    setShortUrl(buildShortShareUrl(shortCode, shareCode));
  }, [shortCode, shareCode]);

  // Automatically generate or retrieve cached short share code (AKS-XXXXXX) from server
  useEffect(() => {
    let cancelled = false;
    if (!selectedSource || !generatedPayload) {
      setShortCode(null);
      setShortUrl(null);
      setIsGeneratingShortCode(false);
      setShortCodeFallbackNote(null);
      return;
    }

    const scoreFlag = selectedSource.session && includeScore ? '1' : '0';
    const cacheKey = `${selectedSource.id}|${selectedSource.quiz.title}|${senderLabel.trim()}|${scoreFlag}`;
    const persistedMatch = loadSentShortShares().find((item) => item.digestKey === cacheKey);
    const cached = shortCodeCacheRef.current.get(cacheKey) || persistedMatch?.code;

    if (cached) {
      shortCodeCacheRef.current.set(cacheKey, cached);
      setShortCode(cached);
      setIsGeneratingShortCode(false);
      setShortCodeFallbackNote(null);
      // Silently ensure server still holds this unexpired short code (handles cold restarts)
      createShortShareCode(generatedPayload, {
        preferredCode: cached,
        expiresAt: persistedMatch?.expiresAt,
      })
        .then(({ code, expiresAt }) => {
          if (cancelled) return;
          shortCodeCacheRef.current.set(cacheKey, code);
          setShortCode(code);
          saveSentShortShare({
            code,
            digestKey: cacheKey,
            payload: generatedPayload,
            createdAt: persistedMatch?.createdAt || new Date().toISOString(),
            expiresAt,
          });
        })
        .catch(() => {
          // Keep cached code when offline
        });
      return;
    }

    setIsGeneratingShortCode(true);
    setShortCodeFallbackNote(null);

    const timer = window.setTimeout(() => {
      createShortShareCode(generatedPayload)
        .then(({ code, expiresAt }) => {
          if (cancelled) return;
          shortCodeCacheRef.current.set(cacheKey, code);
          saveSentShortShare({
            code,
            digestKey: cacheKey,
            payload: generatedPayload,
            createdAt: new Date().toISOString(),
            expiresAt,
          });
          setShortCode(code);
          setShortCodeFallbackNote(null);
        })
        .catch(() => {
          if (cancelled) return;
          setShortCode(null);
          setShortUrl(null);
          setShortCodeFallbackNote(
            'Server kode pendek sedang tidak terjangkau — otomatis memakai kode offline.'
          );
        })
        .finally(() => {
          if (!cancelled) {
            setIsGeneratingShortCode(false);
          }
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedSource, generatedPayload, senderLabel, includeScore]);

  const handleDecodeText = async (textToDecode: string) => {
    setReceiveError(null);
    setReceiveNotice(null);
    setIsDecoding(true);
    try {
      const payload = await decodeShareInput(textToDecode);
      setPreviewPackage(payload);
      onSaveReceivedPackage(payload);
      setReceiveNotice('Paket soal berhasil dibuka dan disimpan di daftar paket diterima.');
    } catch (err) {
      setReceiveError(
        err instanceof Error ? err.message : 'Gagal membaca kode atau tautan paket.'
      );
    } finally {
      setIsDecoding(false);
    }
  };

  const handlePasteFromClipboard = async () => {
    setReceiveError(null);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const clipText = await navigator.clipboard.readText();
        if (clipText && clipText.trim()) {
          setRawInput(clipText.trim());
          await handleDecodeText(clipText.trim());
          return;
        }
      }
      setReceiveNotice('Tempel teks secara manual ke kotak di atas lalu tekan Buka Paket.');
    } catch {
      setReceiveNotice(
        'Akses tempel otomatis dibatasi browser. Silakan tempel manual di kotak teks lalu tekan Buka Paket.'
      );
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setReceiveError(null);
    setReceiveNotice(null);
    setIsDecoding(true);
    try {
      const content = await file.text();
      const payload = await decodeShareInput(content);
      setPreviewPackage(payload);
      onSaveReceivedPackage(payload);
      setReceiveNotice(`File "${file.name}" berhasil dimuat dan siap dikerjakan.`);
    } catch (err) {
      setReceiveError(
        err instanceof Error ? err.message : 'File tidak valid sebagai paket soal Aksara Latih.'
      );
    } finally {
      setIsDecoding(false);
    }
  };

  const activeCodeToShare = shortCode || shareCode;
  const activeUrlToShare = shortUrl || shareUrl;

  const handleCopyCode = async () => {
    if (!activeCodeToShare) return;
    const ok = await copyTextSafely(activeCodeToShare);
    if (ok) {
      setCopiedType('code');
      setSendNotice(
        shortCode
          ? `Kode pendek ${shortCode} tersalin. Kirim langsung ke chat WhatsApp atau Telegram pacar/teman Anda.`
          : 'Kode paket tersalin. Tempel langsung ke chat WhatsApp atau Telegram pacar/teman Anda.'
      );
      window.setTimeout(() => setCopiedType(null), 2600);
    } else {
      setShowRawCodeBox(true);
      setSendNotice('Salin otomatis dibatasi di WebView. Silakan salin teks kode dari kotak di bawah.');
    }
  };

  const handleShareOrCopyLink = async () => {
    if (!generatedPayload || !activeCodeToShare) return;
    const title = `Paket Latihan: ${generatedPayload.quiz.title}`;
    const message = activeUrlToShare
      ? `Yuk kerjakan paket latihan "${generatedPayload.quiz.title}" (${generatedPayload.quiz.questions.length} soal) di Aksara Latih:\n${activeUrlToShare}${shortCode ? `\n\nAtau masukkan kode: ${shortCode}` : ''}`
      : `Yuk kerjakan paket latihan "${generatedPayload.quiz.title}" (${generatedPayload.quiz.questions.length} soal). Buka menu Berbagi di Aksara Latih lalu tempel kode ini:\n\n${activeCodeToShare}`;

    const nativeResult = await tryNativeShare(title, message, activeUrlToShare);
    if (nativeResult === 'shared') {
      setSendNotice('Paket soal berhasil dikirim lewat menu berbagi perangkat.');
      return;
    }
    if (nativeResult === 'cancelled') {
      return;
    }

    const fallbackText = activeUrlToShare || activeCodeToShare;
    const copied = await copyTextSafely(fallbackText);
    if (copied) {
      setCopiedType('link');
      setSendNotice(
        activeUrlToShare
          ? 'Tautan singkat paket soal tersalin! Penerima tinggal buka tautan atau tempel di menu Berbagi.'
          : 'Paket berisi banyak soal; kode paket telah disalin otomatis.'
      );
      window.setTimeout(() => setCopiedType(null), 2600);
    } else {
      setShowRawCodeBox(true);
      setSendNotice('Gunakan kotak kode di bawah atau Unduh File (.aksara.json) untuk mengirim paket.');
    }
  };

  const handleDownloadFile = () => {
    if (!generatedPayload) return;
    const ok = downloadShareJsonFile(generatedPayload);
    if (ok) {
      setSendNotice('File paket (.aksara.json) berhasil diunduh. Kirim file ini via chat agar penerima bisa mengunggahnya.');
    } else {
      setShowRawCodeBox(true);
      setSendNotice('Unduhan file dibatasi di tampilan ini. Gunakan tombol Salin Kode Paket.');
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-10">
      {/* Header */}
      <div className="border-b border-[var(--border-hairline)] pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
          Berbagi Paket Soal
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
          Kirim paket soal yang sudah jadi ke pacar atau teman tanpa perlu login. Penerima dapat
          langsung mengerjakan soal yang sama persis dengan <strong>0 kuota AI</strong>.
        </p>

        {/* Mobile Segmented Switch (Receive vs Send) */}
        <div
          role="tablist"
          aria-label="Pilih mode berbagi"
          className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1 lg:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileSection === 'receive'}
            onClick={() => setMobileSection('receive')}
            className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              mobileSection === 'receive'
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Terima Paket</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileSection === 'send'}
            onClick={() => setMobileSection('send')}
            className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              mobileSection === 'send'
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Kirim Paket</span>
          </button>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
        {/* LEFT COLUMN: RECEIVE & OPEN SHARED QUIZ */}
        <section
          aria-label="Terima paket soal"
          className={`lg:col-span-6 space-y-5 ${
            mobileSection === 'receive' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)] sm:text-lg">
                  Buka Paket dari Teman
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                  Tempel kode pendek (mis. <code>AKS-7K9P2M</code>), tautan kiriman, kode offline{' '}
                  <code>AKSARA1:...</code>, atau unggah file <code>.aksara.json</code>.
                </p>
              </div>
            </div>

            <div className="mt-4">
              <label htmlFor="share-code-input" className="sr-only">
                Tempel kode atau tautan paket soal
              </label>
              <textarea
                id="share-code-input"
                rows={3}
                value={rawInput}
                onChange={(e) => {
                  setRawInput(e.target.value);
                  if (receiveError) setReceiveError(null);
                }}
                placeholder="Tempel kode pendek AKS-XXXXXX, tautan, atau pesan kiriman pacar/teman di sini..."
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20"
              />

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isDecoding || !rawInput.trim()}
                  onClick={() => handleDecodeText(rawInput)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isDecoding ? 'Membaca...' : 'Buka Paket'}</span>
                </button>

                <button
                  type="button"
                  onClick={handlePasteFromClipboard}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tempel</span>
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.aksara.json,application/json"
                  onChange={handleFileUpload}
                  className="sr-only"
                  aria-label="Unggah file paket soal Aksara Latih"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] whitespace-nowrap"
                >
                  <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unggah File</span>
                </button>
              </div>
            </div>

            {receiveError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-3 text-xs text-[var(--danger)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="leading-relaxed text-[var(--text-primary)]">{receiveError}</span>
              </div>
            )}

            {receiveNotice && !receiveError && (
              <div
                role="status"
                className="mt-4 flex items-start gap-2.5 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-3 text-xs text-[var(--accent-text)]"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="leading-relaxed text-[var(--text-primary)]">{receiveNotice}</span>
              </div>
            )}

            {/* Preview Card of Decoded Package */}
            {previewPackage && (
              <div className="mt-5 rounded-xl border border-[var(--accent-border)] bg-[var(--bg-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--accent-text)]">
                    Siap Dikerjakan (0 Kuota AI)
                    <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                      ·
                    </span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {previewPackage.quiz.questions.length} Soal
                    <span aria-hidden="true" className="ml-2 font-sans text-[var(--text-muted)]">
                      ·
                    </span>
                  </span>
                  <span>
                    {formatDurationLabel(previewPackage.config.durationMinutes)}
                    <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                      ·
                    </span>
                  </span>
                  <span>{formatDifficultyLabel(previewPackage.config.difficulty)}</span>
                </div>

                <h3 className="mt-1.5 text-base font-bold text-[var(--text-primary)]">
                  <RichContent text={previewPackage.quiz.title} inline />
                </h3>
                <div className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                  <RichContent text={previewPackage.quiz.topicSummary} />
                </div>

                {previewPackage.sender && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    <UserCheck className="h-3.5 w-3.5 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                    <span className="font-semibold text-[var(--text-primary)]">
                      {previewPackage.sender.senderLabel || 'Kiriman Teman'}
                    </span>
                    {typeof previewPackage.sender.senderScore === 'number' && (
                      <span>
                        <span aria-hidden="true" className="mr-2 text-[var(--text-muted)]">
                          ·
                        </span>
                        Skor pengirim:{' '}
                        <span className="font-mono font-bold text-[var(--text-primary)] tabular-nums">
                          {previewPackage.sender.senderScore}/100
                        </span>
                        {typeof previewPackage.sender.senderElapsedSeconds === 'number' && (
                          <span className="font-mono tabular-nums">
                            {' '}
                            ({formatSeconds(previewPackage.sender.senderElapsedSeconds)})
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onStartSharedQuiz(previewPackage)}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-5 py-2.5 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Kerjakan Paket Ini</span>
                  </button>

                  {previewPackage.quiz.studyGuide && (
                    <button
                      type="button"
                      onClick={() => setGuidePackageToView(previewPackage)}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] whitespace-nowrap"
                    >
                      <BookOpen className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                      <span>Lihat Ringkasan Materi Dulu</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Saved Received Packages List */}
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6">
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              Paket Diterima di Perangkat ({receivedPackages.length})
            </h2>
            {receivedPackages.length === 0 ? (
              <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                Belum ada paket soal yang diimpor. Paket yang Anda buka dari kode, tautan, atau file
                akan tersimpan di sini agar bisa diulang kapan saja.
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {receivedPackages.map((item) => {
                  const p = item.payload;
                  return (
                    <li
                      key={item.id}
                      className="flex flex-col gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-secondary)]">
                          <span>
                            {formatDateId(item.receivedAt)}
                            <span aria-hidden="true" className="ml-2 text-[var(--text-muted)]">
                              ·
                            </span>
                          </span>
                          <span className="font-mono tabular-nums">
                            {p.quiz.questions.length} Soal
                          </span>
                          {p.sender?.senderLabel && (
                            <span>
                              <span aria-hidden="true" className="mr-2 text-[var(--text-muted)]">
                                ·
                              </span>
                              Dari {p.sender.senderLabel}
                            </span>
                          )}
                          {typeof p.sender?.senderScore === 'number' && (
                            <span className="font-mono tabular-nums">
                              <span aria-hidden="true" className="mr-2 font-sans text-[var(--text-muted)]">
                                ·
                              </span>
                              Target {p.sender.senderScore}/100
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                          <RichContent text={p.quiz.title} inline />
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {p.quiz.studyGuide && (
                          <button
                            type="button"
                            onClick={() => setGuidePackageToView(p)}
                            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] whitespace-nowrap"
                          >
                            <BookOpen className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                            <span>Ringkasan</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onStartSharedQuiz(p)}
                          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Kerjakan</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteReceivedPackage(item.id)}
                          aria-label={`Hapus paket ${p.quiz.title}`}
                          className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition-colors hover:border-[var(--danger-border)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: SEND / EXPORT PACKAGE */}
        <section
          aria-label="Kirim paket soal"
          className={`lg:col-span-6 ${
            mobileSection === 'send' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6">
            <h2 className="text-base font-bold text-[var(--text-primary)] sm:text-lg">
              Kirim Paket Soal ke Pacar / Teman
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              Pilih paket soal yang baru dibuat atau dari riwayat Anda untuk langsung dibagikan tanpa
              harus dikerjakan terlebih dahulu.
            </p>

            {shareablePackages.length === 0 || !selectedSource ? (
              <div className="mt-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-6 text-center">
                <Share2 className="mx-auto h-7 w-7 text-[var(--text-muted)]" aria-hidden="true" />
                <p className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
                  Belum ada paket soal untuk dibagikan
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                  Buat paket soal baru terlebih dahulu — begitu soal selesai dibuat, Anda bisa
                  langsung membagikannya tanpa harus mengerjakannya dulu.
                </p>
                <button
                  type="button"
                  onClick={onCreateNew}
                  className="mt-4 min-h-[44px] rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
                >
                  Buat Paket Soal
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {/* 1. Select Quiz from Staged or History */}
                <div>
                  <label
                    htmlFor="share-session-select"
                    className="block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Pilih Paket Soal
                  </label>
                  <ThemedSelect
                    id="share-session-select"
                    label="Pilih Paket Soal"
                    modalTitle="Pilih Paket Soal untuk Dibagikan"
                    value={selectedSource.id}
                    options={shareablePackages.map((item) => ({
                      value: item.id,
                      label: item.label,
                      meta: item.meta,
                    }))}
                    onChange={(nextId) => {
                      setSelectedSessionId(nextId);
                      setSendNotice(null);
                      setCopiedType(null);
                    }}
                  />
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)] tabular-nums">
                    {selectedSource.quiz.questions.length} Soal ·{' '}
                    {formatDurationLabel(selectedSource.config.durationMinutes)} ·{' '}
                    {formatDifficultyLabel(selectedSource.config.difficulty)}
                  </p>
                </div>

                {/* 2. Optional Sender Name & Score Comparison Toggle */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="sender-label"
                      className="block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      Nama Pengirim (Opsional)
                    </label>
                    <input
                      id="sender-label"
                      type="text"
                      maxLength={40}
                      value={senderLabel}
                      onChange={(e) => setSenderLabel(e.target.value)}
                      placeholder="cth: Dari Aku"
                      className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>

                  {selectedSource.session ? (
                    <div className="flex items-end">
                      <label className="min-h-[44px] w-full flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]">
                        <input
                          type="checkbox"
                          checked={includeScore}
                          onChange={(e) => setIncludeScore(e.target.checked)}
                          className="h-4 w-4 accent-[var(--accent)] shrink-0"
                        />
                        <span className="leading-snug">
                          Sertakan skor saya ({selectedSource.session.score}/100) untuk perbandingan
                        </span>
                      </label>
                    </div>
                  ) : (
                    <div className="flex items-end">
                      <div className="min-h-[44px] w-full flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                        Paket baru siap dibagikan langsung sebelum dikerjakan.
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. Short Code Preview & Share Action Buttons */}
                <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-text)]">
                        Kode Paket Pendek
                      </p>
                      <p className="mt-0.5 font-mono text-lg font-bold tracking-wider text-[var(--text-primary)] tabular-nums sm:text-xl">
                        {isGeneratingShortCode
                          ? 'Membuat kode...'
                          : shortCode || 'Mode Offline'}
                      </p>
                    </div>
                    <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] shrink-0">
                      {shortCode ? 'Berlaku 1 hari' : 'Cadangan'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {shortCodeFallbackNote ||
                      'Cukup kirim kode pendek di atas ke pacar/teman agar mereka bisa langsung membukanya.'}
                  </p>
                </div>

                <div className="space-y-2.5 pt-1">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={!activeCodeToShare || isGeneratingShortCode}
                      onClick={handleCopyCode}
                      className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        copiedType === 'code'
                          ? 'bg-[var(--success)] text-white'
                          : 'bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]'
                      } disabled:opacity-45`}
                    >
                      {copiedType === 'code' ? (
                        <>
                          <Check className="h-4 w-4" aria-hidden="true" />
                          <span>Kode Tersalin</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" aria-hidden="true" />
                          <span>{shortCode ? `Salin Kode (${shortCode})` : 'Salin Kode Paket'}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!activeCodeToShare || isGeneratingShortCode}
                      onClick={handleShareOrCopyLink}
                      className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        copiedType === 'link'
                          ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success)]'
                          : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]'
                      } disabled:opacity-45`}
                    >
                      <Link2 className="h-4 w-4" aria-hidden="true" />
                      <span>{copiedType === 'link' ? 'Tautan Tersalin' : 'Bagikan / Salin Tautan'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!generatedPayload}
                      onClick={handleDownloadFile}
                      className="min-h-[42px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)] disabled:opacity-45 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Unduh File (.aksara.json)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowRawCodeBox((prev) => !prev)}
                      className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] whitespace-nowrap"
                    >
                      {showRawCodeBox ? 'Sembunyikan Kode Offline' : 'Kode Offline'}
                    </button>
                  </div>
                </div>

                {sendNotice && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-3 text-xs text-[var(--accent-text)]"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="leading-relaxed text-[var(--text-primary)]">{sendNotice}</span>
                  </div>
                )}

                {showRawCodeBox && shareCode && (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3">
                    <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Kode Cadangan Offline ({shareCode.length.toLocaleString('id-ID')} karakter · bekerja tanpa server)
                    </p>
                    <textarea
                      readOnly
                      rows={3}
                      value={shareCode}
                      onFocus={(e) => e.target.select()}
                      aria-label="Kode cadangan offline siap salin manual"
                      className="mt-1.5 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {guidePackageToView?.quiz.studyGuide && (
        <StudyGuideModal
          title={guidePackageToView.quiz.title}
          studyGuide={guidePackageToView.quiz.studyGuide}
          onClose={() => setGuidePackageToView(null)}
          primaryActionLabel="Lanjut ke Ruang Ujian"
          onPrimaryAction={() => {
            const target = guidePackageToView;
            setGuidePackageToView(null);
            onStartSharedQuiz(target);
          }}
        />
      )}
    </main>
  );
}
