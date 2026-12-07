"use client";

import { useEffect, useState } from "react";
import { TestDeployBanner } from "@/components/shared/TestDeployBanner";
import { motion } from "motion/react";
import { AlertCircle, Loader2 } from "lucide-react";
import VNChainIcon from "@/components/shared/VNChainIcon";
import PasswordInput, { PasswordRules } from "@/components/shared/PasswordInput";
import AuthShowcase from "@/components/auth/AuthShowcase";
import { authApi, type AuthUser } from "@/services/api";
import { useAuthStore } from "@/store/auth.store";
import { getErrorMessage } from "@/utils/error";
import { isStrongPassword } from "@/utils/password";

type Field = "lastName" | "firstName" | "email" | "phone" | "password" | "confirm" | "consent";
type Form = Record<Exclude<Field, "consent">, string> & { consent: boolean };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizePhone(v: string): string {
  let p = v.replace(/[\s.\-()]/g, "");
  if (p.startsWith("+84")) p = `0${p.slice(3)}`;
  return p;
}

function validate(f: Form): Partial<Record<Field, string>> {
  const e: Partial<Record<Field, string>> = {};
  if (!f.lastName.trim()) e.lastName = "Vui lòng nhập họ";
  if (!f.firstName.trim()) e.firstName = "Vui lòng nhập tên";
  if (!EMAIL_RE.test(f.email.trim())) e.email = "Email không hợp lệ";
  if (f.phone.trim() && !/^0[35789]\d{8}$/.test(normalizePhone(f.phone))) e.phone = "Số điện thoại di động không hợp lệ (10 số)";
  if (!isStrongPassword(f.password)) e.password = "Mật khẩu chưa đủ mạnh";
  if (f.confirm !== f.password) e.confirm = "Mật khẩu nhập lại không khớp";
  if (!f.consent) e.consent = "Bạn cần đồng ý để tiếp tục";
  return e;
}

function StepItem({ number, text, active = false }: { number: number; text: string; active?: boolean }) {
  return (
    <div className={`flex items-center gap-3 rounded-2xl px-4 py-3 ${active ? "border border-white bg-white text-black" : "bg-panel-3 text-white"}`}>
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${active ? "bg-black text-white" : "bg-white/10 text-white/40"}`}>{number}</span>
      <span className={`text-sm font-medium ${active ? "text-black" : "text-white/70"}`}>{text}</span>
    </div>
  );
}

const inputClass = (bad?: string) =>
  `h-11 w-full rounded-xl bg-panel-3 px-4 text-white placeholder:text-white/20 outline-none transition-all focus:ring-2 ${bad ? "ring-1 ring-red-500/60 focus:ring-red-500/60" : "focus:ring-white/20"}`;

export default function RegisterView() {
  const [form, setForm] = useState<Form>({ lastName: "", firstName: "", email: "", phone: "", password: "", confirm: "", consent: false });
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const setAuth = useAuthStore(s => s.setAuth);

  useEffect(() => {
    try {
      if (localStorage.getItem("access_token")) window.location.replace("/dashboard");
    } catch {}
  }, []);

  const errors = validate(form);
  const show = (f: Field) => (touched[f] ? errors[f] : undefined);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setError(""); setForm(p => ({ ...p, [k]: v })); };
  const touch = (f: Field) => () => setTouched(t => ({ ...t, [f]: true }));
  const alreadyRegistered = /đã được đăng ký/i.test(error);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ lastName: true, firstName: true, email: true, phone: true, password: true, confirm: true, consent: true });
    if (Object.keys(errors).length) return;

    setLoading(true);
    setError("");
    try {
      const { data } = await authApi.register({
        lastName: form.lastName.trim(),
        firstName: form.firstName.trim(),
        email: form.email.trim().toLowerCase(),
        phone: form.phone.trim() ? normalizePhone(form.phone) : undefined,
        password: form.password,
        acceptPolicy: form.consent,
      });
      if (data.access_token) setAuth(data.access_token, data.user as AuthUser);
      window.location.href = "/kyc/cccd";
    } catch (err) {
      setError(getErrorMessage(err, "Đăng ký thất bại. Vui lòng thử lại."));
      setLoading(false);
    }
  };

  const fieldError = (f: Field) => show(f) && <p className="text-xs text-red-400">{show(f)}</p>;

  return (
    <main className="flex min-h-screen w-full bg-black p-2 selection:bg-white/30 lg:h-screen lg:overflow-hidden lg:p-4">
      <AuthShowcase title="Tham gia VNChain" subtitle="Hoàn thành 3 bước nhanh để kích hoạt danh tính số.">
        <StepItem number={1} text="Đăng ký thông tin cơ bản" active />
        <StepItem number={2} text="Xác thực CCCD & khuôn mặt" />
        <StepItem number={3} text="Hoàn tất định danh số" />
      </AuthShowcase>

      <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-12 sm:px-12 lg:px-16 lg:py-6 xl:px-24">
        <motion.div className="w-full max-w-xl space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6 }}>
          <div className="flex items-center gap-2 lg:hidden">
            <VNChainIcon size={20} />
            <span className="text-lg font-semibold tracking-tight text-white">VNChain</span>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-3xl font-medium tracking-tight text-white">Tạo tài khoản mới</h2>
            <p className="text-sm text-white/40">Nhập thông tin cơ bản để bắt đầu hành trình định danh số.</p>
            <p className="text-xs text-amber-300/80">
              Hãy chuẩn bị sẵn CCCD: bạn cần hoàn tất định danh trong vòng 2 giờ kể từ lần hoạt động cuối (tạo tài khoản, đăng nhập hoặc làm tiếp một bước), nếu không tài khoản sẽ tự động bị xoá.
            </p>
          </div>

          <TestDeployBanner />

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="lastName" className="text-sm font-medium text-white">Họ</label>
                <input id="lastName" autoComplete="family-name" placeholder="Nguyễn" value={form.lastName}
                  onChange={e => set("lastName", e.target.value)} onBlur={touch("lastName")} className={inputClass(show("lastName"))} />
                {fieldError("lastName")}
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="firstName" className="text-sm font-medium text-white">Tên</label>
                <input id="firstName" autoComplete="given-name" placeholder="Văn An" value={form.firstName}
                  onChange={e => set("firstName", e.target.value)} onBlur={touch("firstName")} className={inputClass(show("firstName"))} />
                {fieldError("firstName")}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-sm font-medium text-white">Email</label>
              <input id="email" type="email" autoComplete="email" placeholder="ban@gmail.com" value={form.email}
                onChange={e => set("email", e.target.value)} onBlur={touch("email")} className={inputClass(show("email"))} />
              {fieldError("email") || <p className="text-xs text-white/30">Dùng để đăng nhập và lấy lại mật khẩu.</p>}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="phone" className="text-sm font-medium text-white">
                Số điện thoại <span className="font-normal text-white/30">(không bắt buộc)</span>
              </label>
              <input id="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0912 345 678" value={form.phone}
                onChange={e => set("phone", e.target.value)} onBlur={touch("phone")} className={inputClass(show("phone"))} />
              {fieldError("phone")}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="password" className="text-sm font-medium text-white">Mật khẩu</label>
              <PasswordInput id="password" value={form.password} onChange={v => set("password", v)} autoComplete="new-password"
                invalid={!!show("password")} onBlur={touch("password")} />
              <PasswordRules password={form.password} />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="confirm" className="text-sm font-medium text-white">Nhập lại mật khẩu</label>
              <PasswordInput id="confirm" value={form.confirm} onChange={v => set("confirm", v)} autoComplete="new-password"
                invalid={!!show("confirm")} onBlur={touch("confirm")} />
              {fieldError("confirm")}
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-white/[0.03] p-3">
              <input type="checkbox" checked={form.consent} onChange={e => { set("consent", e.target.checked); touch("consent")(); }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-white" />
              <span className="text-xs leading-relaxed text-white/60">
                Tôi đã đọc và đồng ý với{" "}
                <a href="/privacy" target="_blank" className="text-white underline">Chính sách quyền riêng tư</a>.
                Việc xử lý ảnh CCCD và dữ liệu khuôn mặt sẽ được hỏi đồng ý riêng ngay trước bước tương ứng.
              </span>
            </label>
            {fieldError("consent")}

            {error && (
              <div role="alert" className="flex gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <div className="space-y-1">
                  <p>{error}</p>
                  {alreadyRegistered && (
                    <p className="text-xs text-white/70">
                      <a href="/" className="underline">Đăng nhập</a> · <a href="/forgot-password" className="underline">Quên mật khẩu</a>
                    </p>
                  )}
                </div>
              </div>
            )}

            <button type="submit" disabled={loading}
              className="mt-2 flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98] disabled:opacity-60">
              {loading ? <><Loader2 size={16} className="animate-spin" /> Đang tạo tài khoản...</> : "Tạo tài khoản"}
            </button>
          </form>

          <p className="text-center text-sm text-white/40">
            Đã có tài khoản? <a href="/" className="font-medium text-white hover:underline">Đăng nhập</a>
          </p>
        </motion.div>
      </div>
    </main>
  );
}
