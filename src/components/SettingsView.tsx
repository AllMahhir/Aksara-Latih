import { useEffect, useState, type FormEvent } from 'react';
import { Check, LogOut, Moon, Palette, Sun, Type, UserCheck, Volume2, VolumeX } from 'lucide-react';
import type { AccentColor, ThemeMode } from './TopBar';

interface SettingsViewProps {
  userName?: string;
  themeMode: ThemeMode;
  accentColor: AccentColor;
  soundEnabled: boolean;
  onUpdateUserName?: (nextName: string) => void;
  onLogoutUserName?: () => void;
  onChangeTheme: (mode: ThemeMode) => void;
  onChangeAccent: (accent: AccentColor) => void;
  onChangeSoundEnabled: (enabled: boolean) => void;
}

export function SettingsView({
  userName = '',
  themeMode,
  accentColor,
  soundEnabled,
  onUpdateUserName,
  onLogoutUserName,
  onChangeTheme,
  onChangeAccent,
  onChangeSoundEnabled,
}: SettingsViewProps) {
  const [nameDraft, setNameDraft] = useState(userName);
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  useEffect(() => {
    setNameDraft(userName);
  }, [userName]);

  const handleSaveName = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = nameDraft.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2) {
      setNameError('Nama minimal 2 huruf.');
      setNameNotice(null);
      return;
    }
    setNameError(null);
    onUpdateUserName?.(cleaned.slice(0, 40));
    setNameNotice('Nama pengguna tersimpan permanen di perangkat ini.');
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:py-10">
      <div className="border-b border-[var(--border-hairline)] pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
          Pengaturan Tampilan
        </h1>
        <p className="mt-1.5 text-sm font-normal leading-relaxed text-[var(--text-secondary)]">
          Sesuaikan profil nama, tema warna, dan suara hitung mundur agar nyaman dipakai di HP
          maupun desktop. Semua preferensi tersimpan otomatis di perangkat Anda.
        </p>
      </div>

      <div className="mt-6 space-y-6">
        {onUpdateUserName && (
          <section
            aria-label="Profil nama pengguna"
            className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--accent-text)] shrink-0">
                <UserCheck className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Profil Nama Pengguna
                </h2>
                <p className="mt-0.5 text-xs font-normal text-[var(--text-secondary)]">
                  Nama ini tersimpan permanen selama data situs di Chrome atau aplikasi tidak
                  dihapus.
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveName} className="mt-4 flex flex-col gap-3 sm:flex-row">
              <input
                type="text"
                value={nameDraft}
                maxLength={40}
                onChange={(e) => {
                  setNameDraft(e.target.value);
                  if (nameError) setNameError(null);
                  if (nameNotice) setNameNotice(null);
                }}
                placeholder="Nama Anda"
                aria-label="Ubah nama pengguna"
                className="min-h-[44px] flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:bg-[var(--bg-surface)] focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-[0.98] whitespace-nowrap"
              >
                Simpan Nama
              </button>
              {onLogoutUserName && (
                <button
                  type="button"
                  onClick={onLogoutUserName}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--danger-border)] hover:text-[var(--danger)] whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ganti Akun Nama</span>
                </button>
              )}
            </form>
            {nameError && (
              <p role="alert" className="mt-2 text-xs font-medium text-[var(--danger)]">
                {nameError}
              </p>
            )}
            {nameNotice && (
              <p role="status" className="mt-2 text-xs font-medium text-[var(--success)]">
                {nameNotice}
              </p>
            )}
          </section>
        )}

        {/* Theme Mode Card */}
        <section
          aria-label="Pilih tema tampilan"
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--accent-text)] shrink-0">
              {themeMode === 'dark' ? (
                <Moon className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Sun className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Mode Tema Aplikasi
              </h2>
              <p className="mt-0.5 text-xs font-normal text-[var(--text-secondary)]">
                Mode Gelap mengurangi silau layar saat berlatih lama di malam hari.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onChangeTheme('dark')}
              aria-pressed={themeMode === 'dark'}
              className={`min-h-[56px] flex items-center justify-between gap-3 rounded-xl border p-4 text-left transition-all duration-150 active:scale-[0.98] ${
                themeMode === 'dark'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-emerald-400 border border-slate-700 shrink-0">
                  <Moon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Mode Gelap</p>
                  <p className="text-xs font-normal text-[var(--text-secondary)]">
                    Latar gelap nyaman di mata
                  </p>
                </div>
              </div>
              {themeMode === 'dark' && (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shrink-0">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onChangeTheme('light')}
              aria-pressed={themeMode === 'light'}
              className={`min-h-[56px] flex items-center justify-between gap-3 rounded-xl border p-4 text-left transition-all duration-150 active:scale-[0.98] ${
                themeMode === 'light'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white text-amber-500 border border-slate-200 shrink-0">
                  <Sun className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Mode Terang</p>
                  <p className="text-xs font-normal text-[var(--text-secondary)]">
                    Latar cerah kontras tinggi
                  </p>
                </div>
              </div>
              {themeMode === 'light' && (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shrink-0">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
            </button>
          </div>
        </section>

        {/* Accent Color Card */}
        <section
          aria-label="Pilih warna aksen"
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--accent-text)] shrink-0">
              <Palette className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Warna Aksen</h2>
              <p className="mt-0.5 text-xs font-normal text-[var(--text-secondary)]">
                Diterapkan langsung ke tombol utama, chip aktif, dan indikator progres di seluruh
                halaman.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onChangeAccent('green')}
              aria-pressed={accentColor === 'green'}
              className={`min-h-[56px] flex items-center justify-between gap-3 rounded-xl border p-4 text-left transition-all duration-150 active:scale-[0.98] ${
                accentColor === 'green'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="h-7 w-7 rounded-full bg-emerald-500 ring-2 ring-emerald-300/40 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Hijau Emerald</p>
                  <p className="text-xs font-normal text-[var(--text-secondary)]">
                    Tenang dan fokus
                  </p>
                </div>
              </div>
              {accentColor === 'green' && (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shrink-0">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onChangeAccent('blue')}
              aria-pressed={accentColor === 'blue'}
              className={`min-h-[56px] flex items-center justify-between gap-3 rounded-xl border p-4 text-left transition-all duration-150 active:scale-[0.98] ${
                accentColor === 'blue'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="h-7 w-7 rounded-full bg-blue-600 ring-2 ring-blue-300/40 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Biru Klasik</p>
                  <p className="text-xs font-normal text-[var(--text-secondary)]">
                    Akademik dan tegas
                  </p>
                </div>
              </div>
              {accentColor === 'blue' && (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shrink-0">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
            </button>
          </div>
        </section>

        {/* Countdown Audio Card */}
        <section
          aria-label="Pengaturan suara hitung mundur"
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--accent-text)] shrink-0">
              {soundEnabled ? (
                <Volume2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <VolumeX className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Suara Hitung Mundur
              </h2>
              <p className="mt-0.5 text-xs font-normal text-[var(--text-secondary)]">
                Putar suara bahasa Inggris (en-US) atau nada halus saat hitung mundur sebelum
                generate soal dan mulai ujian.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onChangeSoundEnabled(true)}
              aria-pressed={soundEnabled}
              className={`min-h-[56px] flex items-center justify-between gap-3 rounded-xl border p-4 text-left transition-all duration-150 active:scale-[0.98] ${
                soundEnabled
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--bg-surface)] text-[var(--accent-text)] border border-[var(--border-hairline)] shrink-0">
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Suara Aktif</p>
                  <p className="text-xs font-normal text-[var(--text-secondary)]">
                    Bawaan · Dengan fallback WebView
                  </p>
                </div>
              </div>
              {soundEnabled && (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shrink-0">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onChangeSoundEnabled(false)}
              aria-pressed={!soundEnabled}
              className={`min-h-[56px] flex items-center justify-between gap-3 rounded-xl border p-4 text-left transition-all duration-150 active:scale-[0.98] ${
                !soundEnabled
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-hairline)] shrink-0">
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Mode Hening</p>
                  <p className="text-xs font-normal text-[var(--text-secondary)]">
                    Hitung mundur visual tanpa audio
                  </p>
                </div>
              </div>
              {!soundEnabled && (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shrink-0">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
            </button>
          </div>
        </section>

        {/* Live Preview & Typography Info */}
        <section
          aria-label="Pratinjau komponen tema"
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Type className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Pratinjau Tipografi &amp; Komponen</span>
          </div>

          <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-text)]">
                Plus Jakarta Sans · Offline Ready
              </span>
              <span className="font-mono text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                {themeMode === 'dark' ? 'Gelap' : 'Terang'} ·{' '}
                {accentColor === 'green' ? 'Hijau' : 'Biru'}
              </span>
            </div>
            <p className="mt-3 text-base font-bold text-[var(--text-primary)]">
              Contoh Judul Pertanyaan Latihan
            </p>
            <p className="mt-1 text-sm font-normal leading-relaxed text-[var(--text-secondary)]">
              Teks soal dan deskripsi menggunakan ketebalan 400 dengan jarak baris lega agar tetap
              nyaman dibaca di layar HP.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-contrast)]">
                Tombol Utama
              </span>
              <span className="rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)]">
                Opsi Terpilih
              </span>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
