"use client";

import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ShieldCheck, LogOut, Check, User, Calendar, MapPin, CreditCard, ChevronDown, Pencil,
  CheckCircle2, Fingerprint, Flag, Home, Eye, EyeOff, ScanFace, ArrowRight, Loader2,
  ShieldQuestion, Mail, Phone, ImagePlus, ShieldX, WifiOff, RefreshCw, Lock, ExternalLink,
} from "lucide-react";
import VNChainIcon from "@/components/shared/VNChainIcon";
import { authApi, clearUserSession, kycApi, type AuthUser, type KycProfile, type KycStep } from "@/services/api";
import { getErrorMessage } from "@/utils/error";
import EditAccountModal from "@/components/dashboard/EditAccountModal";
import { PrivacyModal } from "@/components/dashboard/PrivacyCard";
import { explorerTxUrl } from "@/constants/chain";
import VNChainIdCard from "@/components/dashboard/VNChainIdCard";

/* ── Hàm phụ trợ ─────────────────────────────────────────────────────────── */

function parseDate(value?: string | null): Date | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value ?? "");
  return m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : null;
}

function maskId(value: string, visible: boolean): string {
  if (!value) return "—";
  if (visible) return value.replace(/(\d{3})(\d{3})(\d{6})/, "$1 $2 $3");
  return `•••• •••• ${value.slice(-4)}`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

const fade = (delay = 0) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.45, delay },
});

/* ── Các khối giao diện nhỏ ──────────────────────────────────────────────── */

function Card({ title, icon: Icon, action, children, delay = 0 }: {
  title: string; icon: React.ElementType; action?: React.ReactNode; children: React.ReactNode; delay?: number;
}) {
  return (
    <motion.section {...fade(delay)} className="rounded-2xl bg-panel-2 border border-white/5 overflow-hidden">
      <div className="px-5 py-4 border-b border-white/5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Icon size={15} className="text-[#1a6ef5]" />
          <h2 className="text-sm font-semibold text-white">{title}</h2>
        </div>
        {action}
      </div>
      {children}
    </motion.section>
  );
}

/* ── Tiến độ KYC (tài khoản chưa xác thực) ───────────────────────────────── */

const STEPS: { key: KycStep; label: string; hint: string }[] = [
  { key: "not_started", label: "Chụp CCCD", hint: "Chụp mặt trước và mặt sau, kiểm tra lại thông tin" },
  { key: "cccd_done", label: "Quét khuôn mặt", hint: "Làm 2 hành động ngẫu nhiên trước camera" },
  { key: "face_done", label: "Hoàn tất định danh", hint: "Tạo DID và ghi mã băm lên Blockchain" },
];

function KycProgress({ step, onCompleted }: { step: KycStep; onCompleted: () => void }) {
  const current = Math.max(0, STEPS.findIndex(s => s.key === step));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = async () => {
    if (step === "not_started") return void (window.location.href = "/kyc/cccd");
    if (step === "cccd_done") return void (window.location.href = "/kyc/face");
    setBusy(true);
    setError(null);
    try {
      await kycApi.complete();
      onCompleted();
    } catch (err) {
      setError(getErrorMessage(err, "Không hoàn tất được định danh"));
    } finally {
      setBusy(false);
    }
  };

  const cta = ["Bắt đầu: chụp CCCD", "Tiếp tục: quét khuôn mặt", "Hoàn tất định danh"][current];

  return (
    <motion.section {...fade()} className="rounded-3xl bg-panel-2 border border-white/5 p-6 sm:p-8 space-y-6">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-2xl bg-yellow-500/10 border border-yellow-500/20 flex items-center justify-center shrink-0">
          <ShieldQuestion size={22} className="text-yellow-400" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-white">Bạn chưa hoàn tất định danh</h1>
          <p className="text-sm text-white/40 mt-1">Hoàn thành các bước dưới đây để nhận định danh số trên Blockchain.</p>
        </div>
      </div>

      <ol className="grid gap-3 sm:grid-cols-3">
        {STEPS.map((s, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li key={s.key} className={`rounded-2xl border p-4 ${done ? "border-emerald-500/20 bg-emerald-500/5" : active ? "border-[#1a6ef5]/40 bg-[#1a6ef5]/10" : "border-white/5 bg-white/[0.02]"}`}>
              <div className="flex items-center gap-2">
                <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${done ? "bg-emerald-500 text-white" : active ? "bg-[#1a6ef5] text-white" : "bg-white/10 text-white/40"}`}>
                  {done ? <Check size={12} /> : i + 1}
                </span>
                <span className={`text-sm font-medium ${done ? "text-emerald-400" : active ? "text-white" : "text-white/40"}`}>{s.label}</span>
              </div>
              <p className="text-xs text-white/40 mt-2 leading-relaxed">{s.hint}</p>
            </li>
          );
        })}
      </ol>

      {error && <p className="text-sm text-red-400">{error}</p>}
      <button onClick={next} disabled={busy}
        className="h-12 px-6 rounded-xl bg-white text-black text-sm font-semibold hover:bg-white/90 disabled:opacity-60 transition-all inline-flex items-center gap-2">
        {busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />} {cta}
      </button>
    </motion.section>
  );
}

/* ── Thống kê ────────────────────────────────────────────────────────────── */

function StatusTile({ icon: Icon, label, value, detail, tone }: {
  icon: React.ElementType; label: string; value: string; detail: string; tone: "ok" | "warn" | "neutral";
}) {
  const color = { ok: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20", warn: "text-yellow-400 bg-yellow-500/10 border-yellow-500/20", neutral: "text-link bg-[#1a6ef5]/10 border-[#1a6ef5]/20" }[tone];
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-white/5 bg-panel-2 p-4">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${color}`}><Icon size={16} /></span>
      <div className="min-w-0">
        <p className="text-xs text-white/40">{label}</p>
        <p className={`text-base font-semibold ${color.split(" ")[0]}`}>{value}</p>
        <p className="truncate text-xs text-white/40">{detail}</p>
      </div>
    </div>
  );
}

function Stats({ data }: { data: KycProfile }) {
  const expiry = parseDate(data.profile?.cccd_expiry);
  const yearsLeft = expiry ? (expiry.getTime() - Date.now()) / (365.25 * 86400_000) : null;
  const expiryText = yearsLeft == null ? "—" : yearsLeft < 0 ? "Đã hết hạn" : yearsLeft < 1 ? `Còn ${Math.max(1, Math.round(yearsLeft * 12))} tháng` : `Còn ${Math.floor(yearsLeft)} năm`;

  return (
    <motion.div {...fade(0.08)} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {data.review_status === "pending" ? (
        <StatusTile icon={ShieldQuestion} label="Định danh" value="Chờ quản lý duyệt" tone="warn"
          detail="Hồ sơ cần kiểm tra thêm, thường trong 1–2 ngày làm việc" />
      ) : (
        <StatusTile icon={ShieldCheck} label="Định danh" value="Đang hiệu lực" tone="ok"
          detail={data.kyc_verified_at ? `Từ ${new Date(data.kyc_verified_at).toLocaleDateString("vi-VN")}` : "Đã xác thực"} />
      )}
      <StatusTile icon={Calendar} label="Hạn CCCD" value={expiryText} tone={yearsLeft != null && yearsLeft < 0.5 ? "warn" : "neutral"}
        detail={data.profile?.cccd_expiry ? `Đến ${data.profile.cccd_expiry}` : "—"} />
    </motion.div>
  );
}

/* ── Menu người dùng ở thanh trên ────────────────────────────────────────── */

function UserMenu({ name, onEdit, onPrivacy, onLogout, photoLabel, photoLockedUntil, txUrl }: {
  name: string; onEdit: () => void; onPrivacy: () => void; onLogout: () => void; photoLabel?: string;
  /** Link giao dịch ghi định danh trên Sepolia (Etherscan), nếu đã ghi lên Blockchain. */
  txUrl?: string | null;
  /** Ngày (đã định dạng) mà từ đó ảnh thẻ được đổi lại. */
  photoLockedUntil?: string | null;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("click", close); window.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className="relative" onClick={e => e.stopPropagation()}>
      <button onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}
        className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-1.5 text-sm text-white/80 transition-colors hover:bg-white/5">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold">{initials(name)}</span>
        <span className="hidden max-w-[200px] truncate sm:block">{name}</span>
        <ChevronDown size={14} className={`text-white/40 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
            className="absolute right-0 mt-2 w-56 overflow-hidden rounded-2xl border border-white/10 bg-panel-2 p-1 shadow-2xl">
            <button role="menuitem" onClick={() => { setOpen(false); onEdit(); }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm text-white/80 hover:bg-white/5">
              <Pencil size={15} className="text-white/50" /> Chỉnh sửa thông tin
            </button>
            {photoLabel && (photoLockedUntil ? (
              <div role="menuitem" aria-disabled="true" className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm text-white/35">
                <ImagePlus size={15} className="mt-0.5" />
                <span>{photoLabel}<span className="block text-xs">Đổi lại được từ {photoLockedUntil}</span></span>
              </div>
            ) : (
              <a role="menuitem" href="/kyc/photo"
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm text-white/80 hover:bg-white/5">
                <ImagePlus size={15} className="text-white/50" /> {photoLabel}
              </a>
            ))}
            <button role="menuitem" onClick={() => { setOpen(false); onPrivacy(); }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm text-white/80 hover:bg-white/5">
              <Lock size={15} className="text-white/50" /> Quyền riêng tư
            </button>
            {txUrl && (
              <a role="menuitem" href={txUrl} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm text-white/80 hover:bg-white/5">
                <ExternalLink size={15} className="text-white/50" /> Xem trên Sepolia (Etherscan)
              </a>
            )}
            <div className="my-1 h-px bg-white/5" />
            <button role="menuitem" onClick={onLogout}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm text-red-300 hover:bg-red-500/10">
              <LogOut size={15} /> Đăng xuất
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const editButton = (onClick: () => void) => (
  <button onClick={onClick} className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-link hover:underline">
    <Pencil size={12} /> Chỉnh sửa
  </button>
);

/* ── Trang ───────────────────────────────────────────────────────────────── */

export default function DashboardPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [data, setData] = useState<KycProfile | null>(null);
  const [cardPhoto, setCardPhoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** Không kết nối được máy chủ (ví dụ đang khởi động lại sau khi cập nhật): hiện màn hình thử lại, không chuyển về trang đăng nhập. */
  const [loadError, setLoadError] = useState(false);
  const [showId, setShowId] = useState(false);
  const [editing, setEditing] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.length > 80 ? 10_000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const load = useCallback(() => {
    return Promise.all([authApi.me(), kycApi.profile()])
      .then(async ([u, k]) => {
        setUser(u.data);
        setData(k.data);
        if (!k.data.card_photo_source) return;
        try {
          const blob = (await kycApi.cardPhoto()).data;
          setCardPhoto(old => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
        } catch {}
      })
      .then(() => setLoadError(false))
      .catch(err => {
        // 401 (phiên hết hạn) do API client xử lý, nó sẽ đăng xuất người dùng.
        if ((err as { response?: { status?: number } })?.response?.status === 401) return;
        setLoadError(true);
      })
      .finally(() => setLoading(false));
  }, []);

  // Khi chưa kết nối được máy chủ, thử lại mỗi 10 giây.
  useEffect(() => {
    if (!loadError) return;
    const t = setInterval(() => { load(); }, 10_000);
    return () => clearInterval(t);
  }, [loadError, load]);

  useEffect(() => {
    try {
      if (!localStorage.getItem("access_token")) { window.location.href = "/"; return; }
      // Bản cũ giữ ảnh khuôn mặt trong trình duyệt; nay ảnh chỉ lấy từ máy chủ, xoá bản còn sót lại.
      localStorage.removeItem("kyc_avatar");
    } catch {}
    load();
  }, [load]);

  const handleLogout = async () => {
    try { await authApi.logout(); } catch {}
    clearUserSession();
    window.location.href = "/";
  };

  if (loadError && !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black p-6">
        <div className="w-full max-w-sm space-y-4 rounded-3xl border border-white/10 bg-white/[0.03] p-6 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/10 text-amber-300"><WifiOff size={22} /></span>
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-white">Chưa kết nối được máy chủ</h1>
            <p className="text-sm text-white/50">Hệ thống có thể đang cập nhật. Trang sẽ tự thử lại sau ít giây.</p>
          </div>
          <button onClick={() => { setLoading(true); load(); }}
            className="mx-auto flex h-11 items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-black hover:bg-white/90">
            {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Thử lại
          </button>
        </div>
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="min-h-screen bg-black p-6">
        <div className="mx-auto max-w-3xl space-y-4 pt-16">
          {[220, 96, 320].map(h => <div key={h} className="animate-pulse rounded-3xl bg-white/5" style={{ height: h }} />)}
        </div>
      </div>
    );
  }

  const verified = data.kyc_step === "completed" && !!data.profile;
  const p = data.profile;
  const txUrl = explorerTxUrl(data.tx_hash);
  const displayName = p?.full_name || [user?.lastName, user?.firstName].filter(Boolean).join(" ") || user?.email || user?.phone || "Người dùng";

  return (
    <div className="min-h-screen bg-black text-white">
      <header className="sticky top-0 z-10 border-b border-white/5 bg-black/80 py-3 pl-4 pr-16 backdrop-blur-sm sm:pl-6 lg:px-6">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <VNChainIcon size={22} />
            <span className="text-lg font-semibold tracking-tight">VNChain</span>
          </div>
          <UserMenu name={displayName} onEdit={() => setEditing(true)} onPrivacy={() => setPrivacyOpen(true)} onLogout={handleLogout}
            txUrl={verified ? txUrl : null}
            photoLabel={verified && data.kyc_status !== "rejected" ? (data.has_card_photo ? "Đổi ảnh thẻ" : "Thêm ảnh thẻ") : undefined}
            photoLockedUntil={data.card_photo_next_change_at ? new Date(data.card_photo_next_change_at).toLocaleDateString("vi-VN") : null} />
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        {verified && data.kyc_status === "rejected" ? (
          <motion.section {...fade()} className="space-y-3 rounded-3xl border border-red-500/30 bg-red-500/10 p-6 sm:p-8">
            <div className="flex items-start gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-red-500/15 text-red-400"><ShieldX size={22} /></span>
              <div className="space-y-1">
                <h1 className="text-xl font-semibold text-white">Hồ sơ định danh bị từ chối</h1>
                <p className="text-sm text-white/60">Sau khi kiểm tra, quản lý của VNChain đã từ chối hồ sơ của bạn nên thẻ định danh số không còn hiệu lực.</p>
              </div>
            </div>
            {data.review_note && (
              <p className="rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-white/80"><span className="text-white/40">Lý do: </span>{data.review_note}</p>
            )}
            <p className="text-xs text-white/40">Nếu bạn cho rằng đây là nhầm lẫn, vui lòng liên hệ bộ phận hỗ trợ của VNChain.</p>
          </motion.section>
        ) : verified ? (
          <>
            <motion.div {...fade()}>
              <VNChainIdCard data={{
                fullName: p!.full_name,
                cccdNumber: p!.cccd_number,
                dob: p!.dob,
                age: p!.age,
                gender: p!.gender,
                hometown: p!.hometown,
                address: p!.address,
                issuedAt: user?.createdAt ?? null,
                validUntil: p!.cccd_expiry,
                photo: cardPhoto,
              }} />
              {txUrl && (
                <a href={txUrl} target="_blank" rel="noopener noreferrer"
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 py-2.5 text-sm text-white/80 transition-colors hover:bg-white/5">
                  <ExternalLink size={15} className="text-white/50" /> Xem giao dịch định danh trên Sepolia (Etherscan)
                </a>
              )}
            </motion.div>
            {!data.has_card_photo && (
              <motion.a href="/kyc/photo" {...fade(0.05)}
                className="group flex items-center gap-4 rounded-2xl border border-[#1a6ef5]/30 bg-gradient-to-r from-[#1a6ef5]/15 to-transparent p-4 transition-colors hover:border-[#1a6ef5]/60">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#1a6ef5]/20 text-link-soft"><ImagePlus size={20} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white">Thêm ảnh thẻ cho thẻ định danh</p>
                  <p className="text-xs text-white/50">
                    {data.card_photo_source === "face"
                      ? "Thẻ đang tạm dùng ảnh lúc xác thực khuôn mặt. Thêm ảnh thẻ chính thức (sau đó mỗi năm đổi được 1 lần)."
                      : "Thẻ của bạn chưa có ảnh chân dung chính thức. Chỉ mất khoảng 1 phút."}
                  </p>
                </div>
                <ArrowRight size={18} className="shrink-0 text-white/40 transition-transform group-hover:translate-x-1" />
              </motion.a>
            )}
            <Stats data={data} />
            <Card title="Thông tin cá nhân (từ CCCD)" icon={Fingerprint} delay={0.12}>
              <dl className="divide-y divide-white/5">
                {[
                  { icon: User, label: "Họ và tên", value: p!.full_name },
                  { icon: CreditCard, label: "Số CCCD", value: maskId(p!.cccd_number, showId), mono: true, toggle: true },
                  { icon: Calendar, label: "Ngày sinh", value: p!.dob ? `${p!.dob}${p!.age != null ? ` (${p!.age} tuổi)` : ""}` : "" },
                  { icon: User, label: "Giới tính", value: p!.gender },
                  { icon: Flag, label: "Quốc tịch", value: p!.nationality },
                  { icon: MapPin, label: "Quê quán", value: p!.hometown },
                  { icon: Home, label: "Nơi thường trú", value: p!.address },
                  { icon: Calendar, label: "Có giá trị đến", value: p!.cccd_expiry },
                ].map(row => (
                  <div key={row.label} className="flex items-start gap-3 px-5 py-3">
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/5">
                      <row.icon size={13} className="text-white/40" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <dt className="text-xs text-white/40">{row.label}</dt>
                      <dd className={`flex items-center gap-1.5 text-sm font-medium text-white ${row.mono ? "font-mono" : ""}`}>
                        <span className="break-words">{row.value || "—"}</span>
                        {row.toggle && (
                          <button onClick={() => setShowId(v => !v)} aria-label={showId ? "Ẩn số CCCD" : "Hiện số CCCD"} className="text-white/40 hover:text-white/80">
                            {showId ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                        )}
                      </dd>
                    </div>
                  </div>
                ))}
              </dl>
            </Card>
            <Card title="Tài khoản" icon={User} delay={0.2} action={editButton(() => setEditing(true))}>
              <dl className="divide-y divide-white/5">
                {[
                  { icon: Mail, label: "Email", value: user?.email },
                  { icon: Phone, label: "Số điện thoại", value: user?.phone },
                  { icon: Calendar, label: "Ngày tạo", value: user?.createdAt ? new Date(user.createdAt).toLocaleDateString("vi-VN") : null },
                ].map(r => (
                  <div key={r.label} className="flex items-center justify-between gap-4 px-5 py-3">
                    <dt className="flex shrink-0 items-center gap-2 text-xs text-white/40"><r.icon size={12} /> {r.label}</dt>
                    <dd className="truncate text-right text-sm text-white">{r.value || "—"}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </>
        ) : (
          <>
            <KycProgress step={data.kyc_step} onCompleted={() => { setLoading(true); load(); }} />
            <Card title="Tài khoản" icon={User} delay={0.1} action={editButton(() => setEditing(true))}>
              <dl className="divide-y divide-white/5">
                {[
                  { icon: ScanFace, label: "Họ tên đăng ký", value: displayName },
                  { icon: Mail, label: "Email", value: user?.email },
                  { icon: Phone, label: "Số điện thoại", value: user?.phone },
                ].map(r => (
                  <div key={r.label} className="flex items-center justify-between gap-4 px-5 py-3">
                    <dt className="flex shrink-0 items-center gap-2 text-xs text-white/40"><r.icon size={12} /> {r.label}</dt>
                    <dd className="truncate text-right text-sm text-white">{r.value || "—"}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </>
        )}
      </main>

      <AnimatePresence>
        {privacyOpen && (
          <PrivacyModal verified={verified} onClose={() => setPrivacyOpen(false)}
            onWithdrawn={message => { setPrivacyOpen(false); setCardPhoto(null); setToast(message); setLoading(true); load(); }} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {editing && (
          <EditAccountModal
            email={user?.email ?? ""}
            phone={user?.phone ?? ""}
            address={verified ? p!.address : undefined}
            onClose={() => setEditing(false)}
            onSaved={message => { setEditing(false); setToast(message); load(); }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div role="status" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }}
            className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-emerald-500/30 bg-panel-ok px-4 py-3 text-sm text-emerald-300 shadow-2xl">
            <CheckCircle2 size={16} /> {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
