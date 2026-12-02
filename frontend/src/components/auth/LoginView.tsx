"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { ShieldCheck, Link2, Fingerprint, Loader2, AlertCircle } from "lucide-react";
import VNChainIcon from "@/components/shared/VNChainIcon";
import PasswordInput from "@/components/shared/PasswordInput";
import AuthShowcase from "@/components/auth/AuthShowcase";
import { authApi, type AuthUser } from "@/services/api";
import { useAuthStore } from "@/store/auth.store";
import { getErrorMessage } from "@/utils/error";

function FeatureItem({ icon: Icon, text }: { icon: React.ElementType; text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-[#1A1A1A] px-4 py-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10">
        <Icon size={14} className="text-white/70" />
      </span>
      <span className="text-sm text-white/70">{text}</span>
    </div>
  );
}

export default function LoginView() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const setAuth = useAuthStore(s => s.setAuth);

  // Already signed in: skip the form (an expired token is cleared by the API interceptor on 401).
  useEffect(() => {
    try {
      if (localStorage.getItem("access_token")) window.location.replace("/dashboard");
    } catch {}
  }, []);

  const locked = /khoá|khóa/i.test(error);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!identifier.trim()) return setError("Vui lòng nhập email hoặc số điện thoại.");
    if (!password) return setError("Vui lòng nhập mật khẩu.");

    setLoading(true);
    try {
      const { data } = await authApi.login({ phoneOrEmail: identifier.trim(), password });
      setAuth(data.access_token, data.user as AuthUser);
      window.location.href = "/dashboard";
    } catch (err) {
      setError(getErrorMessage(err, "Đăng nhập thất bại. Vui lòng thử lại."));
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen w-full bg-black p-2 selection:bg-white/30 lg:h-screen lg:overflow-hidden lg:p-4">
      <AuthShowcase title="Chào mừng trở lại" subtitle="Đăng nhập để quản lý danh tính số của bạn trên nền tảng Blockchain.">
        <FeatureItem icon={ShieldCheck} text="Dữ liệu cá nhân được mã hoá AES-256" />
        <FeatureItem icon={Fingerprint} text="Xác thực CCCD + nhận diện khuôn mặt" />
        <FeatureItem icon={Link2} text="Mã băm hồ sơ lưu bất biến trên Blockchain" />
      </AuthShowcase>

      <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-12 sm:px-12 lg:px-16 lg:py-6 xl:px-24">
        <motion.div className="w-full max-w-xl space-y-8" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6 }}>
          <div className="flex items-center gap-2 lg:hidden">
            <VNChainIcon size={20} />
            <span className="text-lg font-semibold tracking-tight text-white">VNChain</span>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-3xl font-medium tracking-tight text-white">Đăng nhập</h2>
            <p className="text-sm text-white/40">Nhập thông tin tài khoản để tiếp tục.</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="identifier" className="text-sm font-medium text-white">Email hoặc số điện thoại</label>
              <input id="identifier" type="text" inputMode="email" autoComplete="username" autoFocus
                placeholder="ban@gmail.com hoặc 0912 345 678" value={identifier} onChange={e => setIdentifier(e.target.value)}
                className="h-11 rounded-xl bg-[#1A1A1A] px-4 text-white outline-none transition-all placeholder:text-white/20 focus:ring-2 focus:ring-white/20" />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="password" className="text-sm font-medium text-white">Mật khẩu</label>
                <a href="/forgot-password" className="text-xs text-white/40 hover:text-white/70">Quên mật khẩu?</a>
              </div>
              <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" />
            </div>

            {error && (
              <div role="alert" className="flex gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <div className="space-y-1">
                  <p>{error}</p>
                  {locked && <a href="/forgot-password" className="text-xs text-white/70 underline">Đặt lại mật khẩu để mở khoá ngay</a>}
                </div>
              </div>
            )}

            <button type="submit" disabled={loading}
              className="mt-2 flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98] disabled:opacity-60">
              {loading ? <><Loader2 size={16} className="animate-spin" /> Đang đăng nhập...</> : "Đăng nhập"}
            </button>
          </form>

          <p className="text-center text-sm text-white/40">
            Chưa có tài khoản? <a href="/register" className="font-medium text-white hover:underline">Tạo tài khoản mới</a>
          </p>
        </motion.div>
      </div>
    </main>
  );
}
