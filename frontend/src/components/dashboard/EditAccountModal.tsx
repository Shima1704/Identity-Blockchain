"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { AlertCircle, Home, Loader2, Mail, Phone, X } from "lucide-react";
import PasswordInput from "@/components/shared/PasswordInput";
import { authApi } from "@/services/api";
import { getErrorMessage } from "@/utils/error";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizePhone(v: string): string {
  let p = v.replace(/[\s.\-()]/g, "");
  if (p.startsWith("+84")) p = `0${p.slice(3)}`;
  return p;
}

interface Props {
  email: string;
  phone: string;
  /** Undefined khi người dùng chưa có danh tính đã xác thực: khi đó không sửa được địa chỉ. */
  address?: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export default function EditAccountModal({ email, phone, address, onClose, onSaved }: Props) {
  const [form, setForm] = useState({ email, phone, address: address ?? "", password: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const changes = {
    email: form.email.trim().toLowerCase() !== email.toLowerCase() ? form.email.trim().toLowerCase() : undefined,
    phone: normalizePhone(form.phone) !== normalizePhone(phone) ? normalizePhone(form.phone) : undefined,
    address: address !== undefined && form.address.trim() !== address.trim() ? form.address.trim().replace(/\s+/g, " ") : undefined,
  };
  const changed = Object.values(changes).some(v => v !== undefined);

  const fieldErrors = {
    email: EMAIL_RE.test(form.email.trim()) ? null : "Email không hợp lệ",
    phone: !form.phone.trim() || /^0[35789]\d{8}$/.test(normalizePhone(form.phone)) ? null : "Số điện thoại di động không hợp lệ (10 số)",
    address: address === undefined || form.address.trim().length >= 5 ? null : "Nơi thường trú quá ngắn",
  };
  const valid = !Object.values(fieldErrors).some(Boolean) && form.password.length > 0;

  const set = (k: keyof typeof form) => (v: string) => { setError(null); setForm(f => ({ ...f, [k]: v })); };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!changed || !valid) return;
    setSaving(true);
    setError(null);
    try {
      const { data } = await authApi.updateMe({ currentPassword: form.password, ...changes });
      onSaved(data.message);
    } catch (err) {
      setError(getErrorMessage(err, "Không cập nhật được thông tin. Vui lòng thử lại."));
      setSaving(false);
    }
  };

  const inputClass = (bad: string | null) =>
    `h-11 w-full rounded-xl bg-black px-4 text-sm text-white placeholder:text-white/20 outline-none transition-all focus:ring-2 ${bad ? "ring-1 ring-red-500/60 focus:ring-red-500/60" : "border border-white/10 focus:ring-white/20"}`;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      {/* Không đóng khi bấm ra nền ngoài: bôi đen chữ rồi thả chuột bên ngoài form sẽ làm mất các thay đổi. */}
      <motion.form onSubmit={save} noValidate role="dialog" aria-label="Chỉnh sửa thông tin"
        initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-white/10 bg-[#0f0f0f] sm:rounded-3xl"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-white/5 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">Chỉnh sửa thông tin</h2>
            <p className="text-xs text-white/40">Họ tên, ngày sinh và số CCCD lấy từ căn cước nên không sửa được tại đây.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Đóng"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/5 hover:bg-white/10">
            <X size={16} className="text-white/60" />
          </button>
        </div>

        <div className="space-y-4 p-6">
          <div className="space-y-1.5">
            <label htmlFor="edit-email" className="flex items-center gap-2 text-sm font-medium text-white"><Mail size={14} className="text-white/40" /> Email</label>
            <input id="edit-email" type="email" autoComplete="email" value={form.email} onChange={e => set("email")(e.target.value)} className={inputClass(fieldErrors.email)} />
            {fieldErrors.email
              ? <p className="text-xs text-red-400">{fieldErrors.email}</p>
              : changes.email && <p className="text-xs text-yellow-300/80">Chúng tôi sẽ gửi liên kết xác nhận tới email mới. Email chỉ được đổi sau khi bạn mở liên kết đó.</p>}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="edit-phone" className="flex items-center gap-2 text-sm font-medium text-white">
              <Phone size={14} className="text-white/40" /> Số điện thoại <span className="font-normal text-white/30">(không bắt buộc)</span>
            </label>
            <input id="edit-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0912 345 678" value={form.phone}
              onChange={e => set("phone")(e.target.value)} className={inputClass(fieldErrors.phone)} />
            {fieldErrors.phone
              ? <p className="text-xs text-red-400">{fieldErrors.phone}</p>
              : phone && !form.phone.trim()
                ? <p className="text-xs text-yellow-300/80">Số điện thoại sẽ được gỡ sau khi bạn xác nhận qua email. Sau đó bạn chỉ đăng nhập được bằng email.</p>
                : changes.phone && <p className="text-xs text-yellow-300/80">Số mới chỉ có hiệu lực sau khi bạn mở liên kết xác nhận gửi tới {changes.email ? "email mới" : "email của bạn"}.</p>}
          </div>

          {address !== undefined && (
            <div className="space-y-1.5">
              <label htmlFor="edit-address" className="flex items-center gap-2 text-sm font-medium text-white"><Home size={14} className="text-white/40" /> Nơi thường trú</label>
              <textarea id="edit-address" rows={2} value={form.address} onChange={e => set("address")(e.target.value)} maxLength={300}
                className={`${inputClass(fieldErrors.address)} h-auto resize-none py-2.5`} />
              {fieldErrors.address
                ? <p className="text-xs text-red-400">{fieldErrors.address}</p>
                : changes.address && <p className="text-xs text-yellow-300/80">Nơi thường trú khác với CCCD sẽ được đánh dấu để quản trị viên đối chiếu.</p>}
            </div>
          )}

          <div className="space-y-1.5 border-t border-white/5 pt-4">
            <label htmlFor="edit-password" className="text-sm font-medium text-white">Mật khẩu hiện tại</label>
            <PasswordInput id="edit-password" value={form.password} onChange={set("password")} autoComplete="current-password" />
            <p className="text-xs text-white/40">Cần để xác nhận bạn là chủ tài khoản.</p>
          </div>

          {error && (
            <div role="alert" className="flex gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
              <AlertCircle size={16} className="mt-0.5 shrink-0" /> <p>{error}</p>
            </div>
          )}
        </div>

        <div className="flex gap-3 border-t border-white/5 px-6 py-4">
          <button type="button" onClick={onClose} disabled={saving}
            className="h-11 flex-1 rounded-xl border border-white/10 text-sm font-medium text-white/70 hover:bg-white/5">Huỷ</button>
          <button type="submit" disabled={saving || !changed || !valid}
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-black hover:bg-white/90 disabled:opacity-40">
            {saving ? <><Loader2 size={15} className="animate-spin" /> Đang lưu...</> : "Lưu thay đổi"}
          </button>
        </div>
      </motion.form>
    </motion.div>
  );
}
