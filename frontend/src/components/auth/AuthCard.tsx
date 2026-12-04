"use client";

import { motion } from "motion/react";
import VNChainIcon from "@/components/shared/VNChainIcon";

/** Thẻ ở giữa màn hình dùng cho các trang xác thực nhỏ (quên / đặt lại mật khẩu). */
export default function AuthCard({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-black px-4 py-12 selection:bg-white/30">
      <motion.div className="w-full max-w-md space-y-8" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <a href="/" className="flex items-center gap-2">
          <VNChainIcon size={22} />
          <span className="text-lg font-semibold tracking-tight text-white">VNChain</span>
        </a>
        <div className="space-y-1.5">
          <h1 className="text-3xl font-medium tracking-tight text-white">{title}</h1>
          <p className="text-sm leading-relaxed text-white/40">{subtitle}</p>
        </div>
        {children}
      </motion.div>
    </main>
  );
}

export const inputClass =
  "h-11 w-full rounded-xl bg-[#1A1A1A] px-4 text-white placeholder:text-white/20 outline-none focus:ring-2 focus:ring-white/20 transition-all";

export const primaryButtonClass =
  "h-12 w-full rounded-xl bg-white text-black font-semibold text-sm hover:bg-white/90 active:scale-[0.98] transition-all disabled:opacity-60 flex items-center justify-center gap-2";
