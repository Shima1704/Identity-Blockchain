'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { X } from 'lucide-react';
import AdminLayout from './AdminLayout';
import { AUDIT_ACTION_LABEL, AuditRow, INTEGRITY_LABEL, Paginated, REVIEW_REASON_LABEL, ROLE_LABEL, adminApi, apiError, formatDateTime } from '@/services/adminApi';
import { Badge, EmptyState, ErrorBox, PageHeader, Pagination, SearchInput, TableSkeleton, Tone } from './ui';

const ACTION_TONE: Record<string, Tone> = {
  login: 'gray', login_failed: 'yellow', password_changed: 'gray',
  view_user: 'blue', view_cccd_image: 'purple',
  kyc_approved: 'green', kyc_rejected: 'red',
  user_disabled: 'red', user_enabled: 'green', user_unlocked: 'blue',
  staff_created: 'green', staff_disabled: 'red', staff_enabled: 'green', staff_password_reset: 'orange',
  staff_provinces_changed: 'blue', staff_deleted: 'red', staff_delete_denied: 'yellow', staff_notified: 'orange',
  integrity_alert: 'red', data_restored: 'purple', identity_anchored: 'blue', user_deleted: 'red',
  contact_changed: 'orange', block_lifted: 'green',
};

const CHAIN_LABEL: Record<string, string> = {
  updated: 'đã cập nhật trên chuỗi', not_anchored: 'hồ sơ chưa lên chuỗi', unavailable: 'không kết nối được', failed: 'cập nhật thất bại',
};

const DETAIL_LABEL: Record<string, string> = {
  reason: 'Lý do', note: 'Ghi chú', reasons: 'Lý do cần duyệt', chain: 'Blockchain', full_name: 'Họ tên', locked_minutes: 'Khoá (phút)',
  provinces: 'Tỉnh', before: 'Trước', after: 'Sau', message: 'Nội dung', kind: 'Loại', bulk: 'Tạo hàng loạt',
  fields: 'Trường', db_match: 'Khớp mã băm lưu kèm', status_match: 'Khớp trạng thái KYC', status_after: 'Sau khôi phục',
  tx_hash: 'Giao dịch', block: 'Khối',
  had_identity: 'Đã có hồ sơ định danh', files: 'Số file ảnh đã xoá',
  email: 'Email', phone: 'Số điện thoại', confirmed_via: 'Xác nhận qua',
  re_register_allowed: 'Cho phép đăng ký lại', emailed: 'Đã gửi email', did: 'DID', did_revoked: 'Thu hồi DID', account: 'Tài khoản',
};

function Details({ details }: { details: Record<string, unknown> | null }) {
  if (!details) return <span className="text-gray-400">—</span>;
  const entries = Object.entries(details).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length));
  if (!entries.length) return <span className="text-gray-400">—</span>;
  return (
    <dl className="space-y-0.5">
      {entries.map(([k, v]) => (
        <div key={k} className="text-xs">
          <dt className="inline text-gray-500">{DETAIL_LABEL[k] ?? k}: </dt>
          <dd className="inline text-gray-800">
            {k === 'chain' && typeof v === 'object' ? CHAIN_LABEL[String((v as { status?: string }).status)] ?? String((v as { status?: string }).status)
              : k === 'kind' ? ({ warning: 'cảnh báo lỗi', info: 'thông tin' } as Record<string, string>)[String(v)] ?? String(v)
              : k === 'chain' || k === 'status_after' ? INTEGRITY_LABEL[String(v)]?.label ?? ({ match: 'khớp', mismatch: 'không khớp' } as Record<string, string>)[String(v)] ?? String(v)
              : v && typeof v === 'object' && 'to' in (v as object) ? `${(v as { from?: string | null }).from || '(chưa có)'} → ${(v as { to?: string | null }).to || '(gỡ bỏ)'}`
              : typeof v === 'boolean' ? (v ? 'có' : 'không')
              : Array.isArray(v) ? v.map(x => REVIEW_REASON_LABEL[String(x)] ?? String(x)).join(', ') : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function AdminAuditPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = useMemo(() => ({
    page: Number(params.get('page')) || 1,
    search: params.get('search') ?? '',
    action: params.get('action') ?? '',
    actorId: params.get('actorId') ?? '',
    targetId: params.get('targetId') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
  }), [params]);
  const [data, setData] = useState<Paginated<AuditRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const update = useCallback((patch: Partial<typeof q>) => {
    const next = { ...q, ...patch, page: 'page' in patch ? patch.page! : 1 };
    const sp = new URLSearchParams();
    Object.entries(next).forEach(([k, v]) => { if (v && !(k === 'page' && v === 1)) sp.set(k, String(v)); });
    router.replace(`${pathname}${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  }, [q, router, pathname]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    adminApi.audit({
      page: q.page, limit: 50, search: q.search, action: q.action, actorId: q.actorId, targetId: q.targetId,
      from: q.from ? new Date(`${q.from}T00:00:00`).toISOString() : undefined,
      to: q.to ? new Date(`${q.to}T23:59:59`).toISOString() : undefined,
    })
      .then(r => { if (!cancelled) { setData(r.data); setError(''); } })
      .catch(err => { if (!cancelled) setError(apiError(err, 'Không tải được nhật ký')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [q]);

  const onSearch = useCallback((v: string) => update({ search: v }), [update]);
  const scoped = q.actorId || q.targetId;

  return (
    <AdminLayout adminOnly>
      <div className="space-y-5">
        <PageHeader title="Nhật ký hoạt động"
          subtitle={<>Ai đã làm gì trên trang quản trị. Nhật ký được khoá bằng chuỗi mã băm và neo lên Blockchain — kiểm chứng tại <Link href="/admin/integrity" className="font-medium text-blue-600 hover:text-blue-800">Toàn vẹn dữ liệu</Link>.</>} />

        <div className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
          <div className="flex flex-wrap gap-3">
            <SearchInput value={q.search} onChange={onSearch} placeholder="Tìm theo tên đăng nhập người thực hiện hoặc email người dùng" />
            <select value={q.action} onChange={e => update({ action: e.target.value })} aria-label="Loại thao tác"
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
              <option value="">Mọi thao tác</option>
              {Object.entries(AUDIT_ACTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <label className="flex items-center gap-2 text-sm text-gray-600">Từ
              <input type="date" value={q.from} onChange={e => update({ from: e.target.value })} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-600">đến
              <input type="date" value={q.to} onChange={e => update({ to: e.target.value })} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
            </label>
          </div>
          {scoped && (
            <div className="flex items-center gap-2 text-sm">
              <span className="rounded-lg bg-blue-50 px-3 py-1.5 text-blue-800">
                {q.actorId ? 'Chỉ thao tác của một tài khoản quản lý' : 'Chỉ thao tác trên một tài khoản'}
              </span>
              <button onClick={() => update({ actorId: '', targetId: '' })} className="inline-flex items-center gap-1 text-gray-600 hover:text-gray-900"><X className="h-4 w-4" />Bỏ lọc</button>
            </div>
          )}
        </div>
        {error && <ErrorBox>{error}</ErrorBox>}

        <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
          {loading && !data ? <TableSkeleton /> : data && data.items.length === 0 ? <EmptyState>Không có hoạt động phù hợp.</EmptyState> : data && (
            <>
              <div className={`overflow-x-auto ${loading ? 'opacity-50' : ''}`}>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-gray-600">
                    <tr><th className="px-4 py-3 font-medium">Thời gian</th><th className="px-4 py-3 font-medium">Người thực hiện</th><th className="px-4 py-3 font-medium">Thao tác</th><th className="px-4 py-3 font-medium">Đối tượng</th><th className="px-4 py-3 font-medium">Chi tiết</th><th className="px-4 py-3 font-medium">IP</th></tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 align-top">
                    {data.items.map(a => (
                      <tr key={a.id} className="hover:bg-gray-50">
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">{formatDateTime(a.createdAt)}</td>
                        <td className="px-4 py-3">
                          {a.actorId ? (
                            <button onClick={() => update({ actorId: a.actorId!, targetId: '' })} className="text-left font-medium text-gray-900 hover:text-blue-700">@{a.actorUsername}</button>
                          ) : <span className="font-medium text-gray-900">{a.actorUsername === 'system' ? 'Hệ thống' : `@${a.actorUsername}`}</span>}
                          <div className="text-xs text-gray-500">{a.actorRole === 'system' ? 'Tự động' : ROLE_LABEL[a.actorRole] ?? 'Không xác định'}</div>
                        </td>
                        <td className="px-4 py-3"><Badge tone={ACTION_TONE[a.action] ?? 'gray'}>{AUDIT_ACTION_LABEL[a.action] ?? a.action}</Badge></td>
                        <td className="px-4 py-3">
                          {a.targetType === 'user' && a.targetId ? (
                            <Link href={`/admin/users/${a.targetId}`} className="text-blue-600 hover:text-blue-800">{a.targetLabel}</Link>
                          ) : a.targetLabel ? <span className="text-gray-800">@{a.targetLabel}</span> : <span className="text-gray-400">—</span>}
                        </td>
                        <td className="max-w-xs px-4 py-3"><Details details={a.details} /></td>
                        <td className="px-4 py-3 font-mono text-xs text-gray-500">{a.ip?.replace(/^::ffff:/, '') ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={data.page} pages={data.pages} total={data.total} limit={data.limit} onPage={p => update({ page: p })} />
            </>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
