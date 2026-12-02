"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, MailCheck, ShieldCheck } from "lucide-react";
import AuthCard, { primaryButtonClass } from "@/components/auth/AuthCard";
import { authApi } from "@/services/api";
import { getErrorMessage } from "@/utils/error";

/**
 * Opened from the confirmation email. The change is applied only when the button is pressed
 * (not on page load), so mail scanners that open links cannot confirm it by themselves.
 */
export default function ConfirmContactPage() {
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") ?? "");
  }, []);

  const validToken = !!token && /^[a-f0-9]{64}$/.test(token);

  const confirm = async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await authApi.confirmContact(token);
      try {
        // Keep the stored profile in step if this browser is signed in to the same account.
        const raw = localStorage.getItem("user");
        if (raw && JSON.parse(raw)?.id === data.user.id) localStorage.setItem("user", JSON.stringify(data.user));
      } catch {}
      setDone(data.message);
    } catch (err) {
      setError(getErrorMessage(err, "Không xác nhận được thay đổi. Vui lòng thử lại."));
    } finally {
      setLoading(false);
    }
  };

  if (token === null) return null;

  if (!validToken) {
    return (
      <AuthCard title="Liên kết không hợp lệ" subtitle="Liên kết xác nhận bị thiếu hoặc sai. Hãy mở đúng liên kết trong email mới nhất.">
        <a href="/dashboard" className={primaryButtonClass}>Về trang tài khoản</a>
      </AuthCard>
    );
  }

  if (done) {
    return (
      <AuthCard title="Đã xác nhận thay đổi" subtitle={done}>
        <div className="flex gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-5">
          <ShieldCheck size={20} className="shrink-0 text-emerald-400" />
          <p className="text-sm text-white/70">Liên kết đã được dùng và không mở lại được nữa. Quản trị viên đã được thông báo về thay đổi này.</p>
        </div>
        <a href="/dashboard" className={primaryButtonClass}>Về trang tài khoản</a>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Xác nhận thay đổi thông tin" subtitle="Bấm nút dưới đây để áp dụng email / số điện thoại mới cho tài khoản VNChain của bạn.">
      <div className="flex gap-3 rounded-2xl border border-white/10 bg-white/5 p-5">
        <MailCheck size={20} className="shrink-0 text-white/60" />
        <p className="text-sm text-white/60">Nếu bạn không yêu cầu thay đổi này, đừng bấm xác nhận. Hãy đăng nhập và đổi mật khẩu ngay.</p>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</div>
      )}

      <button type="button" onClick={confirm} disabled={loading} className={primaryButtonClass}>
        {loading ? <><Loader2 size={16} className="animate-spin" /> Đang xác nhận...</> : "Xác nhận thay đổi"}
      </button>

      <a href="/dashboard" className="flex items-center gap-2 text-sm text-white/40 hover:text-white/70">
        <ArrowLeft size={14} /> Về trang tài khoản
      </a>
    </AuthCard>
  );
}
