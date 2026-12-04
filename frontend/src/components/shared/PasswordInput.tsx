"use client";

import { useState } from "react";
import { CheckCircle2, Circle, Eye, EyeOff } from "lucide-react";
import { USER_PASSWORD_MIN, passwordRules } from "@/utils/password";

interface PasswordInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  placeholder?: string;
  invalid?: boolean;
  onBlur?: () => void;
  /** "light" cho các trang quản trị nền trắng. */
  variant?: "dark" | "light";
}

/** Ô mật khẩu có nút hiện/ẩn và cảnh báo Caps Lock. */
export default function PasswordInput({ id, value, onChange, autoComplete, placeholder = "••••••••", invalid, onBlur, variant = "dark" }: PasswordInputProps) {
  const light = variant === "light";
  const [show, setShow] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const checkCaps = (e: React.KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState?.("CapsLock") ?? false);

  return (
    <div className="space-y-1">
      <div className="relative">
        <input id={id} type={show ? "text" : "password"} value={value} placeholder={placeholder}
          autoComplete={autoComplete} maxLength={72} aria-invalid={invalid || undefined}
          onChange={e => onChange(e.target.value)} onKeyDown={checkCaps} onKeyUp={checkCaps} onBlur={() => { setCapsLock(false); onBlur?.(); }}
          className={light
            ? `h-11 w-full rounded-lg border bg-white px-4 pr-11 text-gray-900 placeholder:text-gray-400 outline-none focus:ring-2 focus:ring-blue-600 ${invalid ? "border-red-400" : "border-gray-300"}`
            : `h-11 w-full rounded-xl bg-[#1A1A1A] px-4 pr-11 text-white placeholder:text-white/20 outline-none transition-all focus:ring-2 ${invalid ? "ring-1 ring-red-500/60 focus:ring-red-500/60" : "focus:ring-white/20"}`} />
        <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
          className={`absolute right-3 top-1/2 -translate-y-1/2 ${light ? "text-gray-400 hover:text-gray-700" : "text-white/30 hover:text-white/60"}`}>
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      {capsLock && <p className={`text-xs ${light ? "text-amber-600" : "text-yellow-400"}`}>Caps Lock đang bật</p>}
    </div>
  );
}

/** Danh sách kiểm tra chính sách mật khẩu; minLength khác nhau với công dân (8) và nhân viên quản trị (10). */
export function PasswordRules({ password, variant = "dark", minLength = USER_PASSWORD_MIN }: {
  password: string; variant?: "dark" | "light"; minLength?: number;
}) {
  return (
    <ul className="space-y-1" aria-label="Yêu cầu mật khẩu">
      {passwordRules(minLength).map(r => {
        const ok = r.test(password);
        return (
          <li key={r.label} className={`flex items-center gap-2 text-xs ${ok ? (variant === "light" ? "text-green-600" : "text-emerald-400") : (variant === "light" ? "text-gray-500" : "text-white/40")}`}>
            {ok ? <CheckCircle2 size={12} /> : <Circle size={12} />} {r.label}
          </li>
        );
      })}
    </ul>
  );
}
