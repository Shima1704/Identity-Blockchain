'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Ban, Bell, KeyRound, MapPin, Plus, RotateCcw, ScrollText, Trash2, Wand2 } from 'lucide-react';
import PasswordInput from '@/components/shared/PasswordInput';
import AdminLayout from './AdminLayout';
import { Paginated, StaffRow, adminApi, apiError, clearProvinceCache, formatDateTime } from '@/services/adminApi';
import { ProvinceChips, ProvincePicker, useProvinces } from './provinces';
import { ActionDialog, Badge, EmptyState, ErrorBox, FilterChips, PageHeader, Pagination, SearchInput, TableSkeleton, useToast } from './ui';

/** Random temporary password that satisfies the policy (upper, lower, digit, ≥ 10 chars). */
function tempPassword(): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789'];
  const all = sets.join('');
  const rnd = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  const chars = [...sets.map(s => s[rnd(s.length)]), ...Array.from({ length: 9 }, () => all[rnd(all.length)])];
  for (let i = chars.length - 1; i > 0; i--) { const j = rnd(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-gray-700">Mật khẩu tạm <span className="text-red-600">*</span></span>
      <div className="mt-1 flex gap-2">
        <input value={value} onChange={e => onChange(e.target.value)} maxLength={72} className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-600" />
        <button type="button" onClick={() => onChange(tempPassword())} className="inline-flex items-center gap-1 rounded-lg px-3 text-sm text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50"><Wand2 className="h-4 w-4" />Tạo</button>
      </div>
      <span className="text-xs text-gray-500">Ít nhất 8 ký tự, có chữ hoa, chữ thường, chữ số. Gửi riêng cho người quản lý; họ phải đổi ở lần đăng nhập đầu.</span>
    </label>
  );
}

export default function AdminStaffPage() {
  const toast = useToast();
  const params = useSearchParams();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [status, setStatus] = useState<'all' | 'active' | 'disabled' | 'deleted'>('all');
  const [province, setProvince] = useState('all');
  const [data, setData] = useState<Paginated<StaffRow> | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ username: '', fullName: '', password: '', provinceCodes: [] as string[] });
  const [target, setTarget] = useState<{ staff: StaffRow; action: 'disable' | 'enable' | 'reset' | 'provinces' | 'delete' | 'notify' } | null>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [notifyKind, setNotifyKind] = useState<'warning' | 'info'>('warning');
  const [resetPassword, setResetPassword] = useState('');
  const [editCodes, setEditCodes] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const { items: provinces, names } = useProvinces(refresh);

  const load = useCallback(() => {
    adminApi.staff({ page, limit: 20, search, status, province })
      .then(r => { setData(r.data); setError(''); })
      .catch(err => setError(apiError(err, 'Không tải được danh sách')));
  }, [page, search, status, province]);
  useEffect(load, [load]);
  const reload = () => { load(); clearProvinceCache(); setRefresh(r => r + 1); };

  const onSearch = useCallback((v: string) => { setSearch(v); setPage(1); }, []);
  const openCreate = useCallback((codes: string[] = []) => {
    setForm({ username: '', fullName: '', password: tempPassword(), provinceCodes: codes });
    setCreating(true);
  }, []);
  // Opened from the provinces page with "?create=<code>": the dialog starts with that province.
  useEffect(() => {
    const code = params.get('create');
    if (code) openCreate([code]);
  }, [params, openCreate]);

  return (
    <AdminLayout adminOnly>
      <div className="space-y-5">
        <PageHeader title="Tài khoản quản lý"
          subtitle="Quản lý phụ trách duyệt hồ sơ và quản lý người dùng. Bạn tạo tài khoản, vô hiệu hoá hoặc đặt lại mật khẩu khi cần."
          action={<button onClick={() => openCreate()} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"><Plus className="h-4 w-4" />Thêm quản lý</button>} />

        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
          <SearchInput value={search} onChange={onSearch} placeholder="Tìm theo tên đăng nhập hoặc họ tên" />
          <select value={province} onChange={e => { setProvince(e.target.value); setPage(1); }} aria-label="Lọc theo tỉnh"
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
            <option value="all">Mọi tỉnh/thành</option>
            {(provinces ?? []).map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
          <FilterChips value={status} onChange={v => { setStatus(v); setPage(1); }}
            options={[{ key: 'all', label: 'Tất cả' }, { key: 'active', label: 'Hoạt động' }, { key: 'disabled', label: 'Vô hiệu hoá' }, { key: 'deleted', label: 'Đã xoá' }]} />
        </div>
        {error && <ErrorBox>{error}</ErrorBox>}

        <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
          {!data ? <TableSkeleton rows={4} /> : data.items.length === 0 ? <EmptyState>{status === 'deleted' ? 'Chưa xoá tài khoản quản lý nào.' : 'Chưa có tài khoản quản lý nào. Bấm “Thêm quản lý” để tạo.'}</EmptyState> : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-gray-600">
                    <tr><th className="px-4 py-3 font-medium">Quản lý</th><th className="px-4 py-3 font-medium">Phụ trách</th><th className="px-4 py-3 font-medium">Trạng thái</th><th className="px-4 py-3 font-medium">Đăng nhập cuối</th><th className="px-4 py-3 font-medium">Tạo bởi</th><th className="px-4 py-3 text-right font-medium">Thao tác</th></tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.items.map(s => (
                      <tr key={s.id}>
                        <td className="px-4 py-3"><div className="font-medium text-gray-900">{s.fullName}</div><div className="text-xs text-gray-500">@{s.username}</div></td>
                        <td className="px-4 py-3"><ProvinceChips codes={s.provinceCodes ?? []} names={names} /></td>
                        <td className="px-4 py-3">
                          {s.deletedAt ? (
                            <div className="max-w-xs space-y-1">
                              <Badge tone="gray">Đã xoá</Badge>
                              <p className="text-xs text-gray-600">@{s.deletedBy} · {formatDateTime(s.deletedAt)}</p>
                              <p className="text-xs text-gray-800">Lý do: {s.deletedReason}</p>
                            </div>
                          ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {s.isActive ? <Badge tone="green">Hoạt động</Badge> : <Badge tone="red">Vô hiệu hoá</Badge>}
                            {s.locked && <Badge tone="yellow">Tạm khoá</Badge>}
                            {s.mustChangePassword && <Badge tone="gray">Chưa đổi mật khẩu tạm</Badge>}
                          </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-600">{formatDateTime(s.lastLoginAt)}</td>
                        <td className="px-4 py-3 text-gray-600">@{s.createdBy}<div className="text-xs text-gray-500">{formatDateTime(s.createdAt)}</div></td>
                        <td className="px-4 py-3">
                          {s.deletedAt ? (
                            <div className="flex justify-end">
                              <Link href={`/admin/audit?actorId=${s.id}`} title="Xem hoạt động" className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"><ScrollText className="h-4 w-4" /></Link>
                            </div>
                          ) : (
                          <div className="flex justify-end gap-1">
                            <button onClick={() => { setNotifyKind('warning'); setTarget({ staff: s, action: 'notify' }); }} title="Gửi thông báo / cảnh báo" className="rounded-lg p-2 text-amber-600 hover:bg-amber-50"><Bell className="h-4 w-4" /></button>
                            <button onClick={() => { setEditCodes(s.provinceCodes ?? []); setTarget({ staff: s, action: 'provinces' }); }} title="Đổi tỉnh phụ trách" className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"><MapPin className="h-4 w-4" /></button>
                            <Link href={`/admin/audit?actorId=${s.id}`} title="Xem hoạt động" className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"><ScrollText className="h-4 w-4" /></Link>
                            <button onClick={() => { setResetPassword(tempPassword()); setTarget({ staff: s, action: 'reset' }); }} title="Đặt lại mật khẩu" className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"><KeyRound className="h-4 w-4" /></button>
                            {s.isActive
                              ? <button onClick={() => setTarget({ staff: s, action: 'disable' })} title="Vô hiệu hoá" className="rounded-lg p-2 text-red-600 hover:bg-red-50"><Ban className="h-4 w-4" /></button>
                              : <button onClick={() => setTarget({ staff: s, action: 'enable' })} title="Kích hoạt lại" className="rounded-lg p-2 text-green-600 hover:bg-green-50"><RotateCcw className="h-4 w-4" /></button>}
                            <button onClick={() => { setAdminPassword(''); setTarget({ staff: s, action: 'delete' }); }} title="Xoá tài khoản" className="rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                          </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={data.page} pages={data.pages} total={data.total} limit={data.limit} onPage={setPage} />
            </>
          )}
        </div>
      </div>

      {creating && (
        <ActionDialog title="Thêm tài khoản quản lý" confirmLabel="Tạo tài khoản" onClose={() => setCreating(false)}
          onConfirm={async () => {
            const { data: s } = await adminApi.createStaff(form.username.trim().toLowerCase(), form.fullName.trim(), form.password, form.provinceCodes);
            setCreating(false);
            toast.show(`Đã tạo tài khoản @${s.username}`);
            reload();
          }}>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Họ tên <span className="text-red-600">*</span></span>
            <input value={form.fullName} onChange={e => setForm({ ...form, fullName: e.target.value })} maxLength={100} autoFocus
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600" />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Tên đăng nhập <span className="text-red-600">*</span></span>
            <input value={form.username} onChange={e => setForm({ ...form, username: e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '') })} maxLength={30}
              placeholder="vd: quanly.lan" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600" />
            <span className="text-xs text-gray-500">3–30 ký tự: chữ thường không dấu, số, dấu chấm, gạch dưới.</span>
          </label>
          <PasswordField value={form.password} onChange={password => setForm({ ...form, password })} />
          {provinces && <ProvincePicker provinces={provinces} value={form.provinceCodes} onChange={provinceCodes => setForm({ ...form, provinceCodes })} />}
        </ActionDialog>
      )}

      {target?.action === 'provinces' && provinces && (
        <ActionDialog title={`Tỉnh phụ trách của @${target.staff.username}`} confirmLabel="Lưu" onClose={() => setTarget(null)}
          description="Thay đổi có hiệu lực ngay ở thao tác tiếp theo của người quản lý."
          onConfirm={async () => { await adminApi.setStaffProvinces(target.staff.id, editCodes); setTarget(null); toast.show('Đã cập nhật tỉnh phụ trách'); reload(); }}>
          <ProvincePicker provinces={provinces} value={editCodes} onChange={setEditCodes} />
        </ActionDialog>
      )}

      {target?.action === 'reset' && (
        <ActionDialog title={`Đặt lại mật khẩu @${target.staff.username}`} confirmLabel="Đặt lại" onClose={() => setTarget(null)}
          description="Mọi phiên đăng nhập hiện tại của người này kết thúc ngay. Người này phải đổi mật khẩu tạm ở lần đăng nhập tới."
          onConfirm={async () => { const r = await adminApi.resetStaffPassword(target.staff.id, resetPassword); setTarget(null); toast.show(r.data.message); reload(); }}>
          <PasswordField value={resetPassword} onChange={setResetPassword} />
        </ActionDialog>
      )}
      {target?.action === 'disable' && (
        <ActionDialog title={`Vô hiệu hoá @${target.staff.username}`} confirmLabel="Vô hiệu hoá" tone="red" onClose={() => setTarget(null)}
          description="Người này bị đăng xuất ngay và không đăng nhập được nữa. Nhật ký hoạt động của họ vẫn được giữ."
          reason={{ label: 'Lý do', required: true }}
          onConfirm={async reason => { await adminApi.setStaffActive(target.staff.id, false, reason); setTarget(null); toast.show('Đã vô hiệu hoá'); reload(); }} />
      )}
      {target?.action === 'enable' && (
        <ActionDialog title={`Kích hoạt lại @${target.staff.username}`} confirmLabel="Kích hoạt" tone="green" onClose={() => setTarget(null)}
          onConfirm={async () => { await adminApi.setStaffActive(target.staff.id, true); setTarget(null); toast.show('Đã kích hoạt lại'); reload(); }} />
      )}
      {target?.action === 'delete' && (
        <ActionDialog title={`Xoá tài khoản @${target.staff.username}`} confirmLabel="Xoá tài khoản" tone="red" onClose={() => setTarget(null)}
          description={<>Người này bị đăng xuất ngay và <b>không đăng nhập được nữa</b>. Lý do bạn nhập được gửi tới tài khoản này: họ sẽ thấy khi đăng nhập. Nhật ký hoạt động của họ vẫn được giữ.</>}
          reason={{ label: 'Lý do xoá / lỗi vi phạm (gửi tới quản lý)', required: true, minLength: 10, placeholder: 'Ví dụ: Duyệt nhiều hồ sơ có thông tin sửa tay sai mà không kiểm tra' }}
          confirmDisabled={!adminPassword}
          onConfirm={async reason => {
            const r = await adminApi.deleteStaff(target.staff.id, adminPassword, reason);
            setTarget(null); setAdminPassword(''); toast.show(r.data.message); reload();
          }}>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-700">Mật khẩu quản trị viên <span className="text-red-600">*</span></span>
            <PasswordInput id="admin-password" value={adminPassword} onChange={setAdminPassword} autoComplete="current-password" variant="light" placeholder="Nhập lại mật khẩu của bạn để xác nhận" />
          </label>
        </ActionDialog>
      )}
      {target?.action === 'notify' && (
        <ActionDialog title={`Gửi thông báo cho @${target.staff.username}`} confirmLabel="Gửi" tone={notifyKind === 'warning' ? 'red' : 'blue'} onClose={() => setTarget(null)}
          description="Người quản lý thấy thông báo ở biểu tượng chuông trên trang quản trị."
          reason={{ label: 'Nội dung', required: true, minLength: 5, placeholder: 'Ví dụ: Hồ sơ của Nguyễn Văn A được duyệt dù thông tin chưa khớp, vui lòng kiểm tra lại.' }}
          onConfirm={async message => {
            const r = await adminApi.notifyStaff(target.staff.id, notifyKind, message);
            setTarget(null); toast.show(r.data.message);
          }}>
          <FilterChips value={notifyKind} onChange={setNotifyKind}
            options={[{ key: 'warning', label: 'Cảnh báo lỗi' }, { key: 'info', label: 'Thông tin' }]} />
        </ActionDialog>
      )}
      {toast.node}
    </AdminLayout>
  );
}
