"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import VNChainIcon from "@/components/shared/VNChainIcon";

const VIDEO_URL = "https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260506_081238_406ed0e3-5d83-436e-a512-0bbff7ec5b95.mp4";

const stagger = { hidden: { opacity: 0 }, visible: { opacity: 1, transition: { staggerChildren: 0.12, delayChildren: 0.15 } } };
export const showcaseItem = { hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.5 } } };

/**
 * Left decorative panel of the login/register pages. The panel is hidden below the `lg` breakpoint,
 * so the background video is only mounted on large screens — phones never download it.
 */
export default function AuthShowcase({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  const [large, setLarge] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setLarge(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  return (
    <div className="relative hidden h-full w-[52%] flex-col items-center justify-end overflow-hidden rounded-3xl bg-[#0a0a0a] px-12 pb-32 shadow-2xl lg:flex">
      {large && (
        <video className="absolute inset-0 h-full w-full object-cover" autoPlay muted loop playsInline preload="auto" aria-hidden="true">
          <source src={VIDEO_URL} type="video/mp4" />
        </video>
      )}
      <motion.div className="relative z-10 w-full max-w-xs space-y-8" variants={stagger} initial="hidden" animate="visible">
        <motion.div variants={showcaseItem} className="flex items-center gap-2">
          <VNChainIcon size={22} />
          <span className="text-xl font-semibold tracking-tight text-white">VNChain</span>
        </motion.div>
        <motion.div variants={showcaseItem} className="space-y-2">
          <h1 className="whitespace-nowrap text-4xl font-medium tracking-tight text-white">{title}</h1>
          <p className="px-4 text-sm leading-relaxed text-white/60">{subtitle}</p>
        </motion.div>
        <motion.div variants={showcaseItem} className="space-y-3">{children}</motion.div>
      </motion.div>
    </div>
  );
}
