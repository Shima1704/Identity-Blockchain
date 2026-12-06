import { FlaskConical } from "lucide-react";

/** Dòng nhắc trên bản chạy công khai: đây là bản thử nghiệm của đồ án, chỉ dùng thẻ CCCD mẫu. */
export function TestDeployBanner({ className = "" }: { className?: string }) {
  return (
    <div role="note" className={`flex gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 ${className}`}>
      <FlaskConical size={16} className="mt-0.5 shrink-0 text-amber-300" />
      <p className="text-xs leading-relaxed text-amber-200">
        <b>Bản thử nghiệm của đồ án, chỉ dùng thẻ CCCD mẫu.</b> Không tải lên CCCD hay ảnh khuôn mặt thật của bạn
        hoặc của người khác.
      </p>
    </div>
  );
}
