"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { kycApi } from "@/services/api";
import { getErrorMessage } from "@/utils/error";
import { PRIVACY_POLICY_DATE } from "@/constants/policy";

const TEXT = {
  cccd_image: {
    title: "Đồng ý xử lý ảnh CCCD",
    points: [
      "Ảnh hai mặt CCCD được gửi đến dịch vụ AI của VNChain để đọc thông tin (OCR) và đối chiếu mặt trước với mặt sau.",
      "Ảnh được mã hoá AES-256 trước khi lưu trên máy chủ, chỉ dùng làm ảnh đối chiếu khi xác minh khuôn mặt và ảnh thẻ.",
      "Ảnh bị xoá 30 ngày sau khi bạn hoàn tất định danh (hồ sơ đang chờ duyệt được giữ đến khi duyệt xong). Tài khoản bỏ dở bị xoá cùng ảnh sau 2 giờ kể từ lần hoạt động cuối.",
      "Thông tin đọc được (họ tên, ngày sinh, số CCCD...) được lưu tạm chưa mã hoá trong lúc bạn định danh, và được mã hoá khi bạn hoàn tất (bản tạm bị xoá). Trên Blockchain chỉ có mã băm, không có dữ liệu cá nhân.",
    ],
    check: "Tôi đồng ý cho VNChain xử lý ảnh CCCD của tôi như trên.",
  },
  face: {
    title: "Đồng ý xử lý dữ liệu khuôn mặt (sinh trắc học)",
    points: [
      "Camera chụp một ảnh chân dung nhìn thẳng và mỗi hành động một khung hình; các ảnh này được gửi đến dịch vụ AI để kiểm tra người thật và so khớp với ảnh trên CCCD.",
      "Các khung hình hành động không được lưu. Chỉ một ảnh chân dung đã cắt được lưu dạng mã hoá, dùng làm ảnh thẻ tạm và ảnh đối chiếu khi bạn đổi ảnh thẻ.",
      "Mỗi lần thử được ghi lại (thời điểm, kết quả, lý do thất bại). Thất bại 3 lần liên tiếp thì tạm khoá xác minh 30 phút.",
    ],
    check: "Tôi đồng ý cho VNChain xử lý dữ liệu khuôn mặt của tôi như trên.",
  },
} as const;

/**
 * Hỏi đồng ý riêng trước khi thu dữ liệu nhạy cảm (ảnh CCCD, khuôn mặt). Máy chủ lưu thời điểm và phiên bản
 * chính sách, và từ chối tải ảnh / quét mặt khi chưa có đồng ý. Đã đồng ý rồi thì hiện thẳng nội dung bên trong.
 */
export function ConsentGate({ kind, children }: { kind: "cccd_image" | "face"; children: ReactNode }) {
  const [state, setState] = useState<"loading" | "ask" | "granted">("loading");
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    kycApi.consents()
      .then(({ data }) => setState(data[kind]?.granted ? "granted" : "ask"))
      .catch(() => setState("ask"));
  }, [kind]);

  if (state === "granted") return <>{children}</>;
  if (state === "loading") {
    return <div className="flex h-40 items-center justify-center"><Loader2 className="animate-spin text-white/40" /></div>;
  }

  const t = TEXT[kind];
  const accept = async () => {
    setSaving(true);
    setError(null);
    try {
      await kycApi.grantConsent(kind);
      setState("granted");
    } catch (err) {
      setError(getErrorMessage(err, "Không ghi nhận được đồng ý. Vui lòng thử lại."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-white/10 bg-panel-3 p-5">
      <div className="flex items-center gap-2">
        <ShieldCheck size={18} className="text-emerald-400" />
        <p className="text-sm font-medium text-white">{t.title}</p>
      </div>
      <ul className="space-y-2">
        {t.points.map(p => (
          <li key={p} className="flex gap-2 text-xs leading-relaxed text-white/60">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-white/30" />{p}
          </li>
        ))}
      </ul>
      <p className="text-xs text-white/40">
        Bạn có thể rút lại đồng ý bất cứ lúc nào ở trang cá nhân; khi đó mọi ảnh đã lưu bị xoá. Chi tiết trong{" "}
        <a href="/privacy" target="_blank" className="text-white underline">Chính sách quyền riêng tư</a> (bản {PRIVACY_POLICY_DATE}).
      </p>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-white/[0.03] p-3">
        <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-white" />
        <span className="text-xs leading-relaxed text-white/80">{t.check}</span>
      </label>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <button onClick={accept} disabled={!checked || saving}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-black transition-all hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-30">
        {saving ? <><Loader2 size={14} className="animate-spin" /> Đang lưu...</> : "Đồng ý và tiếp tục"}
      </button>
    </div>
  );
}
