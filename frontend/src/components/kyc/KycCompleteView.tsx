"use client";

import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { CheckCircle2, ShieldCheck, Copy, Check, ArrowRight, Link2, Blocks, Clock, Lock, ImagePlus, ExternalLink } from "lucide-react";
import VNChainIcon from "@/components/shared/VNChainIcon";
import { explorerTxUrl } from "@/constants/chain";
import { kycApi, type KycProfile } from "@/services/api";

function Confetti() {
  // Tạo một lần để render lại không xáo trộn các hạt giữa chừng hiệu ứng.
  const particles = useMemo(() => {
    const colors = ["#1a6ef5", "#f5a623", "#10b981", "#a855f7", "#ffffff"];
    return Array.from({ length: 36 }, (_, i) => ({
      id: i, color: colors[i % colors.length], x: Math.random() * 100, delay: Math.random() * 0.8,
      duration: 1.6 + Math.random(), size: 6 + Math.random() * 7, rotate: Math.random() * 360,
    }));
  }, []);
  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
      {particles.map(p => (
        <motion.div key={p.id} className="absolute top-0 rounded-sm"
          style={{ left: `${p.x}%`, width: p.size, height: p.size, backgroundColor: p.color, rotate: p.rotate }}
          initial={{ y: -20, opacity: 1 }} animate={{ y: "110vh", opacity: [1, 1, 0], rotate: p.rotate + 360 }}
          transition={{ duration: p.duration, delay: p.delay, ease: "easeIn" }} />
      ))}
    </div>
  );
}

function CopyRow({ label, value, icon: Icon, href }: { label: string; value: string; icon: React.ElementType; href?: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-3 px-5 py-3.5">
      <Icon size={14} className="shrink-0 text-white/30" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-white/40">{label}</p>
        <p className="truncate font-mono text-xs text-white" title={value}>{value}</p>
        {href && (
          <a href={href} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-link hover:underline">
            Xem trên Etherscan <ExternalLink size={11} />
          </a>
        )}
      </div>
      <button aria-label={`Sao chép ${label}`} onClick={() => { navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1800); }}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20">
        {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} className="text-white/60" />}
      </button>
    </div>
  );
}

const STEPS = ["Thông tin cơ bản", "Xác thực CCCD", "Xác nhận khuôn mặt", "Hoàn tất định danh số"];

export default function KycCompleteView() {
  // Bắt đầu sau khi mount: các hạt dùng Math.random(), giá trị này sẽ khác nhau giữa render phía máy chủ và phía client.
  const [showConfetti, setShowConfetti] = useState(false);
  const [data, setData] = useState<KycProfile | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);

  useEffect(() => {
    setShowConfetti(true);
    const t = setTimeout(() => setShowConfetti(false), 3500);
    kycApi.profile().then(r => setData(r.data)).catch(() => {});
    let url: string | null = null;
    kycApi.facePhoto().then(r => { url = URL.createObjectURL(r.data); setAvatar(url); }).catch(() => {});
    return () => { clearTimeout(t); if (url) URL.revokeObjectURL(url); };
  }, []);

  const name = data?.profile?.full_name;
  const verifiedAt = data?.kyc_verified_at ? new Date(data.kyc_verified_at).toLocaleString("vi-VN") : null;

  return (
    <>
      {showConfetti && <Confetti />}
      <main className="flex min-h-screen w-full bg-black p-2 selection:bg-white/30 lg:h-screen lg:p-4">

        {/* Bên trái */}
        <div className="relative hidden h-full w-[52%] flex-col items-center justify-end overflow-hidden rounded-3xl bg-panel px-12 pb-32 shadow-2xl lg:flex">
          <div className="absolute inset-0 opacity-10" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,0.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.05) 1px,transparent 1px)", backgroundSize: "40px 40px" }} />
          <div className="absolute left-1/2 top-1/3 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-500/10 blur-3xl" />
          <motion.div className="relative z-10 w-full max-w-xs space-y-8" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
            <div className="flex items-center gap-2"><VNChainIcon size={22} /><span className="text-xl font-semibold tracking-tight text-white">VNChain</span></div>
            <div className="space-y-2">
              <p className="mb-3 text-xs uppercase tracking-widest text-white/30">Tiến trình đăng ký</p>
              {[...STEPS, "Thêm ảnh thẻ"].map((label, i) => {
                const done = i < STEPS.length;
                return (
                  <div key={label}>
                    <motion.div className="flex items-center gap-2" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.1 }}>
                      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${done ? "bg-emerald-500 text-white" : "bg-white/10 text-white/50"}`}>
                        {done ? <CheckCircle2 size={12} /> : i + 1}
                      </span>
                      <span className={`text-sm font-medium ${done ? "text-emerald-400" : "text-white/50"}`}>{label}</span>
                    </motion.div>
                    {i < STEPS.length && <div className={`ml-3 mt-1 h-3 w-px ${i < STEPS.length - 1 ? "bg-emerald-500/20" : "bg-white/10"}`} />}
                  </div>
                );
              })}
            </div>
            <div className="flex gap-3 rounded-2xl border border-white/10 bg-white/5 p-4">
              <Lock size={16} className="mt-0.5 shrink-0 text-emerald-400" />
              <p className="text-xs leading-relaxed text-white/50">
                Thông tin cá nhân được mã hoá trước khi lưu. Trên Blockchain chỉ có mã băm của hồ sơ, không có dữ liệu cá nhân, và mã băm đó không thể bị sửa.
              </p>
            </div>
          </motion.div>
        </div>

        {/* Bên phải */}
        <div className="flex flex-1 flex-col items-center justify-start overflow-y-auto px-4 py-12 sm:px-12 lg:px-16 lg:py-8 xl:px-20">
          <motion.div className="w-full max-w-md space-y-5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, delay: 0.2 }}>

            <motion.section className="flex flex-col items-center gap-5 rounded-3xl border border-emerald-500/20 bg-emerald-500/10 p-8 text-center"
              initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 180, delay: 0.25 }}>
              <div className="relative">
                <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-2 border-emerald-400/60 bg-emerald-500/20">
                  {avatar ? <img src={avatar} alt="Ảnh khuôn mặt khi xác thực" className="h-full w-full object-cover" /> : <ShieldCheck size={40} className="text-emerald-400" />}
                </div>
                <span className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full border-2 border-black bg-emerald-500">
                  <CheckCircle2 size={16} className="text-white" />
                </span>
              </div>
              <div className="space-y-2">
                <h1 className="text-2xl font-bold text-white">Định danh số hoàn tất!</h1>
                <p className="text-sm text-white/60">
                  {name ? <>Chúc mừng <span className="font-semibold text-white">{name}</span>, danh tính của bạn đã được xác minh.</> : "Danh tính của bạn đã được xác minh."}
                </p>
              </div>
              <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
                <ShieldCheck size={13} /> Đã xác thực · Đang hiệu lực
              </span>
            </motion.section>

            <motion.section className="overflow-hidden rounded-2xl border border-white/5 bg-panel-3" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45 }}>
              <div className="flex items-center gap-2 border-b border-white/5 px-5 py-4">
                <Blocks size={14} className="text-link" />
                <p className="text-sm font-medium text-white">Định danh trên Blockchain</p>
              </div>
              {data ? (
                <div className="divide-y divide-white/5">
                  {data.did && <CopyRow label="Mã định danh (DID)" value={data.did} icon={Link2} />}
                  {data.tx_hash
                    ? <CopyRow label={`Mã giao dịch${data.block_number != null ? ` · block #${data.block_number}` : ""}`} value={data.tx_hash} icon={Blocks} href={explorerTxUrl(data.tx_hash)} />
                    : (
                      <div className="flex items-center gap-3 px-5 py-3.5">
                        <Blocks size={14} className="shrink-0 text-white/30" />
                        <p className="text-xs text-yellow-300">Chưa ghi được lên Blockchain vì mạng Blockchain không phản hồi. Hồ sơ của bạn vẫn đã được xác thực.</p>
                      </div>
                    )}
                  <div className="flex items-center justify-between gap-3 px-5 py-3.5">
                    <span className="flex items-center gap-2 text-xs text-white/40"><Clock size={13} /> Thời điểm xác thực</span>
                    <span className="text-xs font-medium text-white">{verifiedAt ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 px-5 py-3.5">
                    <span className="text-xs text-white/40">Mạng</span>
                    <span className="text-xs font-medium text-white">{data.network}</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 p-5">
                  {[0, 1, 2].map(i => <div key={i} className="h-8 animate-pulse rounded-lg bg-white/5" />)}
                </div>
              )}
            </motion.section>

            <motion.div className="space-y-3" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6 }}>
              <a href="/kyc/photo"
                className="flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98]">
                <ImagePlus size={18} /> Tiếp tục: thêm ảnh thẻ <ArrowRight size={18} />
              </a>
              <p className="text-center text-xs text-white/40">Bước cuối: ảnh chân dung để in lên thẻ định danh số VNChain của bạn.</p>
            </motion.div>
          </motion.div>
        </div>
      </main>
    </>
  );
}
