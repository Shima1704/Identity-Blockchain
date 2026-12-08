"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight } from "lucide-react";
import VNChainLogo from "@/components/shared/VNChainLogo";
import Link from "next/link";
import { PRIVACY_POLICY_DATE, PRIVACY_POLICY_VERSION } from "@/constants/policy";

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

const sections = [
  {
    title: "1. Dữ liệu được thu thập",
    content: `VNChain chỉ thu thập dữ liệu cần cho việc định danh:

• Thông tin tài khoản: họ tên đăng ký, email, số điện thoại (không bắt buộc), mật khẩu (chỉ lưu mã băm bcrypt, không lưu mật khẩu).
• Ảnh hai mặt Căn cước công dân (CCCD) do bạn chụp hoặc tải lên.
• Thông tin đọc từ CCCD: số CCCD, họ tên, ngày sinh, giới tính, quê quán, nơi thường trú, ngày hết hạn.
• Dữ liệu khuôn mặt (sinh trắc học): một ảnh chân dung nhìn thẳng và mỗi hành động kiểm tra người thật (quay trái, quay phải, cười) một khung hình.
• Nhật ký các lần thử quét khuôn mặt: thời điểm, kết quả, lý do thất bại, điểm so khớp.
• Ảnh thẻ (không bắt buộc) bạn tải lên sau khi định danh.
• Thời điểm và phiên bản chính sách mỗi lần bạn đồng ý.
• Thông tin phiên đăng nhập: địa chỉ IP và trình duyệt, dùng để bảo vệ tài khoản.

Trước khi tải ảnh CCCD và trước khi bật camera, hệ thống hỏi bạn đồng ý riêng cho từng loại dữ liệu.`,
  },
  {
    title: "2. Mục đích sử dụng",
    content: `Dữ liệu chỉ được dùng để:

• Đọc thông tin CCCD (OCR) và đối chiếu mặt trước với dải mã MRZ ở mặt sau.
• Kiểm tra người thật trước camera và so khớp khuôn mặt với ảnh trên CCCD.
• Cấp mã định danh phi tập trung (DID) và ghi bằng chứng xác thực lên Blockchain.
• Cho quản lý duyệt các hồ sơ chưa tự động xác nhận được (ví dụ: có trường bạn sửa tay, hoặc khuôn mặt khớp ở mức cần kiểm tra).
• Chống gian lận: không cho một số CCCD đăng ký hai lần, giới hạn số lần thử khuôn mặt.

VNChain không bán dữ liệu, không dùng dữ liệu cho quảng cáo và không chia sẻ dữ liệu cho bên thứ ba ngoài các nhà cung cấp hạ tầng nêu ở mục 3, chỉ để vận hành hệ thống.`,
  },
  {
    title: "3. Nơi lưu trữ và cách bảo vệ",
    content: `• Trong lúc bạn đang định danh (từ khi quét CCCD đến khi hoàn tất), thông tin đọc từ CCCD được lưu tạm ở dạng chưa mã hoá trong cơ sở dữ liệu PostgreSQL để bạn kiểm tra, sửa và để hệ thống đối chiếu với mặt sau. Bản tạm này bị xoá khi bạn hoàn tất định danh, khi bạn rút lại đồng ý, hoặc khi tài khoản bỏ dở bị xoá tự động (mục 4).
• Khi bạn hoàn tất định danh, thông tin CCCD được mã hoá AES-256 theo từng trường rồi mới lưu lâu dài.
• Ảnh CCCD, ảnh chân dung và ảnh thẻ được mã hoá AES-256 trước khi ghi lên ổ đĩa của máy chủ backend; không có đường dẫn công khai, chỉ lấy được qua API khi đã đăng nhập.
• Các khung hình hành động khi quét khuôn mặt chỉ nằm trong bộ nhớ trong lúc xử lý và không được lưu.
• Trên Blockchain (mạng thử nghiệm Ethereum Sepolia) chỉ có mã DID, mã băm có khoá (HMAC-SHA256) của hồ sơ và điểm xác thực. Không có dữ liệu cá nhân dạng đọc được trên Blockchain.
• Mọi kết nối dùng HTTPS. Khoá mã hoá nằm trong cấu hình máy chủ, không nằm trong cơ sở dữ liệu.
• Ảnh được gửi đến dịch vụ AI của hệ thống để đọc CCCD và so khớp khuôn mặt; dịch vụ này không lưu ảnh. Ở bản thử nghiệm, dịch vụ AI chạy trên máy tính của nhóm thực hiện đồ án và được nối với máy chủ qua đường hầm HTTPS của Cloudflare.
• Nhà cung cấp hạ tầng: giao diện web chạy trên Vercel, máy chủ backend chạy trên Railway, cơ sở dữ liệu đặt tại Neon (PostgreSQL), email (xác nhận, đặt lại mật khẩu, thông báo) gửi qua dịch vụ gửi email. Các nhà cung cấp này lưu hoặc chuyển dữ liệu thay cho hệ thống, không dùng cho mục đích riêng.`,
  },
  {
    title: "4. Thời gian lưu",
    content: `• Tài khoản không hoàn tất định danh trong 2 giờ kể từ lần hoạt động cuối bị xoá tự động cùng toàn bộ dữ liệu và ảnh, kể cả bản tạm chưa mã hoá của thông tin CCCD.
• Ảnh CCCD được xoá 30 ngày sau khi bạn hoàn tất định danh. Hồ sơ đang chờ quản lý duyệt được giữ ảnh đến khi duyệt xong.
• Ảnh chân dung (dùng làm ảnh thẻ tạm và ảnh đối chiếu khi đổi ảnh thẻ) và ảnh thẻ được giữ đến khi bạn rút lại đồng ý hoặc tài khoản bị xoá.
• Thông tin định danh đã mã hoá được giữ đến khi tài khoản bị xoá.
• Bản thử nghiệm: toàn bộ dữ liệu, kể cả hồ sơ dùng CCCD thật đã được chính chủ đồng ý, sẽ được xoá sau khi đồ án được bảo vệ xong (mục 7).
• Bằng chứng trên Blockchain không xoá được. Khi tài khoản bị xoá, DID được thu hồi trên Blockchain và chỉ còn mã băm, không còn dữ liệu nào để liên kết ngược về bạn.`,
  },
  {
    title: "5. Ai được xem dữ liệu của bạn",
    content: `• Bạn: xem toàn bộ thông tin định danh, ảnh thẻ và trạng thái trên Blockchain tại trang cá nhân, và mở giao dịch định danh của mình trên Sepolia Etherscan.
• Quản lý được phân công theo tỉnh/thành: xem thông tin hồ sơ và ảnh thẻ của người dùng thuộc tỉnh/thành mình để duyệt hồ sơ. Quản lý không xem ảnh CCCD.
• Quản trị viên: quản lý tài khoản, xem hồ sơ khi cần xử lý sự cố, xoá tài khoản.
• Mọi lần quản lý hoặc quản trị viên xem hồ sơ, duyệt, khoá hay xoá tài khoản đều được ghi vào nhật ký hoạt động. Nhật ký được neo định kỳ lên Blockchain để không thể sửa hoặc xoá mà không bị phát hiện.`,
  },
  {
    title: "6. Quyền của bạn: rút lại đồng ý, sửa, xoá",
    content: `• Rút lại đồng ý: tại trang cá nhân, bấm vào tên tài khoản ở góc trên, chọn "Quyền riêng tư", rồi bấm "Rút lại đồng ý xử lý ảnh CCCD và khuôn mặt". Hệ thống xoá ngay ảnh CCCD, ảnh chân dung và ảnh thẻ. Nếu bạn chưa hoàn tất định danh, quá trình đang làm dở bị huỷ và bản tạm thông tin CCCD bị xoá. Nếu đã hoàn tất, định danh vẫn được giữ nhưng thẻ không còn ảnh.
• Sửa thông tin: trong menu tên tài khoản, chọn "Chỉnh sửa thông tin". Bạn tự sửa email, số điện thoại (xác nhận qua liên kết gửi về email) và nơi thường trú (mã băm mới được ghi lên Blockchain và trường này được đánh dấu là sửa tay để quản lý đối chiếu). Thông tin in cố định trên CCCD không sửa tay được; hãy chụp lại CCCD nếu bị đọc sai.
• Xoá tài khoản và toàn bộ dữ liệu: bạn gửi email yêu cầu cho quản trị viên (địa chỉ liên hệ ở cuối trang); quản trị viên xoá tài khoản cùng toàn bộ ảnh và dữ liệu đã mã hoá, đồng thời thu hồi DID trên Blockchain. Hệ thống chưa có nút tự xoá tài khoản trên giao diện.
• Đổi sang thẻ CCCD mới: gửi cùng yêu cầu xoá trên, sau khi tài khoản cũ bị xoá (DID cũ được thu hồi) bạn đăng ký lại và định danh từ đầu bằng thẻ mới.`,
  },
  {
    title: "7. Phạm vi của bản thử nghiệm",
    content: `• Đây là bản thử nghiệm của một đồ án tốt nghiệp, chạy trên mạng Blockchain thử nghiệm Sepolia. Hệ thống không thay thế định danh điện tử quốc gia (VNeID) và không có giá trị pháp lý.
• Ưu tiên dùng thẻ CCCD mẫu (số bắt đầu bằng 999, có dòng chữ "MẪU THỬ NGHIỆM"). CCCD và ảnh khuôn mặt thật chỉ được tải lên khi là của chính bạn hoặc của người đã đồng ý rõ ràng; không dùng thông tin của người không đồng ý.
• Sau khi đồ án được bảo vệ xong, mọi dữ liệu trên bản thử nghiệm, kể cả hồ sơ dùng CCCD thật đã đồng ý, được xoá: tài khoản, ảnh và dữ liệu mã hoá bị xoá, DID được thu hồi trên Blockchain (mã băm trên chuỗi không xoá được nhưng không chứa dữ liệu cá nhân).`,
  },
  {
    title: "8. Thay đổi chính sách",
    content: `• Mỗi lần đồng ý, hệ thống lưu phiên bản chính sách bạn đã đồng ý.
• Khi nội dung về ảnh CCCD hoặc dữ liệu khuôn mặt thay đổi, phiên bản mới được ban hành và bạn phải đồng ý lại trước khi tải ảnh hoặc quét khuôn mặt tiếp.
• Phiên bản hiện tại: ${PRIVACY_POLICY_DATE} (mã ${PRIVACY_POLICY_VERSION}).`,
  },
];

/** Quay lại trang trước; mở trong tab mới (không có lịch sử) thì về trang cá nhân hoặc trang đăng nhập. */
function goBack(router: ReturnType<typeof useRouter>) {
  if (window.history.length > 1 && document.referrer.startsWith(window.location.origin)) {
    router.back();
    return;
  }
  let loggedIn = false;
  try { loggedIn = !!localStorage.getItem("access_token"); } catch { /* chế độ riêng tư */ }
  router.push(loggedIn ? "/dashboard" : "/");
}

export default function PrivacyPage() {
  const router = useRouter();
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  const toggle = (i: number) => setOpenIndex(openIndex === i ? null : i);

  return (
    <div className="min-h-screen bg-black flex flex-col">
      {/* Tiêu đề; chừa chỗ bên phải cho nút sáng/tối cố định ở góc trên */}
      <header className="border-b border-white/10 bg-black">
        <div className="max-w-5xl mx-auto pl-4 pr-16 sm:pl-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => goBack(router)}
              aria-label="Quay lại"
              className="flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-panel-3 px-3 text-sm text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              <ArrowLeft size={16} /> <span className="hidden sm:inline">Quay lại</span>
            </button>
            <Link href="/" className="flex items-center gap-3 hover:opacity-90 transition-opacity">
              <VNChainLogo size="sm" />
            </Link>
          </div>

          <div className="hidden text-right sm:block">
            <p className="text-link font-bold text-sm tracking-wide uppercase">VNChain</p>
            <p className="text-white/50 text-xs leading-tight">HỆ THỐNG ĐỊNH DANH SỐ BLOCKCHAIN</p>
          </div>
        </div>
      </header>

      {/* Nội dung chính */}
      <main className="flex-1 max-w-5xl mx-auto w-full px-4 py-8">
        <div className="bg-panel-2 border border-white/10 rounded-2xl overflow-hidden">
          {/* Phần giới thiệu */}
          <div className="px-6 sm:px-8 py-8 border-b border-white/5">
            <h1 className="text-2xl font-bold text-white mb-5">Chính sách quyền riêng tư</h1>

            <div className="text-white/70 text-sm leading-relaxed space-y-3">
              <p>
                <strong className="text-white">VNChain</strong> là hệ thống định danh khách hàng điện tử (eKYC) của một đồ án tốt nghiệp: đọc thông tin
                Căn cước công dân bằng OCR, kiểm tra người thật và so khớp khuôn mặt, rồi ghi bằng chứng xác thực
                (mã băm, không có dữ liệu cá nhân) lên Blockchain.
              </p>
              <p>
                Trang này nói rõ hệ thống thu thập gì, lưu ở đâu, mã hoá ra sao, giữ bao lâu, ai được xem và bạn xoá
                dữ liệu thế nào. Phiên bản {PRIVACY_POLICY_DATE}.
              </p>
            </div>
          </div>

          {/* Các mục thu gọn */}
          <div className="divide-y divide-white/5">
            {sections.map((section, i) => (
              <div key={i}>
                <button
                  onClick={() => toggle(i)}
                  aria-expanded={openIndex === i}
                  className="w-full flex items-center justify-between px-6 sm:px-8 py-5 text-left hover:bg-white/[0.03] transition-colors group"
                >
                  <span className="font-semibold text-white/90 text-sm group-hover:text-link transition-colors">
                    {section.title}
                  </span>
                  <ChevronRight
                    size={18}
                    className={`shrink-0 transition-transform duration-200 ${openIndex === i ? "rotate-90 text-link" : "text-white/40"}`}
                  />
                </button>

                {/* Nội dung khi mở rộng */}
                {openIndex === i && (
                  <div className="px-6 sm:px-8 pb-6 bg-white/[0.02] border-t border-white/5">
                    <div className="pt-4">
                      {section.content.split("\n").map((line, j) => {
                        if (line.trim() === "") return <div key={j} className="h-2" />;
                        if (line.startsWith("•")) {
                          return (
                            <div key={j} className="flex gap-2 mb-1.5">
                              <span className="text-link mt-0.5 shrink-0">•</span>
                              <p className="text-white/70 text-sm leading-relaxed">{line.replace("•", "").trim()}</p>
                            </div>
                          );
                        }
                        return (
                          <p key={j} className="text-white/80 text-sm leading-relaxed mb-2 font-medium">{line}</p>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Chân trang liên hệ */}
          <div className="px-6 sm:px-8 py-6 bg-link/5 border-t border-link/10">
            <p className="text-sm text-white/60 leading-relaxed">
              Câu hỏi về chính sách này hoặc yêu cầu xoá tài khoản:{" "}
              {CONTACT_EMAIL ? (
                <a href={`mailto:${CONTACT_EMAIL}`} className="text-link font-medium hover:underline">{CONTACT_EMAIL}</a>
              ) : (
                <span className="font-medium text-white/80">liên hệ nhóm thực hiện đồ án VNChain</span>
              )}
            </p>
          </div>
        </div>
      </main>

      {/* Chân trang */}
      <footer className="py-5 px-4">
        <p className="text-center text-xs text-white/30">
          © {new Date().getFullYear()} VNChain – Hệ thống Định danh số Blockchain
        </p>
      </footer>
    </div>
  );
}
