import { FlaskConical } from "lucide-react";

/** Dòng nhắc trên bản chạy công khai: bản thử nghiệm của đồ án, ưu tiên thẻ mẫu, CCCD thật chỉ khi chính chủ đồng ý. */
export function TestDeployBanner({ className = "" }: { className?: string }) {
  return (
    <div role="note" className={`flex gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 ${className}`}>
      <FlaskConical size={16} className="mt-0.5 shrink-0 text-amber-300" />
      <p className="text-xs leading-relaxed text-amber-200">
        <b>Bản thử nghiệm của đồ án.</b> Ưu tiên dùng thẻ CCCD mẫu; chỉ tải CCCD và ảnh khuôn mặt thật của chính bạn
        hoặc của người đã đồng ý. Dữ liệu sẽ được xoá sau khi bảo vệ đồ án.
      </p>
    </div>
  );
}
