'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Loader2, ShieldAlert } from 'lucide-react';
import AdminLayout, { useStaff } from './AdminLayout';
import PasswordInput, { PasswordRules } from '@/components/shared/PasswordInput';
import { STAFF_PASSWORD_MIN, isStrongPassword } from '@/utils/password';
import { ROLE_LABEL, adminApi, apiError, saveStaffSession } from '@/services/adminApi';
import { ErrorBox, PageHeader } from './ui';

const strong = (p: string) => isStrongPassword(p, STAFF_PASSWORD_MIN);

export default function AdminAccountPage() {
  const me = useStaff();
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!strong(next)) return setError('Mật khẩu mới chưa đạt yêu cầu');
    if (next !== confirm) return setError('Mật khẩu nhập lại không khớp');
    setBusy(true);
    setError('');
    try {
      const { data } = await adminApi.changePassword(current, next);
      saveStaffSession(data.access_token, data.staff);
      setDone(true);
      setCurrent(''); setNext(''); setConfirm('');
      if (me?.mustChangePassword) router.replace('/admin');
    } catch (err) {
      setError(apiError(err, 'Không đổi được mật khẩu'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminLayout>
      <div className="max-w-xl space-y-5">
        <PageHeader title="Tài khoản của tôi" />
        {me?.mustChangePassword && (
          <div className="flex gap-3 rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
            <p>Bạn đang dùng mật khẩu tạm do quản trị viên cấp. Hãy đặt mật khẩu mới để bắt đầu làm việc.</p>
          </div>
        )}

        {me && (
          <dl className="grid grid-cols-2 gap-4 rounded-xl bg-white p-5 text-sm shadow-sm ring-1 ring-gray-100">
            <div><dt className="text-xs uppercase tracking-wide text-gray-500">Họ tên</dt><dd className="mt-1 font-medium text-gray-900">{me.fullName}</dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-gray-500">Vai trò</dt><dd className="mt-1 font-medium text-gray-900">{ROLE_LABEL[me.role]}</dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-gray-500">Tên đăng nhập</dt><dd className="mt-1 text-gray-900">@{me.username}</dd></div>
          </dl>
        )}

        {me?.role === 'admin' ? (
          <p className="rounded-xl bg-white p-5 text-sm text-gray-700 shadow-sm ring-1 ring-gray-100">
            Mật khẩu của quản trị viên gốc được đặt trong cấu hình máy chủ (biến <code className="rounded bg-gray-100 px-1">ADMIN_PASSWORD_HASH</code>, tạo bằng lệnh <code className="rounded bg-gray-100 px-1">npm run admin:hash</code>), không đổi được trên trang này.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4 rounded-xl bg-white p-5 shadow-sm ring-1 ring-gray-100" noValidate>
            <h2 className="flex items-center gap-2 font-semibold text-gray-900"><KeyRound className="h-4 w-4" />Đổi mật khẩu</h2>
            <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">Mật khẩu hiện tại</span>
              <PasswordInput id="current" value={current} onChange={setCurrent} autoComplete="current-password" variant="light" /></label>
            <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">Mật khẩu mới</span>
              <PasswordInput id="new" value={next} onChange={setNext} autoComplete="new-password" variant="light" /></label>
            <div className="space-y-1">
              <PasswordRules password={next} variant="light" minLength={STAFF_PASSWORD_MIN} />
            </div>
            <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">Nhập lại mật khẩu mới</span>
              <PasswordInput id="confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" variant="light" invalid={!!confirm && confirm !== next} /></label>
            {error && <ErrorBox>{error}</ErrorBox>}
            {done && !error && <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">Đã đổi mật khẩu. Các phiên đăng nhập khác của bạn đã kết thúc.</p>}
            <button type="submit" disabled={busy || !current || !next || !confirm}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}Đổi mật khẩu
            </button>
          </form>
        )}
      </div>
    </AdminLayout>
  );
}
