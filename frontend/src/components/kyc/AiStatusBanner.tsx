"use client";

import { useEffect, useState } from "react";
import { Loader2, PowerOff } from "lucide-react";
import { kycApi, type AiStatus } from "@/services/api";

const RECHECK_MS = 20_000;

/**
 * Tình trạng dịch vụ AI (đọc CCCD, xác minh khuôn mặt). null khi chưa biết.
 * Khi dịch vụ chưa sẵn sàng thì hỏi lại định kỳ, để thông báo tự biến mất khi dịch vụ bật lại.
 */
export function useAiStatus(): AiStatus | null {
  const [status, setStatus] = useState<AiStatus | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      let next: AiStatus;
      try { next = (await kycApi.aiStatus()).data; }
      catch { next = { available: false, state: "down" }; }
      if (!alive) return;
      setStatus(next);
      if (!next.available) timer = setTimeout(check, RECHECK_MS);
    };
    check();
    return () => { alive = false; clearTimeout(timer); };
  }, []);
  return status;
}

/** Báo trước cho người dùng khi dịch vụ AI đang tắt hoặc đang khởi động; không hiện gì khi dịch vụ sẵn sàng. */
export function AiStatusBanner({ status, className = "" }: { status: AiStatus | null; className?: string }) {
  if (!status || status.available) return null;
  const loading = status.state === "loading";
  return (
    <div role="status" className={`flex gap-2 rounded-xl border px-4 py-3 ${loading ? "border-sky-400/30 bg-sky-400/10" : "border-red-400/30 bg-red-500/10"} ${className}`}>
      {loading
        ? <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-sky-300" />
        : <PowerOff size={16} className="mt-0.5 shrink-0 text-red-300" />}
      <p className={`text-xs leading-relaxed ${loading ? "text-sky-200" : "text-red-200"}`}>
        {loading
          ? <><b>Dịch vụ AI đang khởi động.</b> Vui lòng đợi khoảng một phút, trang sẽ tự cập nhật.</>
          : <><b>Dịch vụ AI (đọc CCCD, xác minh khuôn mặt) đang tạm tắt.</b> Đây là bản thử nghiệm, dịch vụ AI chạy trên máy của nhóm thực hiện nên không bật thường xuyên. Bạn chưa thể làm bước này lúc này; trang sẽ tự cập nhật khi dịch vụ bật lại.</>}
      </p>
    </div>
  );
}
