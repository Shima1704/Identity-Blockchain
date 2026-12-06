"use client";

import { useEffect, useState } from "react";
import { Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { kycApi, type ConsentStatus } from "@/services/api";
import { getErrorMessage } from "@/utils/error";

const ROWS = [
  { kind: "terms", label: "Chính sách quyền riêng tư" },
  { kind: "cccd_image", label: "Xử lý ảnh CCCD" },
  { kind: "face", label: "Xử lý dữ liệu khuôn mặt" },
] as const;

/**
 * Các đồng ý người dùng đã cho (kèm thời điểm) và nút rút lại đồng ý xử lý ảnh CCCD / khuôn mặt.
 * Rút lại thì máy chủ xoá mọi ảnh đã lưu; định danh đã hoàn tất vẫn giữ (thẻ hiện chữ cái đầu tên).
 */
export function PrivacyCard({ verified, onWithdrawn }: { verified: boolean; onWithdrawn: (message: string) => void }) {
  const [status, setStatus] = useState<ConsentStatus | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { kycApi.consents().then(r => setStatus(r.data)).catch(() => undefined); }, []);

  const withdraw = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await kycApi.withdrawConsent();
      try { localStorage.removeItem("kyc_avatar"); } catch {}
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
    <section className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03]">
      <div className="flex items-center gap-2 border-b border-white/5 px-5 py-4">
        <ShieldCheck size={15} className="text-white/50" />
        <h2 className="text-sm font-semibold text-white">Quyền riêng tư</h2>
      </div>
      <dl className="divide-y divide-white/5">
        {ROWS.map(r => {
          const c = status?.[r.kind];
          return (
            <div key={r.kind} className="flex items-center justify-between gap-4 px-5 py-3">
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
      <div className="space-y-3 border-t border-white/5 px-5 py-4">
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
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
    </section>
  );
}
