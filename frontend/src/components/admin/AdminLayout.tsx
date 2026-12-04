'use client';

import { ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3, Users, Blocks, LogOut, ClipboardCheck, UserCog, ScrollText, KeyRound, Menu, X, ShieldCheck, Map, ShieldAlert, Ban } from 'lucide-react';
import VNChainIcon from '@/components/shared/VNChainIcon';
import NotificationBell from './NotificationBell';
import {
  ROLE_LABEL, StaffProfile, StaffRole, adminApi, clearStaffSession, getStaffProfile, hasStaffToken, saveStaffSession,
} from '@/services/adminApi';

interface AdminLayoutProps {
  children: ReactNode;
  /** Pages only the root administrator may open (manager accounts, activity log). */
  adminOnly?: boolean;
}

const MENU: { href: string; label: string; icon: typeof BarChart3; roles: StaffRole[] }[] = [
  { href: '/admin', label: 'Bảng điều khiển', icon: BarChart3, roles: ['admin', 'manager'] },
  { href: '/admin/reviews', label: 'Duyệt hồ sơ', icon: ClipboardCheck, roles: ['admin', 'manager'] },
  { href: '/admin/users', label: 'Người dùng', icon: Users, roles: ['admin', 'manager'] },
  { href: '/admin/provinces', label: 'Tỉnh/thành', icon: Map, roles: ['admin', 'manager'] },
  // Full DIDs link anonymous on-chain records to real people: administrator only.
  { href: '/admin/blockchain', label: 'Bản ghi Blockchain', icon: Blocks, roles: ['admin'] },
  { href: '/admin/staff', label: 'Tài khoản quản lý', icon: UserCog, roles: ['admin'] },
  { href: '/admin/audit', label: 'Nhật ký hoạt động', icon: ScrollText, roles: ['admin'] },
  { href: '/admin/integrity', label: 'Toàn vẹn dữ liệu', icon: ShieldAlert, roles: ['admin'] },
  { href: '/admin/blocked', label: 'Bị chặn', icon: Ban, roles: ['admin'] },
  { href: '/admin/account', label: 'Tài khoản của tôi', icon: KeyRound, roles: ['admin', 'manager'] },
];

/** Signed-in staff member, re-checked with the server whenever a back-office page opens. */
export function useStaff(): StaffProfile | null {
  const [me, setMe] = useState<StaffProfile | null>(null);
  useEffect(() => setMe(getStaffProfile()), []);
  return me;
}

export default function AdminLayout({ children, adminOnly }: AdminLayoutProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<StaffProfile | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!hasStaffToken()) {
      router.replace('/admin/login');
      return;
    }
    setMe(getStaffProfile());
    adminApi.me().then(({ data }) => {
      setMe(data);
      try {
        localStorage.setItem('staffProfile', JSON.stringify(data));
      } catch {}
      if (data.mustChangePassword && pathname !== '/admin/account') router.replace('/admin/account');
      else if (adminOnly && data.role !== 'admin') router.replace('/admin');
    }).catch(() => {});
  }, [router, pathname, adminOnly]);

  useEffect(() => setOpen(false), [pathname]);

  const logout = async () => {
    try { await adminApi.logout(); } catch {}
    clearStaffSession();
    router.push('/admin/login');
  };

  const isActive = (href: string) => (href === '/admin' ? pathname === '/admin' : pathname.startsWith(href));
  const menu = MENU.filter(m => !me || m.roles.includes(me.role));
  const blocked = !me || (adminOnly && me.role !== 'admin') || (me.mustChangePassword && pathname !== '/admin/account');

  const sidebar = (
    <div className="flex h-full w-64 flex-col bg-gray-900 text-white">
      <div className="border-b border-gray-800 p-6">
        <div className="flex items-center gap-2">
          <VNChainIcon size={24} />
          <span className="text-xl font-semibold tracking-tight">VNChain</span>
        </div>
        <p className="mt-1 text-sm text-gray-400">Trang quản trị</p>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {menu.map(item => {
          const Icon = item.icon;
          const active = isActive(item.href);
          return (
            <Link key={item.href} href={item.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${active ? 'bg-blue-600 text-white' : 'text-gray-300 hover:bg-gray-800'}`}>
              <Icon className="h-5 w-5 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-gray-800 p-3">
        <button onClick={logout} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-gray-300 transition hover:bg-gray-800">
          <LogOut className="h-5 w-5" /> Đăng xuất
        </button>
        <p className="mt-3 text-center text-xs text-gray-500">© 2026 VNChain</p>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen bg-gray-100">
      <aside className="hidden lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="relative">{sidebar}
            <button onClick={() => setOpen(false)} aria-label="Đóng menu" className="absolute right-3 top-3 rounded p-1 text-gray-400 hover:text-white"><X className="h-5 w-5" /></button>
          </div>
          <div className="flex-1 bg-black/40" onClick={() => setOpen(false)} />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex items-center justify-between gap-4 bg-white px-4 py-3 shadow sm:px-6">
          <div className="flex items-center gap-3">
            <button onClick={() => setOpen(true)} aria-label="Mở menu" className="rounded p-1 text-gray-600 hover:bg-gray-100 lg:hidden"><Menu className="h-5 w-5" /></button>
            <h2 className="font-semibold text-gray-900"><span className="sm:hidden">Quản trị</span><span className="hidden sm:inline">VNChain – Quản trị</span></h2>
          </div>
          {me && (
            <div className="flex items-center gap-3">
              <NotificationBell title={me.role === 'admin' ? 'Cảnh báo hệ thống' : 'Thông báo từ quản trị viên'} />
              <div className="hidden text-right sm:block">
                <p className="text-sm font-medium text-gray-900">{me.fullName}</p>
                <p className="text-xs text-gray-500">@{me.username}{me.role === 'manager' && <> · phụ trách {me.provinces?.length ? `${me.provinces.length} tỉnh/thành` : 'chưa có tỉnh'}</>}</p>
              </div>
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${me.role === 'admin' ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'}`}>
                <ShieldCheck className="h-3.5 w-3.5" />{ROLE_LABEL[me.role]}
              </span>
            </div>
          )}
        </header>
        <main className="flex-1 overflow-auto p-4 sm:p-6">
          {blocked ? <div className="h-96 animate-pulse rounded-lg bg-gray-200" /> : children}
        </main>
      </div>
    </div>
  );
}

export { saveStaffSession };
