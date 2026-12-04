"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, MailCheck, RotateCw } from "lucide-react";
import AuthCard, { inputClass, primaryButtonClass } from "@/components/auth/AuthCard";
import { authApi } from "@/services/api";
import { getErrorMessage } from "@/utils/error";

/** Khớp với thời gian chờ của backend: yêu cầu thứ hai trong khoảng này không gửi email. */
const RESEND_SECONDS = 60;

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError("Vui lòng nhập email hợp lệ.");
      return;
    }
    setLoading(true);
    try {
      const { data } = await authApi.forgotPassword(email.trim());
      setSentMessage(data.message);
      setCooldown(RESEND_SECONDS);
    } catch (err) {
      setError(getErrorMessage(err, "Không gửi được yêu cầu. Vui lòng thử lại."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCard title="Quên mật khẩu" subtitle="Nhập email bạn đã dùng khi đăng ký. Chúng tôi sẽ gửi liên kết để đặt mật khẩu mới.">
      {sentMessage ? (
        <div className="space-y-6">
          <div className="flex gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-5">
            <MailCheck size={20} className="mt-0.5 shrink-0 text-emerald-400" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-emerald-300">Đã gửi yêu cầu</p>
              <p className="text-sm leading-relaxed text-white/60">{sentMessage}</p>
              <p className="text-xs text-white/40">
                Gửi tới <span className="text-white/60">{email.trim()}</span>. Liên kết có hiệu lực 30 phút, chỉ dùng được một lần;
                nếu gửi lại, chỉ liên kết mới nhất còn dùng được.
              </p>
            </div>
          </div>
          {error && <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <button type="button" onClick={() => submit()} disabled={cooldown > 0 || loading}
              className="flex items-center gap-1.5 text-white/70 hover:text-white disabled:cursor-not-allowed disabled:text-white/30">
              {loading ? <Loader2 size={14} className="animate-spin" /> : <RotateCw size={14} />}
              {cooldown > 0 ? `Gửi lại sau ${cooldown}s` : "Gửi lại email"}
            </button>
            <button type="button" onClick={() => { setSentMessage(null); setCooldown(0); }} className="text-white/40 hover:text-white/70">
              Dùng email khác
            </button>
          </div>
          <p className="text-xs text-white/30">Không thấy thư? Hãy xem mục Thư rác hoặc tab Quảng cáo trong Gmail.</p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="email" className="text-sm font-medium text-white">Email</label>
            <input id="email" type="email" autoComplete="email" placeholder="ban@gmail.com" value={email}
              onChange={e => setEmail(e.target.value)} className={inputClass} />
          </div>
          {error && <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</p>}
          <button type="submit" disabled={loading} className={primaryButtonClass}>
            {loading ? <><Loader2 size={16} className="animate-spin" /> Đang gửi...</> : "Gửi liên kết đặt lại mật khẩu"}
          </button>
        </form>
      )}

      <a href="/" className="flex items-center gap-2 text-sm text-white/40 hover:text-white/70">
        <ArrowLeft size={14} /> Quay lại đăng nhập
      </a>
    </AuthCard>
  );
}
