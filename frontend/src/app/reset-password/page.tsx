"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, ShieldCheck, XCircle } from "lucide-react";
import AuthCard, { primaryButtonClass } from "@/components/auth/AuthCard";
import PasswordInput, { PasswordRules } from "@/components/shared/PasswordInput";
import { authApi } from "@/services/api";
import { getErrorMessage } from "@/utils/error";
import { isStrongPassword } from "@/utils/password";

export default function ResetPasswordPage() {
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") ?? "");
  }, []);

  const validToken = !!token && /^[a-f0-9]{64}$/.test(token);
  const rulesOk = isStrongPassword(password);
  const matches = password.length > 0 && password === confirm;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rulesOk || !matches || !token) return;
    setLoading(true);
    setError(null);
    try {
      await authApi.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(getErrorMessage(err, "Không đặt lại được mật khẩu. Vui lòng thử lại."));
    } finally {
      setLoading(false);
    }
  };

  if (token === null) return null;

  if (!validToken) {
    return (
      <AuthCard title="Liên kết không hợp lệ" subtitle="Liên kết đặt lại mật khẩu bị thiếu hoặc sai. Hãy mở đúng liên kết trong email, hoặc yêu cầu liên kết mới.">
        <a href="/forgot-password" className={primaryButtonClass}>Yêu cầu liên kết mới</a>
      </AuthCard>
    );
  }

  if (done) {
    return (
      <AuthCard title="Đã đổi mật khẩu" subtitle="Mật khẩu mới đã có hiệu lực. Liên kết trong email không dùng lại được nữa.">
        <div className="flex gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-5">
          <ShieldCheck size={20} className="shrink-0 text-emerald-400" />
          <p className="text-sm text-white/70">Nếu tài khoản đang bị khoá do nhập sai mật khẩu nhiều lần, khoá cũng đã được gỡ.</p>
        </div>
        <a href="/" className={primaryButtonClass}>Đăng nhập</a>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Đặt mật khẩu mới" subtitle="Chọn mật khẩu mới cho tài khoản VNChain của bạn.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="password" className="text-sm font-medium text-white">Mật khẩu mới</label>
          <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="new-password" />
          <PasswordRules password={password} />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="confirm" className="text-sm font-medium text-white">Nhập lại mật khẩu mới</label>
          <PasswordInput id="confirm" value={confirm} onChange={setConfirm} autoComplete="new-password"
            invalid={confirm.length > 0 && !matches} />
          {confirm.length > 0 && !matches && (
            <p className="flex items-center gap-1.5 text-xs text-red-400"><XCircle size={12} /> Mật khẩu nhập lại không khớp</p>
          )}
        </div>

        {error && (
          <div className="space-y-2 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3">
            <p className="text-sm text-red-400">{error}</p>
            <a href="/forgot-password" className="text-xs text-white/60 underline">Yêu cầu liên kết mới</a>
          </div>
        )}

        <button type="submit" disabled={loading || !rulesOk || !matches} className={primaryButtonClass}>
          {loading ? <><Loader2 size={16} className="animate-spin" /> Đang lưu...</> : "Đặt mật khẩu mới"}
        </button>
      </form>

      <a href="/" className="flex items-center gap-2 text-sm text-white/40 hover:text-white/70">
        <ArrowLeft size={14} /> Quay lại đăng nhập
      </a>
    </AuthCard>
  );
}
