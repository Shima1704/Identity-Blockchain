'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LogIn, ShieldCheck, Users } from 'lucide-react';
import VNChainIcon from '@/components/shared/VNChainIcon';
import PasswordInput from '@/components/shared/PasswordInput';
import { adminApi, apiError, saveStaffSession } from '@/services/adminApi';

/** One sign-in form for both back-office roles: the server decides who is admin and who is manager. */
export default function AdminLoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('expired')) {
      setNotice('Phiên làm việc đã kết thúc. Vui lòng đăng nhập lại.');
    }
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return setError('Vui lòng nhập tên đăng nhập và mật khẩu.');
    setLoading(true);
    setError('');
    try {
      const { data } = await adminApi.login(username.trim(), password);
      saveStaffSession(data.access_token, data.staff);
      router.push(data.staff.mustChangePassword ? '/admin/account' : '/admin');
    } catch (err) {
      setError(apiError(err, 'Không kết nối được máy chủ. Vui lòng thử lại.'));
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-gray-900 via-blue-900 to-blue-700 p-4">
      <div className="w-full max-w-md">
        <div className="rounded-2xl bg-white p-8 shadow-2xl">
          <div className="mb-8 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-black">
              <VNChainIcon size={36} />
            </div>
            <h1 className="text-2xl font-bold text-gray-900">VNChain</h1>
            <p className="mt-1 text-sm text-gray-600">Đăng nhập trang quản trị</p>
            <div className="mt-4 flex justify-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-purple-50 px-2.5 py-1 font-medium text-purple-700"><ShieldCheck className="h-3.5 w-3.5" />Quản trị viên</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 font-medium text-blue-700"><Users className="h-3.5 w-3.5" />Quản lý</span>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-5" noValidate>
            <div>
              <label htmlFor="username" className="mb-1.5 block text-sm font-medium text-gray-700">Tên đăng nhập</label>
              <input id="username" type="text" autoComplete="username" autoFocus value={username}
                onChange={e => setUsername(e.target.value)} placeholder="Nhập tên đăng nhập"
                className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-600" />
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-gray-700">Mật khẩu</label>
              <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" placeholder="Nhập mật khẩu" variant="light" />
            </div>

            {notice && !error && <p className="rounded-lg bg-blue-50 px-4 py-3 text-sm text-blue-800">{notice}</p>}
            {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

            <button type="submit" disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 py-2.5 font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
              {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-gray-500">
            Tài khoản quản lý do quản trị viên cấp. Mọi thao tác trên trang quản trị đều được ghi lại.
          </p>
        </div>
      </div>
    </div>
  );
}
