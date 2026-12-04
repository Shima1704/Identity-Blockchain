'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, MapPin, Plus, UsersRound, Wand2 } from 'lucide-react';
import AdminLayout, { useStaff } from './AdminLayout';
import { BulkCreated, adminApi, apiError, clearProvinceCache } from '@/services/adminApi';
import { ActionDialog, Badge, EmptyState, ErrorBox, FilterChips, PageHeader, SearchInput, TableSkeleton, useToast } from './ui';
import { fold, useProvinces } from './provinces';

function downloadCsv(rows: BulkCreated[]) {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = [['Mã tỉnh', 'Tỉnh/thành', 'Họ tên', 'Tên đăng nhập', 'Mật khẩu tạm'], ...rows.map(r => [r.provinceCode, r.province, r.fullName, r.username, r.password])];
  // Thêm BOM để Excel mở chữ tiếng Việt đúng dạng UTF-8.
  const blob = new Blob(['﻿' + lines.map(l => l.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `vnchain-quan-ly-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function AdminProvincesPage() {
  const me = useStaff();
  const toast = useToast();
  const [refresh, setRefresh] = useState(0);
  const { items, unknown, error } = useProvinces(refresh);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'uncovered' | 'review'>('all');
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [created, setCreated] = useState<BulkCreated[] | null>(null);
  const isAdmin = me?.role === 'admin';

  const list = useMemo(() => (items ?? []).filter(p => {
    if (query && !fold(p.name).includes(fold(query))) return false;
    if (filter === 'uncovered') return !(p.managers ?? []).some(m => m.isActive);
    if (filter === 'review') return p.reviewPending > 0;
    return true;
  }), [items, query, filter]);

  const covered = (items ?? []).filter(p => (p.managers ?? []).some(m => m.isActive)).length;
  const uncovered = (items?.length ?? 0) - covered;
  const totals = (items ?? []).reduce((a, p) => ({ users: a.users + p.users, review: a.review + p.reviewPending }), { users: 0, review: 0 });

  return (
    <AdminLayout>
      <div className="space-y-5">
        <PageHeader title={isAdmin ? 'Tỉnh/thành & quản lý' : 'Tỉnh/thành phụ trách'}
          subtitle={isAdmin
            ? 'Mỗi người dùng thuộc một tỉnh/thành theo nơi thường trú trên CCCD (hoặc mã tỉnh trong số CCCD). Quản lý chỉ thấy và xử lý người dùng thuộc tỉnh được phân công.'
            : 'Bạn chỉ thấy và xử lý người dùng thuộc các tỉnh/thành dưới đây.'}
          action={isAdmin && uncovered > 0 ? (
            <button onClick={() => setConfirmBulk(true)} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
              <Wand2 className="h-4 w-4" />Tạo quản lý cho {uncovered} tỉnh chưa có
            </button>
          ) : undefined} />

        {error && <ErrorBox>Không tải được danh sách tỉnh/thành</ErrorBox>}

        {items && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {isAdmin && (
              <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
                <p className="text-sm text-gray-600">Tỉnh có quản lý</p>
                <p className="mt-1 text-2xl font-bold text-gray-900">{covered}<span className="text-base font-medium text-gray-400"> / {items.length}</span></p>
              </div>
            )}
            <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
              <p className="text-sm text-gray-600">Người dùng {isAdmin ? 'đã xác định tỉnh' : 'thuộc phạm vi'}</p>
              <p className="mt-1 text-2xl font-bold text-gray-900">{totals.users.toLocaleString('vi-VN')}</p>
            </div>
            <Link href="/admin/reviews" className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100 hover:shadow-md">
              <p className="text-sm text-gray-600">Hồ sơ chờ duyệt</p>
              <p className="mt-1 text-2xl font-bold text-orange-600">{totals.review.toLocaleString('vi-VN')}</p>
            </Link>
            {isAdmin && unknown !== null && (
              <Link href="/admin/users?province=none" className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100 hover:shadow-md">
                <p className="text-sm text-gray-600">Chưa xác định tỉnh</p>
                <p className="mt-1 text-2xl font-bold text-gray-900">{unknown.toLocaleString('vi-VN')}</p>
                <p className="text-xs text-gray-500">Chưa quét CCCD hoặc không đọc được địa chỉ; chỉ quản trị viên xử lý</p>
              </Link>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
          <SearchInput value={query} onChange={setQuery} placeholder="Tìm tỉnh/thành (gõ không dấu được)" />
          <FilterChips value={filter} onChange={setFilter} options={[
            { key: 'all', label: 'Tất cả' },
            ...(isAdmin ? [{ key: 'uncovered' as const, label: 'Chưa có quản lý' }] : []),
            { key: 'review', label: 'Có hồ sơ chờ duyệt' },
          ]} />
        </div>

        <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
          {!items ? <TableSkeleton /> : list.length === 0 ? (
            <EmptyState>{items.length === 0 ? 'Bạn chưa được phân công tỉnh/thành nào. Liên hệ quản trị viên.' : 'Không có tỉnh/thành phù hợp.'}</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-left text-gray-600">
                  <tr>
                    <th className="px-4 py-3 font-medium">Tỉnh/thành</th>
                    <th className="px-4 py-3 text-right font-medium">Người dùng</th>
                    <th className="px-4 py-3 text-right font-medium">Đã xác thực</th>
                    <th className="px-4 py-3 text-right font-medium">Chờ duyệt</th>
                    {isAdmin && <th className="px-4 py-3 font-medium">Quản lý phụ trách</th>}
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {list.map(p => (
                    <tr key={p.code} className="hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 font-medium text-gray-900"><MapPin className="h-4 w-4 text-gray-400" />{p.name}</div>
                        <div className="pl-6 text-xs text-gray-500">{p.kind} · mã {p.code}</div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{p.users.toLocaleString('vi-VN')}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{p.verified.toLocaleString('vi-VN')}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {p.reviewPending > 0 ? <Link href={`/admin/reviews?province=${p.code}`} className="font-semibold text-orange-600 hover:underline">{p.reviewPending}</Link> : <span className="text-gray-400">0</span>}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {(p.managers ?? []).length === 0 && <Badge tone="orange">Chưa có</Badge>}
                            {(p.managers ?? []).map(m => (
                              <Link key={m.id} href={`/admin/staff?search=${m.username}`} title={m.fullName}
                                className={`rounded-md px-2 py-0.5 text-xs font-medium ${m.isActive ? 'bg-blue-50 text-blue-800 hover:bg-blue-100' : 'bg-gray-100 text-gray-500 line-through'}`}>@{m.username}</Link>
                            ))}
                          </div>
                        </td>
                      )}
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <Link href={`/admin/users?province=${p.code}`} className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-800"><UsersRound className="h-4 w-4" />Người dùng</Link>
                        {isAdmin && (
                          <Link href={`/admin/staff?create=${p.code}`} className="ml-3 inline-flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-900"><Plus className="h-4 w-4" />Quản lý</Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {confirmBulk && (
        <ActionDialog title={`Tạo quản lý cho ${uncovered} tỉnh/thành`} confirmLabel="Tạo tài khoản" onClose={() => setConfirmBulk(false)}
          description={<>Mỗi tỉnh/thành chưa có quản lý đang hoạt động được tạo một tài khoản dạng <code className="rounded bg-gray-100 px-1">ql.danang</code> với mật khẩu tạm ngẫu nhiên. <b>Mật khẩu chỉ hiển thị một lần</b>, hãy tải file và gửi riêng cho từng người.</>}
          onConfirm={async () => {
            const { data } = await adminApi.bulkCreateStaff();
            setConfirmBulk(false);
            setCreated(data.created);
            clearProvinceCache();
            setRefresh(r => r + 1);
            toast.show(data.message);
          }} />
      )}

      {created && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div role="dialog" aria-label="Tài khoản vừa tạo" className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-xl">
            <div className="border-b border-gray-100 px-5 py-4">
              <h2 className="text-lg font-semibold text-gray-900">Đã tạo {created.length} tài khoản quản lý</h2>
              <p className="mt-1 text-sm text-orange-700">Mật khẩu tạm chỉ hiển thị lần này. Tải file trước khi đóng; mỗi người phải đổi mật khẩu ở lần đăng nhập đầu.</p>
            </div>
            <div className="flex-1 overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50 text-left text-gray-600"><tr><th className="px-4 py-2 font-medium">Tỉnh/thành</th><th className="px-4 py-2 font-medium">Tên đăng nhập</th><th className="px-4 py-2 font-medium">Mật khẩu tạm</th></tr></thead>
                <tbody className="divide-y divide-gray-100">
                  {created.map(c => (
                    <tr key={c.username}><td className="px-4 py-2">{c.province}</td><td className="px-4 py-2 font-mono">{c.username}</td><td className="px-4 py-2 font-mono">{c.password}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-3">
              <button onClick={() => downloadCsv(created)} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"><Download className="h-4 w-4" />Tải danh sách (CSV)</button>
              <button onClick={() => setCreated(null)} className="rounded-lg px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100">Đóng</button>
            </div>
          </div>
        </div>
      )}
      {toast.node}
    </AdminLayout>
  );
}

