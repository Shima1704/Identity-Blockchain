'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, Info, ShieldAlert, UserCog, UserX } from 'lucide-react';
import { StaffNotification, adminApi, formatDateTime } from '@/services/adminApi';

const ICON = {
  warning: { icon: AlertTriangle, tone: 'bg-red-100 text-red-600' },
  info: { icon: Info, tone: 'bg-blue-100 text-blue-600' },
  account_deleted: { icon: UserX, tone: 'bg-gray-200 text-gray-700' },
  integrity: { icon: ShieldAlert, tone: 'bg-red-100 text-red-700' },
  contact_changed: { icon: UserCog, tone: 'bg-amber-100 text-amber-700' },
} as const;

/**
 * Managers: messages from the administrator. Administrator: system alerts (data changed outside
 * the application). Checked when a page opens and every minute.
 */
export default function NotificationBell({ title = 'Thông báo từ quản trị viên' }: { title?: string }) {
  const [items, setItems] = useState<StaffNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    adminApi.myNotifications().then(r => { setItems(r.data.items); setUnread(r.data.unread); }).catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', esc); };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    // Opening the list counts as reading it; the unread dots stay visible until it is closed.
    if (next && unread > 0) adminApi.markNotificationsRead().then(r => setUnread(r.data.unread)).catch(() => {});
    if (!next) load();
  };

  return (
    <div className="relative" ref={box}>
      <button onClick={toggle} aria-label={`Thông báo${unread ? ` (${unread} chưa đọc)` : ''}`} aria-expanded={open}
        className="relative rounded-lg p-2 text-gray-600 hover:bg-gray-100">
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Thông báo" className="absolute right-0 z-40 mt-2 w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-xl bg-white shadow-xl ring-1 ring-gray-200">
          <div className="border-b border-gray-100 px-4 py-3 font-semibold text-gray-900">{title}</div>
          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-gray-500">Chưa có thông báo nào</p>
            ) : items.map(n => {
              const { icon: Icon, tone } = ICON[n.kind] ?? ICON.info;
              return (
                <div key={n.id} className={`flex gap-3 border-b border-gray-50 px-4 py-3 last:border-0 ${n.readAt ? '' : 'bg-amber-50/60'}`}>
                  <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tone}`}><Icon className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-gray-900">{n.title}</p>
                    <p className="mt-0.5 whitespace-pre-line break-words text-sm text-gray-700">{n.message}</p>
                    <p className="mt-1 text-xs text-gray-500">{n.createdBy === 'system' ? 'Hệ thống' : `@${n.createdBy}`} · {formatDateTime(n.createdAt)}</p>
                  </div>
                  {!n.readAt && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-red-500" aria-label="Chưa đọc" />}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
