'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Users, CheckCircle, Clock, XCircle, Blocks, ClipboardCheck, UserPlus, UserCog, ChevronRight, MapPin } from 'lucide-react';
import AdminLayout, { useStaff } from './AdminLayout';
import { DashboardStats, UserRow, adminApi, apiError, formatDateTime, fullName } from '@/services/adminApi';
import { ErrorBox, KycBadge, PageHeader, ReviewBadge } from './ui';

function StatCard({ href, label, value, icon: Icon, tone, hint }: {
  href: string; label: string; value: number; icon: typeof Users; tone: string; hint?: string;
}) {
  return (
    <Link href={href} className="group rounded-xl bg-white p-5 shadow-sm ring-1 ring-gray-100 transition hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-gray-600">{label}</p>
          <p className="mt-2 text-3xl font-bold text-gray-900">{value.toLocaleString('vi-VN')}</p>
          {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
        </div>
        <span className={`rounded-lg p-3 ${tone}`}><Icon className="h-6 w-6" /></span>
      </div>
    </Link>
  );
}

export default function AdminDashboard() {
  const me = useStaff();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recent, setRecent] = useState<UserRow[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([adminApi.dashboard(), adminApi.users({ limit: 5, sort: 'newest' })])
      .then(([s, u]) => { setStats(s.data); setRecent(u.data.items); })
      .catch(err => setError(apiError(err, 'Không tải được dữ liệu')));
  }, []);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <PageHeader title="Bảng điều khiển"
          subtitle={me ? `Xin chào ${me.fullName}. ${me.role === 'admin' ? 'Bạn quản lý các tài khoản quản lý và theo dõi nhật ký hoạt động.' : 'Bạn phụ trách duyệt hồ sơ và quản lý người dùng.'}` : ' '} />
        {error && <ErrorBox>{error}</ErrorBox>}
        {me?.role === 'manager' && stats && stats.provinces?.length === 0 && (
          <ErrorBox>Bạn chưa được phân công tỉnh/thành nào. Quản trị viên cần phân công trước khi bạn xem được người dùng.</ErrorBox>
        )}

        {!stats ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => <div key={i} className="h-32 animate-pulse rounded-xl bg-gray-200" />)}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard href="/admin/reviews" label="Hồ sơ chờ duyệt" value={stats.review_pending} icon={ClipboardCheck}
              tone="bg-orange-100 text-orange-600" hint={stats.review_pending ? 'Cần quản lý xử lý' : 'Không có hồ sơ tồn đọng'} />
            <StatCard href="/admin/users" label="Tổng người dùng" value={stats.total_users} icon={Users} tone="bg-blue-100 text-blue-600"
              hint={`${stats.active_users.toLocaleString('vi-VN')} tài khoản đang hoạt động`} />
            <StatCard href="/admin/users?sort=newest" label="Đăng ký hôm nay" value={stats.new_today} icon={UserPlus} tone="bg-sky-100 text-sky-600" />
            <StatCard href="/admin/users?kyc=verified" label="KYC đã xác thực" value={stats.kyc_verified} icon={CheckCircle} tone="bg-green-100 text-green-600" />
            <StatCard href="/admin/users?kyc=in_progress" label="Chưa hoàn tất KYC" value={stats.kyc_pending} icon={Clock} tone="bg-yellow-100 text-yellow-600" />
            <StatCard href="/admin/users?kyc=rejected" label="KYC bị từ chối" value={stats.kyc_rejected} icon={XCircle} tone="bg-red-100 text-red-600" />
            {me?.role === 'manager' && stats.provinces && stats.provinces.length > 0 && (
              <StatCard href="/admin/provinces" label="Tỉnh/thành phụ trách" value={stats.provinces.length} icon={MapPin} tone="bg-teal-100 text-teal-600" />
            )}
            <StatCard href={me?.role === 'admin' ? '/admin/blockchain' : '/admin/users?kyc=verified'} label="Định danh trên Blockchain" value={stats.blockchain_records} icon={Blocks} tone="bg-purple-100 text-purple-600" />
            {stats.staff && (
              <StatCard href="/admin/staff" label="Tài khoản quản lý" value={stats.staff.total} icon={UserCog} tone="bg-gray-100 text-gray-700"
                hint={`${stats.staff.active} đang hoạt động`} />
            )}
          </div>
        )}

        <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
          <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
            <h2 className="font-semibold text-gray-900">Người dùng mới nhất</h2>
            <Link href="/admin/users" className="text-sm font-medium text-blue-600 hover:text-blue-800">Xem tất cả →</Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-gray-600">
                <tr><th className="px-5 py-3 font-medium">Họ tên</th><th className="px-5 py-3 font-medium">Email / SĐT</th><th className="px-5 py-3 font-medium">KYC</th><th className="px-5 py-3 font-medium">Ngày tạo</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {recent.map(u => (
                  <tr key={u.id} className="hover:bg-gray-50">
                    <td className="px-5 py-3 font-medium text-gray-900">{fullName(u)}</td>
                    <td className="px-5 py-3 text-gray-600">{u.email || u.phone || '—'}</td>
                    <td className="px-5 py-3"><div className="flex gap-1.5"><KycBadge status={u.kycStatus} step={u.kycStep} /><ReviewBadge status={u.reviewStatus} /></div></td>
                    <td className="px-5 py-3 text-gray-600">{formatDateTime(u.createdAt)}</td>
                    <td className="px-5 py-3 text-right"><Link href={`/admin/users/${u.id}`} className="inline-flex text-blue-600 hover:text-blue-800" aria-label="Chi tiết"><ChevronRight className="h-4 w-4" /></Link></td>
                  </tr>
                ))}
                {stats && recent.length === 0 && <tr><td colSpan={5} className="px-5 py-8 text-center text-gray-500">Chưa có người dùng</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
