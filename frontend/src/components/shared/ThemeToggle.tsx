"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Moon, Sun } from "lucide-react";

export const THEME_KEY = "vnchain-theme";

/**
 * Chạy trong <head> trước khi trang hiển thị, để không bị "nháy" giao diện tối khi người dùng đã chọn sáng.
 * Trang quản trị (/admin) luôn dùng giao diện riêng nên không bao giờ gắn lớp "light".
 */
export const THEME_BOOT_SCRIPT = `try{if(!location.pathname.startsWith('/admin')&&localStorage.getItem('${THEME_KEY}')==='light')document.documentElement.classList.add('light')}catch(e){}`;

/** Nút ☀/☾ cố định ở góc trên bên phải các trang người dùng; lựa chọn được nhớ trong trình duyệt. */
export default function ThemeToggle() {
  const pathname = usePathname();
  const isAdmin = pathname?.startsWith("/admin") ?? false;
  const [light, setLight] = useState(false);

  // Đồng bộ với lựa chọn đã lưu; khi chuyển sang trang quản trị thì bỏ lớp "light".
  useEffect(() => {
    let saved = false;
    try { saved = localStorage.getItem(THEME_KEY) === "light"; } catch { /* chế độ riêng tư */ }
    document.documentElement.classList.toggle("light", saved && !isAdmin);
    setLight(saved);
  }, [isAdmin]);

  if (isAdmin) return null;

  const toggle = () => {
    const next = !light;
    setLight(next);
    document.documentElement.classList.toggle("light", next);
    try { localStorage.setItem(THEME_KEY, next ? "light" : "dark"); } catch { /* bỏ qua */ }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={light ? "Chuyển sang giao diện tối" : "Chuyển sang giao diện sáng"}
      title={light ? "Giao diện tối" : "Giao diện sáng"}
      className="fixed right-3 top-3 z-[60] flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-panel-3/90 text-white/80 shadow-lg backdrop-blur transition-colors hover:bg-white/10 hover:text-white sm:right-5"
    >
      {light ? <Moon size={18} /> : <Sun size={18} />}
    </button>
  );
}
