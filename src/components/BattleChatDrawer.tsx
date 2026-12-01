import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  MessageSquare,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { BattleChatMessage } from '../types/quiz';

interface BattleChatDrawerProps {
  clientId: string;
  messages: BattleChatMessage[];
  opponentName: string | null;
  opponentConnected: boolean;
  isOpen: boolean;
  isMuted: boolean;
  unreadCount: number;
  chatError: string | null;
  isSending: boolean;
  onToggleOpen: () => void;
  onToggleMute: () => void;
  onSendMessage: (text: string) => void;
  onClearError: () => void;
}

const QUICK_CHAT_PHRASES = [
  'Semangat!',
  'Sebentar ya',
  'Soal ini seru!',
  'Hampir selesai',
  'Good luck!',
] as const;

const MAX_CHAT_LENGTH = 200;

function formatChatTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return '';
  }
}

export function BattleChatDrawer({
  clientId,
  messages,
  opponentName,
  opponentConnected,
  isOpen,
  isMuted,
  unreadCount,
  chatError,
  isSending,
  onToggleOpen,
  onToggleMute,
  onSendMessage,
  onClearError,
}: BattleChatDrawerProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [isOpen, messages.length]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draft.replace(/\s+/g, ' ').trim();
    if (!cleaned || isSending) return;
    onSendMessage(cleaned);
    setDraft('');
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={onToggleOpen}
        aria-label={
          !isMuted && unreadCount > 0
            ? `Buka obrolan duel (${unreadCount} pesan baru)`
            : 'Buka obrolan duel'
        }
        className="fixed bottom-4 right-4 z-40 inline-flex min-h-[46px] items-center gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] shadow-lg transition-transform hover:border-[var(--accent-border)] active:scale-95 sm:bottom-6 sm:right-6 sm:text-sm"
      >
        {isMuted ? (
          <VolumeX className="h-4 w-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
        ) : (
          <MessageSquare className="h-4 w-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
        )}
        <span className="whitespace-nowrap">
          {isMuted ? 'Chat (Bisukan)' : 'Chat Duel'}
        </span>
        {!isMuted && unreadCount > 0 && (
          <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-lg bg-[var(--accent)] px-1.5 font-mono text-[11px] font-bold text-[var(--accent-contrast)] tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
    );
  }

  return (
    <section
      aria-label="Obrolan langsung duel 1 vs 1"
      className="fixed bottom-4 right-4 z-40 flex w-[calc(100vw-2rem)] max-w-[390px] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl sm:bottom-6 sm:right-6"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
            <h2 className="truncate text-sm font-bold text-[var(--text-primary)]">
              Obrolan Duel
            </h2>
          </div>
          <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-[var(--text-secondary)]">
            <span
              className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                opponentName && opponentConnected
                  ? 'bg-[var(--success)]'
                  : 'bg-[var(--text-muted)]'
              }`}
              aria-hidden="true"
            />
            <span className="truncate">
              {opponentName
                ? `${opponentName} · ${opponentConnected ? 'Terhubung' : 'Menunggu sambungan'}`
                : 'Menunggu lawan masuk ke room'}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleMute}
            title={isMuted ? 'Bunyikan notifikasi chat' : 'Bisukan notifikasi chat'}
            aria-label={isMuted ? 'Bunyikan notifikasi chat' : 'Bisukan notifikasi chat'}
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
              isMuted
                ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isMuted ? (
              <VolumeX className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleOpen}
            aria-label="Tutup obrolan duel"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={listRef}
        className="flex max-h-[38vh] min-h-[180px] flex-col gap-2.5 overflow-y-auto px-4 py-3.5 sm:max-h-[300px]"
      >
        {messages.length === 0 ? (
          <div className="my-auto py-6 text-center">
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              Belum ada pesan di ruang duel ini.
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
              Mengirim atau membaca chat di sini tidak memicu pelanggaran keluar layar.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderClientId === clientId;
            const timeLabel = formatChatTime(msg.createdAt);
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="mb-1 flex items-center gap-1.5 px-0.5 text-[11px] text-[var(--text-muted)]">
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {isMine ? 'Anda' : msg.senderName}
                  </span>
                  {timeLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{timeLabel}</span>
                    </>
                  )}
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl border px-3.5 py-2 text-xs leading-relaxed break-words sm:text-[13px] ${
                    isMine
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)]'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Quick Phrases & Input */}
      <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 pt-2.5 pb-3">
        <div className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1">
          {QUICK_CHAT_PHRASES.map((phrase) => (
            <button
              key={phrase}
              type="button"
              disabled={isSending}
              onClick={() => onSendMessage(phrase)}
              className="min-h-[32px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--text-primary)] disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              {phrase}
            </button>
          ))}
        </div>

        {chatError && (
          <div
            role="status"
            className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-2.5 py-1.5 text-[11px] text-[var(--warning)]"
          >
            <span>{chatError}</span>
            <button
              type="button"
              onClick={onClearError}
              aria-label="Tutup pemberitahuan chat"
              className="shrink-0 font-semibold"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            maxLength={MAX_CHAT_LENGTH}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (chatError) onClearError();
            }}
            placeholder="Ketik pesan ke lawan..."
            className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] focus:outline-none sm:text-[13px]"
          />
          <button
            type="submit"
            disabled={isSending || !draft.trim()}
            aria-label="Kirim pesan"
            className="flex h-[40px] w-[40px] items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-contrast)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45 shrink-0"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5 text-[10px] text-[var(--text-muted)]">
          <span>Tidak ditampilkan di ringkasan hasil akhir</span>
          {draft.length >= 140 && (
            <span className="font-mono tabular-nums">
              {draft.length}/{MAX_CHAT_LENGTH}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
