"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Loader2, ShieldCheck, Trash2, X } from "lucide-react";
import { kycApi, type ConsentStatus } from "@/services/api";
import { getErrorMessage } from "@/utils/error";

const ROWS = [
  { kind: "terms", label: "Chính sách quyền riêng tư" },
  { kind: "cccd_image", label: "Xử lý ảnh CCCD" },
  { kind: "face", label: "Xử lý dữ liệu khuôn mặt" },
] as const;

/**
 * Cửa sổ "Quyền riêng tư" (mở từ menu tài khoản): các đồng ý người dùng đã cho (kèm thời điểm) và
 * nút rút lại đồng ý xử lý ảnh CCCD / khuôn mặt. Rút lại thì máy chủ xoá mọi ảnh đã lưu; định danh
 * đã hoàn tất vẫn giữ (thẻ hiện chữ cái đầu tên).
 */
export function PrivacyModal({ verified, onClose, onWithdrawn }: {
  verified: boolean; onClose: () => void; onWithdrawn: (message: string) => void;
}) {
  const [status, setStatus] = useState<ConsentStatus | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { kycApi.consents().then(r => setStatus(r.data)).catch(() => undefined); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const withdraw = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await kycApi.withdrawConsent();
      setConfirming(false);
      setStatus(s => s && { ...s, cccd_image: { granted: false, granted_at: null }, face: { granted: false, granted_at: null } });
      onWithdrawn(data.message);
    } catch (err) {
      setError(getErrorMessage(err, "Không rút lại được đồng ý. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  const biometricGranted = !!status && (status.cccd_image.granted || status.face.granted);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      onClick={() => !busy && onClose()}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <motion.section role="dialog" aria-modal="true" aria-label="Quyền riêng tư"
        initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }}
        onClick={e => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-white/10 bg-panel-2 sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-white/5 px-6 py-4">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <ShieldCheck size={16} className="text-white/50" /> Quyền riêng tư
          </h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Đóng"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/5 hover:bg-white/10">
            <X size={16} className="text-white/60" />
          </button>
        </div>
        <dl className="divide-y divide-white/5">
          {ROWS.map(r => {
            const c = status?.[r.kind];
            return (
              <div key={r.kind} className="flex items-center justify-between gap-4 px-6 py-3">
                <dt className="text-xs text-white/40">{r.label}</dt>
                <dd className="text-right text-sm text-white">
                  {!status ? "…" : c?.granted
                    ? `Đã đồng ý${c.granted_at ? ` ${new Date(c.granted_at).toLocaleString("vi-VN")}` : ""}`
                    : <span className="text-white/40">Chưa đồng ý</span>}
                </dd>
              </div>
            );
          })}
        </dl>
        <div className="space-y-3 border-t border-white/5 px-6 py-5">
          <p className="text-xs leading-relaxed text-white/40">
            Rút lại đồng ý thì VNChain xoá ngay ảnh CCCD, ảnh khuôn mặt và ảnh thẻ của bạn.{" "}
            {verified
              ? "Định danh đã hoàn tất vẫn được giữ, thẻ hiện chữ cái đầu tên thay cho ảnh. Muốn xoá cả tài khoản, hãy gửi yêu cầu cho quản trị viên."
              : "Quá trình định danh đang làm dở sẽ bị huỷ; muốn làm lại bạn phải đồng ý lại."}{" "}
            Xem <a href="/privacy" className="text-white underline">Chính sách quyền riêng tư</a>.
          </p>
          {confirming ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-amber-300">Xoá mọi ảnh đã lưu? Không hoàn tác được.</span>
              <button onClick={withdraw} disabled={busy}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-red-500/90 px-3 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-60">
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} Rút lại và xoá ảnh
              </button>
              <button onClick={() => setConfirming(false)} disabled={busy} className="h-9 rounded-xl px-3 text-xs text-white/60 hover:bg-white/5">Huỷ</button>
            </div>
          ) : (
            <button onClick={() => setConfirming(true)} disabled={!biometricGranted}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-red-500/30 px-3 text-xs text-red-300 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40">
              <Trash2 size={13} /> Rút lại đồng ý xử lý ảnh CCCD và khuôn mặt
            </button>
          )}
          {!biometricGranted && status && <p className="text-xs text-white/30">Bạn chưa cho phép xử lý ảnh CCCD hay khuôn mặt nên không có gì để rút lại.</p>}
          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>
      </motion.section>
    </motion.div>
  );
}
