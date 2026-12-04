'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import AdminLayout from './AdminLayout';
import { Paginated, REVIEW_REASON_LABEL, UserRow, adminApi, apiError, formatDateTime, fullName } from '@/services/adminApi';
import { useProvinces } from './provinces';
import { useStaff } from './AdminLayout';
import {
  AccountBadge, Badge, EmptyState, ErrorBox, FilterChips, KycBadge, PageHeader, Pagination, ReviewBadge, SearchInput, TableSkeleton, useToast,
} from './ui';

type Mode = 'all' | 'review';

const KYC_OPTIONS = [
  { key: 'all', label: 'Tất cả' }, { key: 'verified', label: 'Đã xác thực' }, { key: 'in_progress', label: 'Đang làm KYC' },
  { key: 'not_started', label: 'Chưa làm KYC' }, { key: 'rejected', label: 'Bị từ chối' },
] as const;
const ACCOUNT_OPTIONS = [
  { key: 'all', label: 'Mọi tài khoản' }, { key: 'active', label: 'Hoạt động' }, { key: 'disabled', label: 'Vô hiệu hoá' }, { key: 'locked', label: 'Tạm khoá' },
] as const;
const SORT_OPTIONS = [
  { key: 'newest', label: 'Mới nhất' }, { key: 'oldest', label: 'Cũ nhất' }, { key: 'last_login', label: 'Đăng nhập gần đây' }, { key: 'name', label: 'Tên A–Z' },
];

/** Danh sách người dùng với tìm kiếm, lọc, sắp xếp và phân trang phía máy chủ (chạy được với hàng nghìn tài khoản). */
export default function AdminUsersPage({ mode = 'all' }: { mode?: Mode }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = useMemo(() => ({
    page: Number(params.get('page')) || 1,
    limit: Number(params.get('limit')) || 20,
    search: params.get('search') ?? '',
    kyc: params.get('kyc') ?? 'all',
    account: params.get('account') ?? 'all',
    sort: params.get('sort') ?? 'newest',
    province: params.get('province') ?? 'all',
  }), [params]);
  const me = useStaff();
  const { items: provinces, names } = useProvinces();

  const [data, setData] = useState<Paginated<UserRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const toast = useToast();
  // Quay lại sau khi xoá tài khoản ở trang chi tiết.
  useEffect(() => {
    if (params.get('deleted') !== '1') return;
    let message = 'Đã xoá tài khoản và toàn bộ dữ liệu của người dùng';
    try {
      message = sessionStorage.getItem('adminToast') || message;
      sessionStorage.removeItem('adminToast');
    } catch {}
    toast.show(message);
    router.replace(pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = useCallback((patch: Partial<typeof q>) => {
    const next = { ...q, ...patch };
    if (!('page' in patch)) next.page = 1;   // đổi bất kỳ bộ lọc nào thì quay về trang đầu
    const sp = new URLSearchParams();
    Object.entries(next).forEach(([k, v]) => {
      const defaults: Record<string, string | number> = { page: 1, limit: 20, search: '', kyc: 'all', account: 'all', sort: 'newest', province: 'all' };
      if (v !== defaults[k]) sp.set(k, String(v));
    });
    router.replace(`${pathname}${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  }, [q, router, pathname]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    adminApi.users({ ...q, review: mode === 'review' ? 'pending' : undefined, kyc: mode === 'review' ? undefined : q.kyc })
      .then(r => { if (!cancelled) setData(r.data); })
      .catch(err => { if (!cancelled) setError(apiError(err, 'Không tải được danh sách')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [q, mode]);

  const onSearch = useCallback((v: string) => update({ search: v }), [update]);

  return (
    <AdminLayout>
      <div className="space-y-5">
        {mode === 'review' ? (
          <PageHeader title="Duyệt hồ sơ"
            subtitle={<>Hồ sơ đã định danh nhưng cần người kiểm tra lại: khuôn mặt ở mức <b>cần xem lại</b> hoặc người dùng <b>đã sửa tay</b> thông tin CCCD. Hồ sơ cũ nhất được xếp trước.</>} />
        ) : (
          <PageHeader title="Người dùng" subtitle={data ? `${data.total.toLocaleString('vi-VN')} tài khoản phù hợp` : ' '} />
        )}

        <div className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
          <div className="flex flex-wrap gap-3">
            <SearchInput value={q.search} onChange={onSearch} placeholder={me?.role === 'admin' ? 'Tìm theo tên, email, số điện thoại, số CCCD (12 số) hoặc DID' : 'Tìm theo tên, email, số điện thoại hoặc số CCCD (12 số)'} />
            <select value={q.province} onChange={e => update({ province: e.target.value })} aria-label="Tỉnh/thành"
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
              <option value="all">{me?.role === 'admin' ? 'Mọi tỉnh/thành' : 'Mọi tỉnh phụ trách'}</option>
              {me?.role === 'admin' && <option value="none">Chưa xác định tỉnh</option>}
              {(provinces ?? []).map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
            {mode === 'all' && (
              <select value={q.sort} onChange={e => update({ sort: e.target.value })} aria-label="Sắp xếp"
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {SORT_OPTIONS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
            )}
          </div>
          {mode === 'all' && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <FilterChips value={q.kyc} options={[...KYC_OPTIONS]} onChange={v => update({ kyc: v })} />
              <FilterChips value={q.account} options={[...ACCOUNT_OPTIONS]} onChange={v => update({ account: v })} />
            </div>
          )}
          <p className="text-xs text-gray-500">Họ tên, quê quán, địa chỉ trên CCCD được mã hoá nên không tìm được; số CCCD tìm được qua mã băm khi nhập đủ 12 chữ số.</p>
        </div>

        {error && <ErrorBox>{error}</ErrorBox>}

        <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
          {loading && !data ? <TableSkeleton /> : data && data.items.length === 0 ? (
            <EmptyState>{me?.role === 'manager' && me.provinces?.length === 0
              ? 'Bạn chưa được phân công tỉnh/thành nào nên chưa có người dùng để quản lý. Liên hệ quản trị viên.'
              : mode === 'review' ? 'Không có hồ sơ nào chờ duyệt.' : 'Không tìm thấy người dùng phù hợp.'}</EmptyState>
          ) : data && (
            <>
              <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-50' : ''}`}>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-gray-600">
                    <tr>
                      <th className="px-4 py-3 font-medium">Họ tên</th>
                      <th className="px-4 py-3 font-medium">Email / SĐT</th>
                      <th className="px-4 py-3 font-medium">Tỉnh/thành</th>
                      <th className="px-4 py-3 font-medium">KYC</th>
                      {mode === 'review' ? <th className="px-4 py-3 font-medium">Lý do cần duyệt</th> : <th className="px-4 py-3 font-medium">Tài khoản</th>}
                      <th className="px-4 py-3 font-medium">{mode === 'review' ? 'Ngày tạo' : 'Đăng nhập cuối'}</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.items.map(u => (
                      <tr key={u.id} className="cursor-pointer hover:bg-gray-50" onClick={() => router.push(`/admin/users/${u.id}`)}>
                        <td className="px-4 py-3 font-medium text-gray-900">{fullName(u)}</td>
                        <td className="px-4 py-3 text-gray-600">
                          <div>{u.email || '—'}</div>
                          {u.phone && <div className="text-xs text-gray-500">{u.phone}</div>}
                        </td>
                        <td className="px-4 py-3 text-gray-700">{u.provinceCode ? names.get(u.provinceCode) ?? u.provinceCode : <span className="text-gray-400">Chưa xác định</span>}</td>
                        <td className="px-4 py-3"><div className="flex flex-wrap gap-1.5"><KycBadge status={u.kycStatus} step={u.kycStep} /><ReviewBadge status={u.reviewStatus} />{u.integrityStatus === 'tampered' && <Badge tone="red">Dữ liệu bị sửa</Badge>}</div></td>
                        {mode === 'review' ? (
                          <td className="px-4 py-3"><div className="flex flex-wrap gap-1.5">{(u.reviewReasons ?? []).map(r => <Badge key={r} tone="orange">{REVIEW_REASON_LABEL[r] ?? r}</Badge>)}</div></td>
                        ) : (
                          <td className="px-4 py-3"><AccountBadge isActive={u.isActive} isLocked={u.isLocked} /></td>
                        )}
                        <td className="px-4 py-3 text-gray-600">{formatDateTime(mode === 'review' ? u.createdAt : u.lastLoginAt)}</td>
                        <td className="px-4 py-3 text-right">
                          <Link href={`/admin/users/${u.id}`} onClick={e => e.stopPropagation()} className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-800">
                            {mode === 'review' ? 'Duyệt' : 'Chi tiết'}<ChevronRight className="h-4 w-4" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={data.page} pages={data.pages} total={data.total} limit={data.limit}
                onPage={p => update({ page: p })} onLimit={l => update({ limit: l })} />
            </>
          )}
        </div>
      </div>
      {toast.node}
    </AdminLayout>
  );
}
