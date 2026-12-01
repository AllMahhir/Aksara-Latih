import { useState, type FormEvent } from 'react';
import { ArrowRight, UserCheck } from 'lucide-react';

interface NameLoginViewProps {
  initialName?: string;
  onLogin: (name: string) => void;
}

export function NameLoginView({ initialName = '', onLogin }: NameLoginViewProps) {
  const [nameInput, setNameInput] = useState(initialName);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = nameInput.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2) {
      setError('Masukkan nama Anda minimal 2 huruf agar bisa dikenali.');
      return;
    }
    onLogin(cleaned.slice(0, 40));
  };

  return (
    <main className="min-h-[100dvh] flex flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-8 text-[var(--text-primary)] pt-safe pb-safe">
      <div className="aksara-fade-up w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] shrink-0">
            <UserCheck className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">Aksara Latih</p>
            <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
              Masuk dengan Nama
            </h1>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[var(--text-secondary)]">
          Cukup tuliskan nama panggilan atau nama lengkap Anda sekali saja. Nama akan tersimpan
          otomatis di browser maupun aplikasi ini.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          <div>
            <label
              htmlFor="aksara-login-name"
              className="block text-sm font-semibold text-[var(--text-primary)]"
            >
              Nama Anda
            </label>
            <input
              id="aksara-login-name"
              type="text"
              value={nameInput}
              maxLength={40}
              autoComplete="name"
              autoFocus
              onChange={(e) => {
                setNameInput(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Contoh: Zulfikar atau Nadia"
              className="mt-2 min-h-[48px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-3 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent-border)] focus:bg-[var(--bg-surface)] focus:outline-none"
            />
            {error && (
              <p role="alert" className="mt-2 text-xs font-medium text-[var(--danger)]">
                {error}
              </p>
            )}
          </div>

          <button
            type="submit"
            className="min-h-[48px] flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            <span>Masuk ke Ruang Belajar</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        <p className="mt-5 border-t border-[var(--border-hairline)] pt-4 text-xs leading-relaxed text-[var(--text-muted)]">
          Tersimpan permanen selama data situs di Chrome atau aplikasi tidak dihapus · Dapat diubah
          kapan saja lewat menu Pengaturan.
        </p>
      </div>
    </main>
  );
}
