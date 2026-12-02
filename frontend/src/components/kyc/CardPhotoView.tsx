"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ArrowRight, Camera, CheckCircle2, Crop, Focus, ImagePlus, Loader2, Lock, RefreshCw,
  ScanFace, ShieldCheck, Sun, AlertTriangle, Upload, User, Users,
} from "lucide-react";
import VNChainIcon from "@/components/shared/VNChainIcon";
import VNChainIdCard, { type IdCardData } from "@/components/dashboard/VNChainIdCard";
import { authApi, kycApi, type CardPhotoMatch, type MatchLevel } from "@/services/api";
import { getErrorMessage } from "@/utils/error";

type Stage = "choose" | "checking" | "review" | "error" | "saving";

const MAX_SIDE = 1600;
const ACCEPT = "image/jpeg,image/png,image/webp";

const STEPS = ["Thông tin cơ bản", "Xác thực CCCD", "Xác nhận khuôn mặt", "Hoàn tất định danh số", "Thêm ảnh thẻ"];

const TIPS = [
  { icon: ScanFace, title: "Nhìn thẳng", text: "Mặt hướng thẳng vào máy ảnh, không nghiêng đầu" },
  { icon: User, title: "Thấy trọn đầu và vai", text: "Không chụp quá sát, không bị cắt tóc hay cằm" },
  { icon: Sun, title: "Đủ sáng", text: "Ánh sáng đều, không bị tối hay lóa" },
  { icon: Users, title: "Chỉ một người", text: "Không có người khác trong ảnh" },
  { icon: Focus, title: "Rõ nét", text: "Không mờ, không đeo kính râm hay khẩu trang" },
];

const CHECKS = [
  "Tìm khuôn mặt trong ảnh",
  "Kiểm tra độ nét, ánh sáng, góc mặt, bố cục",
  "So khớp với ảnh CCCD và khuôn mặt đã xác thực",
  "Căn thẳng và cắt ảnh chuẩn 3:4",
];

function MatchBar({ label, level }: { label: string; level: MatchLevel }) {
  const strong = level.decision === "MATCH";
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-white/60">{label}</span>
        <span className={strong ? "font-semibold text-emerald-300" : "font-semibold text-amber-200"}>
          {level.percent}% · {strong ? "khớp" : "tương đối khớp"}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
        <div className={`h-full rounded-full ${strong ? "bg-emerald-400" : "bg-amber-300"}`} style={{ width: `${level.percent}%` }} />
      </div>
    </div>
  );
}

/** Decodes the picked file (applying EXIF rotation) and re-encodes it as a JPEG of at most 1600 px. */
async function prepareImage(source: Blob): Promise<Blob> {
  const url = URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Không đọc được ảnh. Hãy chọn ảnh JPG, PNG hoặc WEBP."));
      i.src = url;
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Không xử lý được ảnh"))), "image/jpeg", 0.92));
  } finally {
    URL.revokeObjectURL(url);
  }
}

function StepRail() {
  return (
    <div className="space-y-2">
      <p className="mb-3 text-xs uppercase tracking-widest text-white/30">Tiến trình đăng ký</p>
      {STEPS.map((label, i) => {
        const done = i < STEPS.length - 1;
        return (
          <div key={label}>
            <motion.div className="flex items-center gap-2" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + i * 0.08 }}>
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${done ? "bg-emerald-500 text-white" : "bg-[#1a6ef5] text-white ring-4 ring-[#1a6ef5]/20"}`}>
                {done ? <CheckCircle2 size={12} /> : i + 1}
              </span>
              <span className={`text-sm font-medium ${done ? "text-emerald-400" : "text-white"}`}>{label}</span>
            </motion.div>
            {i < STEPS.length - 1 && <div className={`ml-3 mt-1 h-3 w-px ${i < STEPS.length - 2 ? "bg-emerald-500/20" : "bg-white/10"}`} />}
          </div>
        );
      })}
    </div>
  );
}

function Checklist({ progress, done }: { progress: number; done: boolean }) {
  return (
    <ul className="space-y-2.5">
      {CHECKS.map((label, i) => {
        const finished = done || i < progress;
        const active = !done && i === progress;
        return (
          <li key={label} className="flex items-center gap-3 text-sm">
            <span className={`flex h-5 w-5 items-center justify-center rounded-full ${finished ? "bg-emerald-500/15 text-emerald-400" : active ? "text-[#6ea2ff]" : "text-white/20"}`}>
              {finished ? <CheckCircle2 size={15} /> : active ? <Loader2 size={15} className="animate-spin" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
            </span>
            <span className={finished ? "text-white/80" : active ? "text-white" : "text-white/30"}>{label}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function CardPhotoView() {
  const [card, setCard] = useState<Omit<IdCardData, "photo"> | null>(null);
  const [replacing, setReplacing] = useState(false);
  /** Set when the card photo was changed less than a year ago: date it can be changed again. */
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [currentPhoto, setCurrentPhoto] = useState<string | null>(null);
  /** The face data was erased: there is nothing left to check a new photo against. */
  const [notAllowed, setNotAllowed] = useState(false);
  const [faceScan, setFaceScan] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("choose");
  const [original, setOriginal] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [match, setMatch] = useState<CardPhotoMatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      if (!localStorage.getItem("access_token")) { window.location.href = "/"; return; }
      setFaceScan(localStorage.getItem("kyc_avatar"));
    } catch {}
    Promise.all([authApi.me(), kycApi.profile()])
      .then(([u, k]) => {
        const p = k.data.profile;
        if (k.data.kyc_step !== "completed" || !p) { window.location.href = "/dashboard"; return; }
        setReplacing(!!k.data.has_card_photo);
        if (k.data.card_photo_allowed === false) setNotAllowed(true);
        if (k.data.card_photo_next_change_at) {
          setLockedUntil(new Date(k.data.card_photo_next_change_at).toLocaleDateString("vi-VN"));
          kycApi.cardPhoto().then(r => setCurrentPhoto(URL.createObjectURL(r.data))).catch(() => {});
        }
        setCard({
          fullName: p.full_name, cccdNumber: p.cccd_number, dob: p.dob, age: p.age, gender: p.gender,
          hometown: p.hometown, address: p.address, issuedAt: u.data.createdAt ?? null, validUntil: p.cccd_expiry,
        });
      })
      .catch(() => { window.location.href = "/"; });
  }, []);

  // Release the object URL of the previous original when it changes.
  useEffect(() => () => { if (original?.startsWith("blob:")) URL.revokeObjectURL(original); }, [original]);

  // Lights up the checklist while the server works; the real result decides the outcome.
  useEffect(() => {
    if (stage !== "checking") return;
    setProgress(0);
    const t = setInterval(() => setProgress(p => Math.min(p + 1, CHECKS.length - 1)), 700);
    return () => clearInterval(t);
  }, [stage]);

  const check = useCallback(async (source: Blob) => {
    setError(null);
    setPreview(null);
    try {
      const blob = await prepareImage(source);
      setOriginal(URL.createObjectURL(blob));
      setStage("checking");
      const { data } = await kycApi.uploadCardPhoto(blob);
      setPreview(data.preview);
      setMatch(data.match ?? null);
      setStage("review");
    } catch (err) {
      setError(getErrorMessage(err, "Không kiểm tra được ảnh. Vui lòng thử lại."));
      setStage("error");
    }
  }, []);

  const onFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    if (!ACCEPT.split(",").includes(f.type)) {
      setError("Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP.");
      setStage("error");
      return;
    }
    if (f.size > 15 * 1024 * 1024) {
      setError("Ảnh quá lớn (tối đa 15MB).");
      setStage("error");
      return;
    }
    check(f);
  };

  const useFaceScan = async () => {
    if (!faceScan) return;
    check(await (await fetch(faceScan)).blob());
  };

  const confirm = async () => {
    setStage("saving");
    try {
      await kycApi.confirmCardPhoto();
      window.location.href = "/dashboard";
    } catch (err) {
      setError(getErrorMessage(err, "Không lưu được ảnh thẻ"));
      setStage("error");
    }
  };

  const reset = () => {
    setStage("choose");
    setPreview(null);
    setOriginal(null);
    setError(null);
  };

  const pickers = (
    <>
      <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" onChange={e => { onFiles(e.target.files); e.target.value = ""; }} />
      <input ref={cameraInput} type="file" accept="image/*" capture="user" className="hidden" onChange={e => { onFiles(e.target.files); e.target.value = ""; }} />
    </>
  );

  return (
    <main className="flex min-h-screen w-full bg-black p-2 selection:bg-white/30 lg:h-screen lg:p-4">
      {pickers}

      {/* Left */}
      <div className="relative hidden h-full w-[42%] flex-col justify-end overflow-hidden rounded-3xl bg-[#0a0a0a] px-12 pb-24 shadow-2xl lg:flex">
        <div className="absolute inset-0 opacity-10" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,0.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.05) 1px,transparent 1px)", backgroundSize: "40px 40px" }} />
        <div className="absolute left-1/2 top-1/3 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#1a6ef5]/15 blur-3xl" />
        <motion.div className="relative z-10 mx-auto w-full max-w-xs space-y-8" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          <div className="flex items-center gap-2"><VNChainIcon size={22} /><span className="text-xl font-semibold tracking-tight text-white">VNChain</span></div>
          <StepRail />
          <div className="flex gap-3 rounded-2xl border border-white/10 bg-white/5 p-4">
            <Lock size={16} className="mt-0.5 shrink-0 text-[#6ea2ff]" />
            <p className="text-xs leading-relaxed text-white/50">
              Ảnh thẻ được đối chiếu với ảnh chân dung trên CCCD và khuôn mặt bạn đã xác thực, rồi mã hoá trước khi lưu.
            </p>
          </div>
        </motion.div>
      </div>

      {/* Right */}
      <div className="flex flex-1 flex-col items-center overflow-y-auto px-4 py-10 sm:px-10 lg:px-14 lg:py-10">
        <div className="w-full max-w-xl space-y-6">
          <div className="flex items-center gap-2 lg:hidden"><VNChainIcon size={20} /><span className="text-lg font-semibold text-white">VNChain</span></div>

          <motion.header initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1a6ef5]/30 bg-[#1a6ef5]/10 px-3 py-1 text-xs font-medium text-[#8db6ff]">
              <ImagePlus size={12} /> {replacing ? "Đổi ảnh thẻ" : "Bước cuối · Ảnh thẻ"}
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              {replacing ? "Cập nhật ảnh trên thẻ định danh" : "Thêm ảnh cho thẻ định danh số"}
            </h1>
            <p className={`text-sm leading-relaxed text-white/50 ${lockedUntil ? "hidden" : ""}`}>
              Chọn một ảnh chân dung rõ mặt, thấy trọn đầu và vai. Hệ thống kiểm tra ảnh có đúng là bạn (so với ảnh trên CCCD và khuôn mặt bạn đã xác thực), tự căn thẳng và cắt theo tỉ lệ ảnh thẻ 3:4, sau đó bạn xem lại trước khi xác nhận.
              Sau khi xác nhận, ảnh thẻ chỉ đổi được <b className="text-white/80">1 lần mỗi năm</b>.
            </p>
          </motion.header>

          {notAllowed && (
            <div className="flex items-start gap-4 rounded-3xl border border-white/10 bg-white/[0.04] p-5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white/70"><Lock size={20} /></span>
              <div className="space-y-1.5">
                <p className="text-base font-semibold text-white">Không thể thêm ảnh thẻ</p>
                <p className="text-sm leading-relaxed text-white/60">Dữ liệu khuôn mặt của bạn đã được xoá theo yêu cầu, nên hệ thống không còn ảnh để đối chiếu ảnh thẻ mới. Thẻ định danh vẫn có hiệu lực và hiển thị chữ viết tắt họ tên.</p>
              </div>
            </div>
          )}

          {!notAllowed && lockedUntil && (
            <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
              <div className="flex items-start gap-4 rounded-3xl border border-amber-400/25 bg-amber-400/[0.07] p-5">
                {currentPhoto
                  ? <img src={currentPhoto} alt="Ảnh thẻ hiện tại" className="h-28 w-20 shrink-0 rounded-xl border border-white/10 object-cover" />
                  : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300"><Lock size={20} /></span>}
                <div className="space-y-1.5">
                  <p className="text-base font-semibold text-white">Chưa thể đổi ảnh thẻ</p>
                  <p className="text-sm leading-relaxed text-white/60">
                    Ảnh trên thẻ định danh chỉ được đổi <b className="text-white">1 lần mỗi năm</b> để thẻ luôn nhận diện ổn định.
                    Bạn có thể đổi lại từ ngày <b className="text-amber-200">{lockedUntil}</b>.
                  </p>
                </div>
              </div>
              {card && <VNChainIdCard data={{ ...card, photo: currentPhoto }} previewOnly />}
            </motion.section>
          )}

          <AnimatePresence mode="wait">
            {!lockedUntil && !notAllowed && stage === "choose" && (
              <motion.section key="choose" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="space-y-5">
                <div
                  onDragOver={e => { e.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={e => { e.preventDefault(); setDragging(false); onFiles(e.dataTransfer.files); }}
                  onClick={() => fileInput.current?.click()}
                  role="button" tabIndex={0} onKeyDown={e => (e.key === "Enter" || e.key === " ") && fileInput.current?.click()}
                  className={`group relative flex cursor-pointer flex-col items-center gap-4 rounded-3xl border-2 border-dashed px-6 py-10 text-center transition-all ${dragging ? "border-[#1a6ef5] bg-[#1a6ef5]/10" : "border-white/10 bg-[#0f0f0f] hover:border-white/25 hover:bg-white/[0.03]"}`}>
                  <div className="relative">
                    <div className="flex h-24 w-[72px] items-center justify-center rounded-xl border border-white/15 bg-white/5">
                      <User size={34} className="text-white/30" />
                    </div>
                    <span className="absolute -bottom-2 -right-3 flex h-9 w-9 items-center justify-center rounded-full border-4 border-[#0f0f0f] bg-[#1a6ef5] text-white transition-transform group-hover:scale-110">
                      <Upload size={15} />
                    </span>
                  </div>
                  <div>
                    <p className="text-base font-semibold text-white">Kéo thả ảnh vào đây</p>
                    <p className="mt-1 text-sm text-white/40">hoặc bấm để chọn ảnh · JPG, PNG, WEBP · tối đa 15MB</p>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <button onClick={() => cameraInput.current?.click()}
                    className="flex h-12 items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0f0f0f] text-sm font-medium text-white/80 transition-colors hover:bg-white/5">
                    <Camera size={16} /> Chụp ảnh mới
                  </button>
                  {faceScan ? (
                    <button onClick={useFaceScan}
                      className="flex h-12 items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0f0f0f] text-sm font-medium text-white/80 transition-colors hover:bg-white/5">
                      <img src={faceScan} alt="" className="h-7 w-7 rounded-full object-cover" /> Dùng ảnh lúc quét khuôn mặt
                    </button>
                  ) : (
                    <button onClick={() => fileInput.current?.click()}
                      className="flex h-12 items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0f0f0f] text-sm font-medium text-white/80 transition-colors hover:bg-white/5">
                      <ImagePlus size={16} /> Chọn từ thư viện
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {TIPS.map(t => (
                    <div key={t.title} className="flex gap-3 rounded-2xl border border-white/5 bg-[#0f0f0f] p-3.5 [&:last-child:nth-child(odd)]:col-span-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400"><t.icon size={15} /></span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white">{t.title}</p>
                        <p className="text-xs leading-relaxed text-white/40">{t.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </motion.section>
            )}

            {stage === "checking" && (
              <motion.section key="checking" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                className="flex flex-col items-center gap-6 rounded-3xl border border-white/5 bg-[#0f0f0f] p-6 sm:flex-row sm:items-center">
                <div className="relative h-48 w-36 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-white/5">
                  {original && <img src={original} alt="Ảnh đang kiểm tra" className="h-full w-full object-cover" />}
                  <motion.div className="absolute inset-x-0 h-16 bg-gradient-to-b from-transparent via-[#1a6ef5]/40 to-transparent"
                    animate={{ top: ["-20%", "100%"] }} transition={{ duration: 1.6, repeat: Infinity, ease: "linear" }} />
                  <div className="absolute inset-3 rounded-xl border border-[#6ea2ff]/50" />
                </div>
                <div className="w-full space-y-4">
                  <p className="text-base font-semibold text-white">Đang kiểm tra ảnh...</p>
                  <Checklist progress={progress} done={false} />
                </div>
              </motion.section>
            )}

            {(stage === "review" || stage === "saving") && preview && card && (
              <motion.section key="review" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="space-y-5">
                <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3">
                  <ShieldCheck size={18} className="shrink-0 text-emerald-400" />
                  <p className="text-sm text-emerald-200">Ảnh hợp lệ và khớp với khuôn mặt của bạn.</p>
                </div>

                {(match?.cccd || match?.face) && (
                  <div className="space-y-3 rounded-2xl border border-white/5 bg-[#0f0f0f] p-4">
                    <p className="text-xs uppercase tracking-widest text-white/30">Mức trùng khớp</p>
                    {match.cccd && <MatchBar label="Với ảnh chân dung trên CCCD" level={match.cccd} />}
                    {match.face && <MatchBar label="Với khuôn mặt bạn đã xác thực" level={match.face} />}
                    <p className="text-[11px] leading-relaxed text-white/30">Dưới 50% là không cùng người, từ 75% trở lên là khớp rõ ràng.</p>
                  </div>
                )}

                <div className="grid grid-cols-[auto_1fr] items-center gap-4 rounded-3xl border border-white/5 bg-[#0f0f0f] p-4">
                  <img src={preview} alt="Ảnh thẻ đã cắt" className="h-32 w-24 rounded-xl border border-white/10 object-cover" />
                  <div className="space-y-2">
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-white"><Crop size={14} className="text-[#6ea2ff]" /> Ảnh thẻ 3:4</p>
                    <Checklist progress={CHECKS.length} done />
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs uppercase tracking-widest text-white/30">Xem trước thẻ định danh</p>
                  <VNChainIdCard data={{ ...card, photo: preview }} previewOnly />
                </div>

                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                  <button onClick={confirm} disabled={stage === "saving"}
                    className="flex h-12 items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98] disabled:opacity-60">
                    {stage === "saving" ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                    {stage === "saving" ? "Đang lưu..." : "Xác nhận và vào trang cá nhân"}
                  </button>
                  <button onClick={reset} disabled={stage === "saving"}
                    className="flex h-12 items-center justify-center gap-2 rounded-xl border border-white/10 px-5 text-sm font-medium text-white/70 transition-colors hover:bg-white/5 disabled:opacity-60">
                    <RefreshCw size={15} /> Chọn ảnh khác
                  </button>
                </div>
              </motion.section>
            )}

            {stage === "error" && (
              <motion.section key="error" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                className="space-y-5 rounded-3xl border border-red-500/20 bg-red-500/[0.06] p-6">
                <div className="flex items-start gap-4">
                  {original
                    ? <img src={original} alt="Ảnh chưa đạt" className="h-28 w-20 shrink-0 rounded-xl border border-white/10 object-cover opacity-80" />
                    : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-400"><AlertTriangle size={20} /></span>}
                  <div className="space-y-1">
                    <p className="text-base font-semibold text-white">Ảnh chưa đạt yêu cầu</p>
                    <p className="text-sm leading-relaxed text-red-200/90">{error}</p>
                  </div>
                </div>
                <button onClick={reset}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98]">
                  <RefreshCw size={15} /> Chọn ảnh khác
                </button>
              </motion.section>
            )}
          </AnimatePresence>

          {stage !== "saving" && (
            <a href="/dashboard" className="flex items-center justify-center gap-1.5 text-sm text-white/40 transition-colors hover:text-white/70">
              {replacing ? "Quay lại trang cá nhân" : "Để sau, vào trang cá nhân"} <ArrowRight size={14} />
            </a>
          )}
        </div>
      </div>
    </main>
  );
}
