'use client';

import { useCallback, useEffect, useState } from 'react';
import AdminLayout from './AdminLayout';
import { BlockedRow, adminApi, apiError, formatDateTime } from '@/services/adminApi';
import { ActionDialog, Badge, EmptyState, ErrorBox, FilterChips, PageHeader, TableSkeleton, useToast } from './ui';

type Show = 'active' | 'all';

/** Deleted accounts whose email, phone and CCCD may not register again; the administrator can lift a block. */
export default function AdminBlockedPage() {
  const [show, setShow] = useState<Show>('active');
  const [rows, setRows] = useState<BlockedRow[] | null>(null);
  const [error, setError] = useState('');
  const [lifting, setLifting] = useState<BlockedRow | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setError('');
    try {
      setRows((await adminApi.blocked(show === 'all')).data);
    } catch (e) {
      setError(apiError(e, 'Không tải được danh sách'));
    }
  }, [show]);

  useEffect(() => { void load(); }, [load]);

  return (
    <AdminLayout adminOnly>
      <PageHeader
        title="Bị chặn đăng ký lại"
        subtitle="Tài khoản đã xoá với lựa chọn không cho đăng ký lại. Email, số điện thoại và số CCCD của họ bị từ chối khi đăng ký, đổi thông tin liên hệ hoặc xác thực CCCD. Hệ thống chỉ giữ mã băm, nên danh sách hiển thị email/SĐT đã che."
      />

      <div className="mb-4">
        <FilterChips<Show> value={show} onChange={setShow}
          options={[{ key: 'active', label: 'Đang chặn' }, { key: 'all', label: 'Tất cả (gồm đã gỡ)' }]} />
      </div>

      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
        {!rows ? <TableSkeleton rows={4} /> : rows.length === 0 ? (
          <EmptyState>{show === 'active' ? 'Không có tài khoản nào đang bị chặn.' : 'Chưa từng chặn tài khoản nào.'}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-gray-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Tài khoản</th>
                  <th className="px-4 py-3 font-medium">Lý do xoá</th>
                  <th className="px-4 py-3 font-medium">Chặn lúc</th>
                  <th className="px-4 py-3 font-medium">Trạng thái</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 align-top">
                {rows.map(r => (
                  <tr key={r.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium text-gray-900">{r.label}</td>
                    <td className="max-w-sm px-4 py-3 text-gray-700">{r.reason}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-600">
                      {formatDateTime(r.createdAt)}<div className="text-xs text-gray-400">bởi @{r.createdBy}</div>
                    </td>
                    <td className="px-4 py-3">
                      {r.liftedAt
                        ? <><Badge tone="green">Đã gỡ chặn</Badge><div className="mt-1 text-xs text-gray-400">{formatDateTime(r.liftedAt)} · @{r.liftedBy}</div></>
                        : <Badge tone="red">Đang chặn</Badge>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!r.liftedAt && (
                        <button onClick={() => setLifting(r)} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
                          Gỡ chặn
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {lifting && (
        <ActionDialog title="Gỡ chặn đăng ký lại" confirmLabel="Gỡ chặn" tone="green"
          description={<>Cho phép <b>{lifting.label}</b> đăng ký lại bằng email, số điện thoại và số CCCD trước đây.</>}
          onClose={() => setLifting(null)}
          onConfirm={async () => {
            const { data } = await adminApi.liftBlock(lifting.id);
            setLifting(null);
            toast.show(data.message);
            await load();
          }} />
      )}
      {toast.node}
    </AdminLayout>
  );
}
