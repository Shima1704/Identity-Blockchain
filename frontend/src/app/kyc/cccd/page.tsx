"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { TestDeployBanner } from "@/components/shared/TestDeployBanner";
import { ConsentGate } from "@/components/kyc/ConsentGate";
import { AiStatusBanner, useAiStatus } from "@/components/kyc/AiStatusBanner";
import { kycApi, CCCDData as APICCCDData } from "@/services/api";
import { motion, AnimatePresence } from "motion/react";
import Webcam from "react-webcam";
import {
  Upload,
  Camera,
  CheckCircle2,
  XCircle,
  RotateCcw,
  ArrowRight,
  Loader2,
  CreditCard,
  FlipHorizontal,
  ImagePlus,
  X,
  AlertCircle,
  PencilLine,
  Lock,
} from "lucide-react";
import { CCCD_FIELDS, LOCKED_FIELDS, OCR_FIELD_LABELS, isLocked, toForm, validateField, type CCCDField, type CCCDForm } from "@/utils/cccdFields";
import { getErrorMessage } from "@/utils/error";
import VNChainIcon from "@/components/shared/VNChainIcon";
import { cameraConstraints, cameraErrorCode, describeCameraError, MAX_CAMERA_ATTEMPT, shouldRetryCamera } from "@/utils/camera";
import { checkImageLight, measureLight, LIGHT_MESSAGES, type LightIssue } from "@/utils/imageQuality";

/* ─────────────────────────────────────────
   Kiểu dữ liệu
───────────────────────────────────────── */
type Side = "front" | "back";
type CardStage = "idle" | "camera" | "uploading" | "analyzing" | "done" | "error";

interface CardState {
  stage: CardStage;
  preview: string | null;
  error: string | null;
}

/* ─────────────────────────────────────────
   Form xem lại: người dùng kiểm tra từng trường OCR và sửa chỗ đọc sai
───────────────────────────────────────── */
function ReviewForm({ ocr, form, onChange }: {
  ocr: APICCCDData;
  form: CCCDForm;
  onChange: (field: CCCDField, value: string) => void;
}) {
  const inputClass = (error: string | null) =>
    `w-full rounded-lg bg-black border px-3 py-2 text-sm text-white placeholder-white/20 outline-none transition-colors focus:border-white/40 ${error ? "border-red-500/60" : "border-white/10"}`;

  return (
    <div className="divide-y divide-white/5">
      {CCCD_FIELDS.map(field => {
        const original = (ocr[field] ?? "").trim();
        const edited = form[field].trim() !== original;
        const error = validateField(field, form[field]);
        const multiline = field === "address" || field === "hometown";
        const locked = isLocked(field, ocr[field]);
        if (locked) {
          return (
            <div key={field} className="px-5 py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-white/50">{OCR_FIELD_LABELS[field]}</span>
                <span className="flex items-center gap-1 text-[10px] text-white/30"><Lock size={10} /> Theo thẻ CCCD</span>
              </div>
              <p className={`rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2 text-sm text-white/80 ${field === "cccd_number" ? "font-mono tracking-wider" : ""}`}>{original}</p>
              {error && <p className="text-[11px] text-red-400">{error}</p>}
            </div>
          );
        }
        return (
          <div key={field} className="px-5 py-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`f-${field}`} className="text-xs text-white/50">{OCR_FIELD_LABELS[field]}{LOCKED_FIELDS.includes(field) && <span className="ml-1 text-amber-400/80">· máy chưa đọc được, hãy nhập theo thẻ</span>}</label>
              {edited && (
                <div className="flex items-center gap-2">
                  <span className="flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400">
                    <PencilLine size={10} /> Đã sửa
                  </span>
                  <button type="button" onClick={() => onChange(field, original)} className="text-[10px] text-white/40 underline hover:text-white/70">
                    Khôi phục
                  </button>
                </div>
              )}
            </div>

            {field === "gender" ? (
              <div className="grid grid-cols-2 gap-2">
                {["Nam", "Nữ"].map(g => (
                  <button key={g} type="button" onClick={() => onChange(field, g)}
                    className={`rounded-lg border py-2 text-sm transition-colors ${form.gender === g ? "border-white bg-white text-black font-semibold" : "border-white/10 bg-black text-white/60 hover:bg-white/5"}`}>
                    {g}
                  </button>
                ))}
              </div>
            ) : multiline ? (
              <textarea id={`f-${field}`} rows={2} value={form[field]} onChange={e => onChange(field, e.target.value)}
                className={`${inputClass(error)} resize-none`} />
            ) : (
              <input id={`f-${field}`} value={form[field]} onChange={e => onChange(field, e.target.value)}
                inputMode={field === "full_name" ? "text" : "numeric"}
                maxLength={field === "cccd_number" ? 12 : field === "dob" || field === "expiry" ? 10 : 100}
                placeholder={field === "dob" || field === "expiry" ? "dd/mm/yyyy" : undefined}
                className={`${inputClass(error)} ${field === "full_name" ? "uppercase" : ""} ${field === "cccd_number" ? "font-mono tracking-wider" : ""}`} />
            )}

            {error && <p className="text-[11px] text-red-400">{error}</p>}
            {edited && original && <p className="text-[11px] text-white/30">OCR đọc được: <span className="text-white/50">{original}</span></p>}
          </div>
        );
      })}
    </div>
  );
}

/* ─────────────────────────────────────────
   Nhãn bước (dùng chung)
───────────────────────────────────────── */
function StepBadge({ number, label, active, done }: { number: number; label: string; active: boolean; done: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-all ${done ? "bg-emerald-500 text-white" : active ? "bg-white text-black" : "bg-white/10 text-white/40"}`}>
        {done ? <CheckCircle2 size={12} /> : number}
      </span>
      <span className={`text-sm transition-colors ${done ? "text-emerald-400" : active ? "text-white font-medium" : "text-white/30"}`}>{label}</span>
    </div>
  );
}

/* ─────────────────────────────────────────
   Khung tải lên/chụp thẻ
───────────────────────────────────────── */
function CCCDCard({
  side,
  state,
  onUpload,
  onCapture,
  onRetake,
}: {
  side: Side;
  state: CardState;
  onUpload: (file: File) => void;
  onCapture: () => void;
  onRetake: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const isFront = side === "front";

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onUpload(file);
    e.target.value = "";
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FlipHorizontal size={14} className={isFront ? "text-blue-400" : "text-purple-400"} />
          <span className="text-sm font-medium text-white">
            {isFront ? "Mặt trước" : "Mặt sau"} CCCD
          </span>
        </div>
        {state.stage === "done" && (
          <button onClick={onRetake} className="flex items-center gap-1 text-xs text-white/40 hover:text-white/70 transition-colors">
            <RotateCcw size={11} /> Chụp lại
          </button>
        )}
      </div>

      {/* Khung */}
      <div
        className={`relative rounded-2xl overflow-hidden transition-all border ${
          state.stage === "done"
            ? "border-emerald-500/30 bg-emerald-500/5"
            : state.stage === "error"
            ? "border-red-500/30 bg-red-500/5"
            : "border-white/10 bg-panel-3"
        }`}
        style={{ aspectRatio: "16/10" }}
      >
        <AnimatePresence mode="wait">

          {/* Chờ — chọn cách */}
          {state.stage === "idle" && (
            <motion.div
              key="idle"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-4"
            >
              {/* Hình minh hoạ viền thẻ */}
              <div className={`w-24 h-14 rounded-lg border-2 flex items-center justify-center ${isFront ? "border-blue-400/30" : "border-purple-400/30"}`}>
                <CreditCard size={20} className={isFront ? "text-blue-400/50" : "text-purple-400/50"} />
              </div>
              <p className="text-xs text-white/30 text-center">
                {isFront ? "Mặt có ảnh & số CCCD" : "Mặt có mã vạch & thông tin"}
              </p>
              <div className="flex gap-2 w-full">
                <button
                  onClick={() => onCapture()}
                  className="flex-1 flex items-center justify-center gap-1.5 h-9 rounded-xl border border-white/10 bg-black text-white/70 text-xs font-medium hover:bg-white/5 transition-all"
                >
                  <Camera size={13} /> Chụp ảnh
                </button>
                <button
                  onClick={() => fileRef.current?.click()}
                  className="flex-1 flex items-center justify-center gap-1.5 h-9 rounded-xl border border-white/10 bg-black text-white/70 text-xs font-medium hover:bg-white/5 transition-all"
                >
                  <ImagePlus size={13} /> Tải lên
                </button>
              </div>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png" className="hidden" onChange={handleFile} />
            </motion.div>
          )}

          {/* Đang tải lên */}
          {(state.stage === "uploading" || state.stage === "analyzing") && (
            <motion.div
              key="loading"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 flex flex-col items-center justify-center gap-3"
            >
              <Loader2 size={28} className="text-white/40 animate-spin" />
              <p className="text-xs text-white/40">
                {state.stage === "uploading" ? "Đang tải ảnh..." : "Đang nhận dạng OCR..."}
              </p>
            </motion.div>
          )}

          {/* Xong — xem trước */}
          {state.stage === "done" && state.preview && (
            <motion.div
              key="done"
              initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={state.preview} alt="CCCD" className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-black/20" />
              <div className="absolute top-3 right-3 flex items-center gap-1.5 rounded-full bg-emerald-500/90 backdrop-blur-sm px-3 py-1.5">
                <CheckCircle2 size={12} className="text-white" />
                <span className="text-xs font-medium text-white">Đã nhận dạng</span>
              </div>
            </motion.div>
          )}

          {/* Lỗi */}
          {state.stage === "error" && (
            <motion.div
              key="error"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4"
            >
              <XCircle size={28} className="text-red-400" />
              <p className="text-xs text-red-400 text-center">{state.error}</p>
              <button
                onClick={onRetake}
                className="flex items-center gap-1.5 h-8 px-4 rounded-xl border border-white/10 bg-black text-white/70 text-xs font-medium hover:bg-white/5 transition-all"
              >
                <RotateCcw size={12} /> Thử lại
              </button>
            </motion.div>
          )}

        </AnimatePresence>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────
   Cửa sổ camera
───────────────────────────────────────── */

/** Khung hướng dẫn: rộng 80%, cao 60% vùng camera hiển thị, ở giữa (khớp với lớp w-4/5 h-3/5 bên dưới). */
const GUIDE = { w: 0.8, h: 0.6 };
/** Lấy rộng hơn khung một chút để giữ đủ mép thẻ khi người dùng đặt thẻ hơi lệch. */
const GUIDE_MARGIN = 0.08;

/**
 * Cắt vùng khung hướng dẫn từ khung hình gốc của camera. Video hiển thị kiểu object-cover nên
 * phải quy đổi từ toạ độ trên màn hình sang toạ độ của khung hình gốc.
 */
function cropToGuide(video: HTMLVideoElement): string | null {
  const vw = video.videoWidth, vh = video.videoHeight;
  const dw = video.clientWidth || vw, dh = video.clientHeight || vh;
  const scale = Math.max(dw / vw, dh / vh);              // object-cover: phóng sao cho phủ kín khung
  const offX = (vw * scale - dw) / 2, offY = (vh * scale - dh) / 2;
  const gw = dw * Math.min(1, GUIDE.w + 2 * GUIDE_MARGIN), gh = dh * Math.min(1, GUIDE.h + 2 * GUIDE_MARGIN);
  const gx = (dw - gw) / 2, gy = (dh - gh) / 2;
  const sx = Math.max(0, (gx + offX) / scale), sy = Math.max(0, (gy + offY) / scale);
  const sw = Math.min(vw - sx, gw / scale), sh = Math.min(vh - sy, gh / scale);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw);
  canvas.height = Math.round(sh);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.92);
}
function CameraModal({
  side,
  onCapture,
  onClose,
}: {
  side: Side;
  onCapture: (img: string) => void;
  onClose: () => void;
}) {
  const webcamRef = useRef<Webcam>(null);
  const [ready, setReady] = useState(false);
  const [light, setLight] = useState<LightIssue>(null);
  const [attempt, setAttempt] = useState(0);
  const [camError, setCamError] = useState<{ message: string; code: string } | null>(null);

  // Không mở được camera: thử cấu hình đơn giản hơn trước, chỉ báo lỗi khi đã hết cách.
  const onCameraError = useCallback((err: string | DOMException) => {
    if (shouldRetryCamera(err) && attempt < MAX_CAMERA_ATTEMPT) { setAttempt(a => a + 1); return; }
    setCamError({ message: describeCameraError(err), code: cameraErrorCode(err) });
  }, [attempt]);

  // Đo độ sáng khung hình camera liên tục; quá tối / cháy sáng thì khoá nút chụp và hướng dẫn người dùng.
  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => {
      const video = webcamRef.current?.video;
      if (!video || video.readyState < 2) return;
      setLight(measureLight(video, video.videoWidth, video.videoHeight)?.issue ?? null);
    }, 400);
    return () => clearInterval(timer);
  }, [ready]);

  // Chụp ở độ phân giải gốc của camera rồi cắt đúng vùng khung hướng dẫn (getScreenshot() mặc định
  // chỉ lấy theo kích thước hiển thị trên màn hình, ~400px trên điện thoại: thẻ trong ảnh quá nhỏ để đọc).
  const shoot = useCallback(() => {
    const video = webcamRef.current?.video;
    if (!video || !video.videoWidth) return;
    const img = cropToGuide(video);
    if (img) onCapture(img);
  }, [onCapture]);

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        className="w-full max-w-md rounded-3xl bg-panel-2 border border-white/10 overflow-hidden"
        initial={{ scale: 0.95, y: 10 }} animate={{ scale: 1, y: 0 }}
      >
        {/* Tiêu đề */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div>
            <p className="text-sm font-medium text-white">
              Chụp {side === "front" ? "mặt trước" : "mặt sau"} CCCD
            </p>
            <p className="text-xs text-white/40 mt-0.5">
              Đặt CCCD vừa khít trong khung, đủ sáng, không bị loá
            </p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center hover:bg-white/20 transition-colors">
            <X size={14} className="text-white" />
          </button>
        </div>

        {/* Camera */}
        <div className="theme-locked relative bg-black" style={{ aspectRatio: "4/3" }}>
          {!camError && (
            <Webcam
              key={attempt}
              ref={webcamRef}
              audio={false}
              screenshotFormat="image/jpeg"
              videoConstraints={cameraConstraints("environment", attempt, 1920, 1440) as MediaTrackConstraints}
              onUserMedia={() => setReady(true)}
              onUserMediaError={onCameraError}
              className="w-full h-full object-cover"
            />
          )}
          {/* Khung hướng dẫn đặt thẻ */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="border-2 border-white/60 rounded-xl w-4/5 h-3/5 flex items-center justify-center relative">
              {/* Chấm ở các góc */}
              {["tl","tr","bl","br"].map(c => (
                <span key={c} className={`absolute w-4 h-4 border-white ${c==="tl"?"top-0 left-0 border-t-2 border-l-2 rounded-tl":c==="tr"?"top-0 right-0 border-t-2 border-r-2 rounded-tr":c==="bl"?"bottom-0 left-0 border-b-2 border-l-2 rounded-bl":"bottom-0 right-0 border-b-2 border-r-2 rounded-br"}`} />
              ))}
              <span className="text-white/30 text-xs">Căn CCCD vào đây</span>
            </div>
          </div>
          {ready && light && (
            <div className="absolute inset-x-3 bottom-3 flex items-start gap-2 rounded-xl bg-amber-500/90 px-3 py-2 text-xs font-medium text-black">
              <AlertCircle size={14} className="mt-px shrink-0" />
              <span>{LIGHT_MESSAGES[light]}</span>
            </div>
          )}
          {!ready && !camError && (
            <div className="absolute inset-0 flex items-center justify-center bg-black">
              <Loader2 size={28} className="text-white/40 animate-spin" />
            </div>
          )}
          {camError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black px-5">
              <XCircle size={32} className="text-red-400" />
              <p className="text-white/70 text-xs text-center leading-relaxed">{camError.message}</p>
              <button onClick={() => { setCamError(null); setReady(false); setAttempt(0); }}
                className="flex items-center gap-1.5 h-8 px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-white/90">
                <RotateCcw size={12} /> Thử lại
              </button>
              <p className="text-[10px] text-white/30">Mã lỗi: {camError.code} · Bạn vẫn có thể đóng cửa sổ này và chọn &quot;Tải lên&quot;.</p>
            </div>
          )}
        </div>

        {/* Nút chụp */}
        <div className="p-5">
          <button
            onClick={shoot}
            disabled={!ready || !!light}
            className="w-full h-12 rounded-xl bg-white text-black font-semibold text-sm hover:bg-white/90 active:scale-[0.98] transition-all disabled:opacity-40 flex items-center justify-center gap-2"
          >
            <Camera size={16} /> {light === "too_dark" ? "Quá tối – chưa thể chụp" : light ? "Quá chói – chưa thể chụp" : "Chụp ảnh"}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

/* ─────────────────────────────────────────
   Trang chính
───────────────────────────────────────── */

export default function CCCDPage() {
  const [front, setFront] = useState<CardState>({ stage: "idle", preview: null, error: null });
  const [back, setBack]   = useState<CardState>({ stage: "idle", preview: null, error: null });
  const [cameraOpen, setCameraOpen] = useState<Side | null>(null);
  const aiStatus = useAiStatus();
  const [ocr, setOcr]               = useState<APICCCDData | null>(null);
  const [form, setForm]             = useState<CCCDForm | null>(null);
  const [apiWarning, setApiWarning] = useState<string | null>(null);
  const [backNote, setBackNote]     = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const bothDone = front.stage === "done" && back.stage === "done";
  const formValid = !!form && CCCD_FIELDS.every(f => validateField(f, form[f]) === null);
  const editedCount = ocr && form ? CCCD_FIELDS.filter(f => form[f].trim() !== (ocr[f] ?? "").trim()).length : 0;

  const updateField = (field: CCCDField, value: string) => {
    setConfirmError(null);
    setForm(f => f && { ...f, [field]: field === "full_name" ? value.toUpperCase() : value });
  };

  /* ── Gọi OCR thật cho mặt trước; mặt sau chỉ xem trước ── */
  const processImage = async (side: Side, dataUrl: string, file?: File) => {
    const set = side === "front" ? setFront : setBack;
    set({ stage: "uploading", preview: dataUrl, error: null });

    // Ảnh quá tối / cháy sáng: báo chụp lại ngay, không gửi lên máy chủ.
    const lightError = await checkImageLight(dataUrl);
    if (lightError) {
      set({ stage: "error", preview: dataUrl, error: lightError });
      return;
    }

    if (side === "back") {
      // Mặt sau: thẻ Căn cước mẫu 2024 in nơi cư trú, nơi đăng ký khai sinh, ngày hết hạn ở đây.
      if (front.stage !== "done" || !ocr) {
        set({ stage: "error", preview: dataUrl, error: "Vui lòng chụp mặt trước CCCD trước, sau đó chụp mặt sau." });
        return;
      }
      set(s => ({ ...s, stage: "analyzing" }));
      try {
        if (!file) throw new Error("File not available");
        const resp = await kycApi.scanCCCDBack(file);
        const d = resp.data.data;
        setOcr(d);
        setForm(toForm(d));
        setBackNote(null);
        if (resp.data.warning) setApiWarning(resp.data.warning);
        set(s => ({ ...s, stage: "done" }));
      } catch (err) {
        const msg = getErrorMessage(err, "Không đọc được mặt sau CCCD");
        if (/không khớp|mặt trước/i.test(msg)) {
          set({ stage: "error", preview: dataUrl, error: msg });
        } else {
          // Không đọc được chữ mặt sau thì vẫn cho tiếp tục: các trường còn thiếu sẽ tự nhập và được duyệt.
          setBackNote(`${msg} Bạn có thể chụp lại, hoặc tự nhập các thông tin còn thiếu ở bước xác nhận.`);
          set(s => ({ ...s, stage: "done" }));
        }
      }
      return;
    }

    // Mặt trước: gọi API OCR thật
    set(s => ({ ...s, stage: "analyzing" }));
    try {
      if (!file) throw new Error("File not available");
      const resp = await kycApi.scanCCCD(file);
      const d    = resp.data.data;
      setOcr(d);
      setForm(toForm(d));
      setApiWarning(resp.data.warning ?? null);
      set(s => ({ ...s, stage: "done" }));
    } catch (err: any) {
      const raw = err?.response?.data?.message || err?.response?.data?.error || err?.message || "OCR thất bại";
      const msg = Array.isArray(raw) ? raw[0] : typeof raw === "object" ? JSON.stringify(raw) : String(raw);
      set({ stage: "error", preview: dataUrl, error: msg });
    }
  };

  const handleUpload = (side: Side) => async (file: File) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const dataUrl = e.target?.result as string;
      await processImage(side, dataUrl, file);
    };
    reader.readAsDataURL(file);
  };

  const handleCapture = (img: string) => {
    if (!cameraOpen) return;
    // Chuyển base64 thành File
    const byteStr = atob(img.split(",")[1]);
    const arr = new Uint8Array(byteStr.length);
    for (let i = 0; i < byteStr.length; i++) arr[i] = byteStr.charCodeAt(i);
    const file = new File([arr], "capture.jpg", { type: "image/jpeg" });
    setCameraOpen(null);
    processImage(cameraOpen, img, file);
  };

  const handleRetake = (side: Side) => {
    const set = side === "front" ? setFront : setBack;
    set({ stage: "idle", preview: null, error: null });
    setBackNote(null);
    if (side === "front") {
      // Quét lại mặt trước thì máy chủ bỏ kết quả mặt sau cũ, nên mặt sau cũng phải chụp lại.
      setBack({ stage: "idle", preview: null, error: null });
      setOcr(null); setForm(null); setApiWarning(null); setConfirming(false);
    }
  };

  const handleConfirm = async () => {
    if (!form || !formValid) return;
    setSubmitting(true);
    setConfirmError(null);
    try {
      await kycApi.confirmCCCD({
        ...form,
        full_name: form.full_name.trim(),
        hometown:  form.hometown.trim(),
        address:   form.address.trim(),
      });
      window.location.href = "/kyc/face";
    } catch (err) {
      setConfirmError(getErrorMessage(err, "Không lưu được thông tin CCCD"));
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen w-full bg-black selection:bg-white/30 p-2 transition-all duration-500 lg:h-screen lg:p-4">

      {/* ── Khung bên trái ── */}
      <div className="relative hidden w-[52%] flex-col items-center justify-end pb-32 px-12 rounded-3xl overflow-y-auto shadow-2xl h-full lg:flex bg-panel">
        <div className="absolute inset-0 opacity-10" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,0.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.05) 1px,transparent 1px)", backgroundSize: "40px 40px" }} />
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-80 rounded-full bg-indigo-500/10 blur-3xl" />
        <div className="absolute bottom-1/4 right-1/4 w-60 h-60 rounded-full bg-blue-500/10 blur-3xl" />

        <motion.div className="relative z-10 w-full max-w-xs space-y-8" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          {/* Thương hiệu */}
          <div className="flex items-center gap-2">
            <VNChainIcon size={22} />
            <span className="text-xl font-semibold tracking-tight text-white">VNChain</span>
          </div>

          {/* Tiến độ */}
          <div className="space-y-2">
            <p className="text-xs text-white/30 uppercase tracking-widest mb-4">Tiến trình đăng ký</p>
            <StepBadge number={1} label="Thông tin cơ bản" active={false} done={true} />
            <div className="ml-3 w-px h-4 bg-white/10" />
            <StepBadge number={2} label="Xác thực CCCD" active={true} done={bothDone} />
            <div className="ml-3 w-px h-4 bg-white/10" />
            <StepBadge number={3} label="Xác nhận khuôn mặt" active={false} done={false} />
            <div className="ml-3 w-px h-4 bg-white/10" />
            <StepBadge number={4} label="Hoàn tất định danh số" active={false} done={false} />
          </div>

          {/* Mẹo */}
          <div className="rounded-2xl bg-white/5 border border-white/10 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <AlertCircle size={15} className="text-yellow-400" />
              <span className="text-sm font-medium text-white">Lưu ý khi chụp</span>
            </div>
            {[
              "Đặt CCCD trên nền tối, phẳng",
              "Đảm bảo đủ sáng, không bị chói",
              "Chụp rõ toàn bộ 4 góc của thẻ",
              "Không che khuất bất kỳ thông tin nào",
            ].map(t => (
              <div key={t} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-white/20 shrink-0" />
                <span className="text-xs text-white/40">{t}</span>
              </div>
            ))}
          </div>

          {/* Định dạng */}
          <div className="space-y-2">
            <p className="text-xs text-white/30 uppercase tracking-widest">Định dạng hỗ trợ</p>
            <div className="flex gap-2">
              {["JPEG", "PNG"].map(f => (
                <span key={f} className="rounded-lg bg-white/10 px-3 py-1 text-xs text-white/60 font-mono">{f}</span>
              ))}
              <span className="rounded-lg bg-white/10 px-3 py-1 text-xs text-white/60">tối đa 10MB</span>
            </div>
          </div>
        </motion.div>
      </div>

      {/* ── Bên phải: form ── */}
      <div className="flex flex-1 flex-col items-center justify-start py-12 lg:py-8 px-4 sm:px-12 lg:px-16 xl:px-20 overflow-y-auto">
        <motion.div className="w-full max-w-md space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, ease: "easeOut" }}>

          {/* Tiêu đề */}
          <div className="space-y-1">
            <h2 className="text-3xl font-medium tracking-tight text-white">Xác thực CCCD</h2>
            <p className="text-white/40 text-sm">Bước 2 / 4 — Chụp hoặc tải lên ảnh Căn cước công dân</p>
            <p className="text-amber-300/80 text-xs">Hoàn tất các bước trong vòng 2 giờ kể từ lần hoạt động cuối; tài khoản bỏ dở quá 2 giờ sẽ tự động bị xoá.</p>
          </div>

          <TestDeployBanner />
          {!confirming && <AiStatusBanner status={aiStatus} />}

          <ConsentGate kind="cccd_image">
          <AnimatePresence mode="wait">

            {/* ── Màn hình tải lên ── */}
            {!confirming && (
              <motion.div key="upload" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="space-y-4">

                <CCCDCard
                  side="front"
                  state={front}
                  onUpload={handleUpload("front")}
                  onCapture={() => setCameraOpen("front")}
                  onRetake={() => handleRetake("front")}
                />

                <CCCDCard
                  side="back"
                  state={back}
                  onUpload={handleUpload("back")}
                  onCapture={() => setCameraOpen("back")}
                  onRetake={() => handleRetake("back")}
                />

                {backNote && (
                  <div className="rounded-xl bg-yellow-500/10 border border-yellow-500/20 px-4 py-3">
                    <p className="text-yellow-400 text-xs leading-relaxed">⚠️ {backNote}</p>
                  </div>
                )}

                {/* Trạng thái */}
                {bothDone && form && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                    className="rounded-2xl bg-emerald-500/10 border border-emerald-500/20 p-4 space-y-2"
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <CheckCircle2 size={15} className="text-emerald-400" />
                      <span className="text-sm font-medium text-emerald-400">Nhận dạng OCR thành công</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                      {[
                        ["Số CCCD", form.cccd_number],
                        ["Họ tên",  form.full_name],
                        ["Ngày sinh", form.dob],
                        ["Giới tính", form.gender],
                        ["Quê quán", form.hometown],
                        ["Hết hạn",  form.expiry],
                      ].map(([k, v]) => (
                        <div key={k}>
                          <p className="text-xs text-white/30">{k}</p>
                          <p className="text-xs text-white font-medium truncate">{v}</p>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}

                {/* Cảnh báo API (thông báo dữ liệu giả lập) */}
                {apiWarning && (
                  <motion.div
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                    className="rounded-xl bg-yellow-500/10 border border-yellow-500/20 px-4 py-3 flex gap-2"
                  >
                    <span className="text-yellow-400 text-xs leading-relaxed">⚠️ {apiWarning}</span>
                  </motion.div>
                )}

                <button
                  disabled={!bothDone}
                  onClick={() => setConfirming(true)}
                  className="h-14 w-full rounded-xl bg-white text-black font-semibold text-sm hover:bg-white/90 active:scale-[0.98] transition-all disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {bothDone ? (<>Xác nhận thông tin <ArrowRight size={16} /></>) : "Chụp đủ 2 mặt CCCD để tiếp tục"}
                </button>

              </motion.div>
            )}

            {/* ── Màn hình xác nhận ── */}
            {confirming && ocr && form && (
              <motion.div key="confirm" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="space-y-4">
                <div className="rounded-2xl bg-panel-3 border border-white/5 overflow-hidden">
                  <div className="px-5 py-4 border-b border-white/5">
                    <p className="text-sm font-medium text-white">Xác nhận thông tin CCCD</p>
                    <p className="text-xs text-white/40 mt-0.5">
                      Đối chiếu với thẻ của bạn. Bạn chỉ sửa được Họ và tên, Nơi thường trú; các thông tin in cố định trên thẻ
                      được giữ theo ảnh chụp. Nếu bị đọc sai, hãy bấm Chụp lại với ảnh rõ hơn.
                    </p>
                    <p className="text-xs text-white/30 mt-1.5">
                      Thẻ Căn cước mẫu mới (từ 07/2024): Quê quán = &quot;Nơi đăng ký khai sinh&quot;, Nơi thường trú = &quot;Nơi cư trú&quot;,
                      cùng ngày hết hạn đều in ở mặt sau.
                    </p>
                  </div>
                  <ReviewForm ocr={ocr} form={form} onChange={updateField} />
                </div>

                {editedCount > 0 && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 px-4 py-3">
                    <p className="text-amber-400 text-xs leading-relaxed">
                      Bạn đã sửa {editedCount} trường. Các trường sửa tay được ghi lại để quản trị viên đối chiếu với ảnh CCCD.
                    </p>
                  </div>
                )}

                {confirmError && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3">
                    <p className="text-red-400 text-xs">{confirmError}</p>
                  </div>
                )}

                <p className="text-center text-xs text-white/30 leading-relaxed">
                  Thông tin được lưu tạm cho đến khi bạn hoàn tất định danh, lúc đó được mã hoá; Blockchain chỉ lưu mã băm.
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => { setConfirming(false); handleRetake("front"); }}
                    className="h-12 rounded-xl border border-white/10 bg-black text-white/70 text-sm font-medium hover:bg-white/5 transition-all flex items-center justify-center gap-2"
                  >
                    <RotateCcw size={13} /> Chụp lại
                  </button>
                  <button
                    onClick={handleConfirm}
                    disabled={submitting || !formValid}
                    className="h-12 rounded-xl bg-white text-black text-sm font-semibold hover:bg-white/90 active:scale-[0.98] transition-all disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    {submitting
                      ? <><Loader2 size={14} className="animate-spin" /> Đang xử lý...</>
                      : <><ArrowRight size={14} /> Tiếp tục</>}
                  </button>
                </div>
              </motion.div>
            )}

          </AnimatePresence>
          </ConsentGate>
        </motion.div>
      </div>

      {/* ── Cửa sổ camera ── */}
      <AnimatePresence>
        {cameraOpen && (
          <CameraModal
            side={cameraOpen}
            onCapture={handleCapture}
            onClose={() => setCameraOpen(null)}
          />
        )}
      </AnimatePresence>
    </main>
  );
}
