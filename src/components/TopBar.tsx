import { useEffect } from 'react';
import {
  BookOpen,
  History,
  Lock,
  Menu,
  Settings,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Swords,
  X,
} from 'lucide-react';

export type AppRoute =
  | 'setup'
  | 'exam-room'
  | 'share'
  | 'battle'
  | 'practice'
  | 'review'
  | 'history'
  | 'guide'
  | 'settings'
  | 'admin';

export type ThemeMode = 'light' | 'dark';
export type AccentColor = 'blue' | 'green';

interface TopBarProps {
  currentRoute: AppRoute;
  userName?: string;
  isDrawerOpen: boolean;
  isFocusLocked: boolean;
  hasActivePractice: boolean;
  hasStagedExam: boolean;
  stagedExamCount?: number;
  historyCount: number;
  isAdminAuthenticated?: boolean;
  adminPendingCount?: number;
  onOpenDrawer: () => void;
  onCloseDrawer: () => void;
  onNavigate: (route: AppRoute) => void;
  onPrimaryAction: () => void;
}

interface NavCategory {
  title: string;
  items: Array<{
    route: AppRoute;
    label: string;
    description: string;
    icon: typeof SlidersHorizontal;
    badge?: string;
    badgeTone?: 'warning' | 'success';
  }>;
}

export function TopBar({
  currentRoute,
  userName,
  isDrawerOpen,
  isFocusLocked,
  hasActivePractice,
  hasStagedExam,
  stagedExamCount = 0,
  historyCount,
  isAdminAuthenticated = false,
  adminPendingCount = 0,
  onOpenDrawer,
  onCloseDrawer,
  onNavigate,
  onPrimaryAction,
}: TopBarProps) {
  useEffect(() => {
    if (!isDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseDrawer();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDrawerOpen, onCloseDrawer]);

  const showContextualAction =
    !isFocusLocked &&
    (currentRoute === 'history' ||
      currentRoute === 'guide' ||
      currentRoute === 'review' ||
      currentRoute === 'share' ||
      currentRoute === 'battle' ||
      currentRoute === 'settings' ||
      currentRoute === 'admin');

  const navCategories: NavCategory[] = [
    {
      title: 'Latihan & Ujian',
      items: [
        {
          route: 'setup',
          label: 'Buat Latihan',
          description: 'Atur topik, tipe soal, dan waktu',
          icon: SlidersHorizontal,
        },
        {
          route: 'exam-room',
          label: 'Ruang Ujian',
          description: 'Pilih Mode Santai atau Mode Fokus',
          icon: ShieldCheck,
          badge: hasActivePractice
            ? 'Aktif'
            : stagedExamCount > 0
              ? `${stagedExamCount} Siap`
              : hasStagedExam
                ? 'Siap'
                : undefined,
        },
      ],
    },
    {
      title: 'Arsip & Kolaborasi',
      items: [
        {
          route: 'history',
          label: 'Riwayat',
          description: 'Progres, skor, dan pembahasan',
          icon: History,
          badge: historyCount > 0 ? String(historyCount) : undefined,
        },
        {
          route: 'share',
          label: 'Berbagi',
          description: 'Kirim & terima paket soal',
          icon: Share2,
        },
        {
          route: 'battle',
          label: 'Tanding 1 vs 1',
          description: 'Duel soal yang sama dengan timer live',
          icon: Swords,
        },
      ],
    },
    {
      title: 'Panduan & Preferensi',
      items: [
        {
          route: 'guide',
          label: 'Panduan',
          description: 'Tips kata kunci & kisi-kisi guru',
          icon: BookOpen,
        },
        {
          route: 'settings',
          label: 'Pengaturan',
          description: 'Tema, warna aksen & suara hitung mundur',
          icon: Settings,
        },
        {
          route: 'admin',
          label: 'Admin Akses AI',
          description: 'Kelola persetujuan & kuota akses AI',
          icon: Lock,
          badge:
            isAdminAuthenticated && adminPendingCount > 0
              ? `${adminPendingCount} Baru`
              : isAdminAuthenticated
                ? 'Aktif'
                : undefined,
          badgeTone:
            isAdminAuthenticated && adminPendingCount > 0
              ? 'warning'
              : isAdminAuthenticated
                ? 'success'
                : undefined,
        },
      ],
    },
  ];

  const handleSelectItem = (route: AppRoute) => {
    if (isFocusLocked) return;
    onNavigate(route);
    onCloseDrawer();
  };

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md transition-colors no-print pt-safe">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 pb-3 sm:px-6">
          {/* Left: Menu Drawer Trigger + Brand Title */}
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            {!isFocusLocked ? (
              <button
                type="button"
                onClick={onOpenDrawer}
                aria-label="Buka menu navigasi"
                aria-expanded={isDrawerOpen}
                aria-controls="aksara-sidebar-drawer"
                className="relative flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] transition-all duration-150 hover:border-[var(--border-strong)] active:scale-95 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
                {isAdminAuthenticated && adminPendingCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[var(--warning)] ring-2 ring-[var(--bg-surface)]"
                  />
                )}
              </button>
            ) : (
              <span
                aria-hidden="true"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)] shrink-0"
                title="Menu dikunci saat Mode Fokus aktif"
              >
                <Lock className="h-4 w-4" />
              </span>
            )}

            {isFocusLocked ? (
              <span className="truncate text-lg font-bold tracking-tight text-[var(--text-primary)]">
                Aksara Latih
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('setup')}
                className="min-h-[44px] flex items-center text-left text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              >
                Aksara Latih
              </button>
            )}
          </div>

          {/* Right: Lock Badge OR Contextual CTA */}
          <div className="flex items-center gap-2 shrink-0">
            {isFocusLocked ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--warning)] whitespace-nowrap">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mode Fokus Terkunci</span>
              </span>
            ) : (
              <>
                {hasActivePractice && currentRoute !== 'practice' && currentRoute !== 'exam-room' && (
                  <button
                    type="button"
                    onClick={() => onNavigate('practice')}
                    className="min-h-[40px] rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 whitespace-nowrap sm:px-4 sm:text-sm"
                  >
                    Lanjutkan Sesi
                  </button>
                )}

                {showContextualAction && !hasActivePractice && (
                  <button
                    type="button"
                    onClick={onPrimaryAction}
                    className="min-h-[40px] rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-contrast)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-95 whitespace-nowrap sm:px-4 sm:text-sm"
                  >
                    Latihan Baru
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* Left Slide-in Navigation Drawer (Locked & Closed automatically during Mode Fokus) */}
      <div
        aria-hidden={!isDrawerOpen || isFocusLocked}
        className={`fixed inset-0 z-50 no-print transition-opacity duration-200 ${
          isDrawerOpen && !isFocusLocked
            ? 'pointer-events-auto opacity-100'
            : 'pointer-events-none opacity-0'
        }`}
      >
        {/* Dark Backdrop */}
        <div
          onClick={onCloseDrawer}
          className="absolute inset-0 bg-slate-950/65 backdrop-blur-[2px]"
        />

        {/* Drawer Panel */}
        <aside
          id="aksara-sidebar-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Menu navigasi Aksara Latih"
          className={`relative flex h-full w-80 max-w-[84vw] flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl transition-transform duration-200 ease-out pt-safe pb-safe ${
            isDrawerOpen && !isFocusLocked ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 pb-3.5 pt-2">
            <div className="min-w-0">
              <p className="text-base font-bold tracking-tight text-[var(--text-primary)]">
                Aksara Latih
              </p>
              <p className="truncate text-xs font-normal text-[var(--text-secondary)]">
                {userName ? `Masuk sebagai ${userName}` : 'Navigasi ruang belajar'}
              </p>
            </div>
            <button
              type="button"
              onClick={onCloseDrawer}
              aria-label="Tutup menu navigasi"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Categorized Navigation Items */}
          <nav
            aria-label="Daftar menu utama"
            className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
          >
            {navCategories.map((category) => (
              <div key={category.title}>
                <p className="px-2.5 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                  {category.title}
                </p>
                <ul className="mt-2 space-y-1.5">
                  {category.items.map((item) => {
                    const Icon = item.icon;
                    const isActive =
                      currentRoute === item.route ||
                      (item.route === 'exam-room' && currentRoute === 'practice');

                    return (
                      <li key={item.route}>
                        <button
                          type="button"
                          disabled={isFocusLocked}
                          onClick={() => handleSelectItem(item.route)}
                          aria-current={isActive ? 'page' : undefined}
                          className={`min-h-[48px] flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-all duration-150 active:scale-[0.98] ${
                            isActive
                              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                              : 'border-transparent bg-transparent text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]'
                          }`}
                        >
                          <span
                            className={`flex h-9 w-9 items-center justify-center rounded-lg border shrink-0 ${
                              isActive
                                ? 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]'
                            }`}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`truncate text-sm font-medium ${
                                  isActive
                                    ? 'font-semibold text-[var(--accent-text)]'
                                    : 'text-[var(--text-primary)]'
                                }`}
                              >
                                {item.label}
                              </span>
                              {item.badge && (
                                <span
                                  className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                                    isActive
                                      ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                                      : item.badgeTone === 'warning'
                                        ? 'border border-[var(--warning-border)]/50 bg-[var(--warning-soft)] text-[var(--warning)]'
                                        : item.badgeTone === 'success'
                                          ? 'border border-[var(--success-border)]/50 bg-[var(--success-soft)] text-[var(--success)]'
                                          : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]'
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            <p className="truncate text-[11px] font-normal text-[var(--text-secondary)]">
                              {item.description}
                            </p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          {/* Drawer Footer Hint */}
          <div className="border-t border-[var(--border-hairline)] px-4 pt-3 pb-1 text-[11px] text-[var(--text-muted)]">
            Aksara Latih · Mode Santai &amp; Mode Fokus
          </div>
        </aside>
      </div>
    </>
  );
}
