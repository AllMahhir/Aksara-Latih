import { AlertCircle, AlertTriangle, Bell, CheckCircle2, X } from 'lucide-react';
import type { InAppNotification, InAppNotificationTone } from '../utils/notifications';
import type { AppRoute } from './TopBar';

interface InAppNotificationsProps {
  notifications: InAppNotification[];
  hasTimeAlertOffset?: boolean;
  onDismiss: (id: string) => void;
  onActionNavigate: (route: AppRoute, notificationId: string) => void;
}

function getToneStyles(tone: InAppNotificationTone) {
  switch (tone) {
    case 'success':
      return {
        border: 'border-[var(--success-border)]/70',
        iconWrap: 'border-[var(--success-border)]/50 bg-[var(--success-soft)] text-[var(--success)]',
        titleColor: 'text-[var(--success)]',
        Icon: CheckCircle2,
        role: 'status' as const,
      };
    case 'warning':
      return {
        border: 'border-[var(--warning-border)]/70',
        iconWrap: 'border-[var(--warning-border)]/50 bg-[var(--warning-soft)] text-[var(--warning)]',
        titleColor: 'text-[var(--warning)]',
        Icon: AlertTriangle,
        role: 'status' as const,
      };
    case 'danger':
      return {
        border: 'border-[var(--danger-border)]/75',
        iconWrap: 'border-[var(--danger-border)]/50 bg-[var(--danger-soft)] text-[var(--danger)]',
        titleColor: 'text-[var(--danger)]',
        Icon: AlertCircle,
        role: 'alert' as const,
      };
    case 'info':
    default:
      return {
        border: 'border-[var(--accent-border)]/75',
        iconWrap: 'border-[var(--accent-border)]/50 bg-[var(--accent-soft)] text-[var(--accent-text)]',
        titleColor: 'text-[var(--accent-text)]',
        Icon: Bell,
        role: 'status' as const,
      };
  }
}

export function InAppNotifications({
  notifications,
  hasTimeAlertOffset = false,
  onDismiss,
  onActionNavigate,
}: InAppNotificationsProps) {
  if (notifications.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className={`pointer-events-none fixed right-3 left-3 z-40 flex flex-col gap-2 sm:left-auto sm:right-5 sm:w-[24rem] no-print ${
        hasTimeAlertOffset
          ? 'top-[calc(env(safe-area-inset-top,0px)+9.5rem)] sm:top-44'
          : 'top-[calc(env(safe-area-inset-top,0px)+4.25rem)] sm:top-20'
      }`}
    >
      {notifications.slice(0, 3).map((item) => {
        const styles = getToneStyles(item.tone);
        const Icon = styles.Icon;

        return (
          <div
            key={item.id}
            role={styles.role}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl border bg-[var(--bg-surface)]/95 p-3 shadow-2xl backdrop-blur-md transition-all ${styles.border}`}
          >
            <span
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${styles.iconWrap}`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>

            <div className="min-w-0 flex-1">
              <p className={`text-xs font-bold leading-snug sm:text-[13px] ${styles.titleColor}`}>
                {item.title}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-primary)]">
                {item.message}
              </p>
              {item.action && (
                <button
                  type="button"
                  onClick={() => onActionNavigate(item.action!.route, item.id)}
                  className="mt-2 inline-flex min-h-[30px] items-center rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)]"
                >
                  {item.action.label}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label={`Tutup notifikasi ${item.title}`}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
