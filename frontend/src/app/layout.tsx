import type { Metadata } from "next";
import "./globals.css";
import ThemeToggle, { THEME_BOOT_SCRIPT } from "@/components/shared/ThemeToggle";

export const metadata: Metadata = {
  title: "VNChain – Định danh số Blockchain",
  description:
    "Hệ thống quản lý thông tin người dùng dựa trên Blockchain. Đăng ký, xác thực và quản lý danh tính số an toàn, minh bạch.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // Lớp "light" được gắn trước khi React chạy (THEME_BOOT_SCRIPT) nên bỏ qua cảnh báo lệch thuộc tính.
    <html lang="vi" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        {children}
        <ThemeToggle />
      </body>
    </html>
  );
}
