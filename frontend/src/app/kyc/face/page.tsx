"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import { ConsentGate } from "@/components/kyc/ConsentGate";
import { AiStatusBanner, useAiStatus } from "@/components/kyc/AiStatusBanner";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { kycApi, type FaceChallenge } from "@/services/api";
import { getErrorMessage } from "@/utils/error";
import VNChainIcon from "@/components/shared/VNChainIcon";
import { cameraConstraints, cameraErrorCode, describeCameraError, MAX_CAMERA_ATTEMPT, shouldRetryCamera } from "@/utils/camera";
import {
  ACTION_TEXT, actionDone, faceMoved, measureFace, portraitIssue,
  type FaceMetrics, type LivenessAction,
} from "@/utils/faceLiveness";
import { motion, AnimatePresence } from "motion/react";
import Webcam from "react-webcam";
import {
  Camera, CheckCircle2, XCircle, RefreshCw,
  ShieldCheck, Smile, ArrowLeft, ArrowRight, Loader2,
} from "lucide-react";

type Stage = "intro" | "loading" | "positioning" | "liveness" | "analyzing" | "success" | "failed";

const ACTION_ICON: Record<LivenessAction, React.ElementType> = {
  smile: Smile, turn_left: ArrowLeft, turn_right: ArrowRight,
};

const MAX_RETRIES = 3;
/** Bước đầu tiên: giữ yên trong khoảng thời gian này; khung hình nét nhất thành ảnh thẻ (tạm). */
const PORTRAIT_HOLD_MS = 1800;
const PORTRAIT_SAMPLE_MS = 300;
/** Giữ hành động (quay đầu / cười) liên tục bao lâu thì tính là xong (theo thời gian, không theo số khung hình). */
const ACTION_HOLD_MS = 800;
/** Lỡ một vài khung hình không nhận ra hành động thì không tính lại từ đầu. */
const ACTION_GRACE_MS = 250;
/** Giữa hai hành động: người dùng quay lại nhìn thẳng (ít nhất / nhiều nhất bấy nhiêu) rồi mới tính hành động sau. */
const RETURN_MIN_MS = 500;
const RETURN_MAX_MS = 2000;
const ACTION_TIMEOUT_MS = 20_000;

interface Captured { blob: Blob; dataUrl: string; sharpness: number; }

async function loadLandmarker(): Promise<FaceLandmarker> {
  const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
  const options = (delegate: "GPU" | "CPU") => ({
    baseOptions: { modelAssetPath: "/mediapipe/face_landmarker.task", delegate },
    runningMode: "VIDEO" as const,
    numFaces: 2,
    outputFaceBlendshapes: true,
  });
  try {
    return await FaceLandmarker.createFromOptions(fileset, options("GPU"));
  } catch {
    return FaceLandmarker.createFromOptions(fileset, options("CPU"));
  }
}

/** Phương sai Laplacian trên khuôn mặt, ở bản xám rộng 128 px: càng cao = càng nét. */
function faceSharpness(source: HTMLCanvasElement, m: FaceMetrics | null): number {
  if (!m) return 0;
  const side = Math.max(16, m.size * source.width);
  const cx = (m.offsetX + 0.5) * source.width, cy = (m.offsetY + 0.5) * source.height;
  const N = 128;
  const c = document.createElement("canvas");
  c.width = N; c.height = N;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, cx - side / 2, cy - side / 2, side, side, 0, 0, N, N);
  const d = ctx.getImageData(0, 0, N, N).data;
  const g = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) g[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    const i = y * N + x;
    const lap = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - N] - g[i + N];
    sum += lap; sum2 += lap * lap; n++;
  }
  return sum2 / n - (sum / n) ** 2;
}

/** Khung hình gốc (không lật gương), đúng chiều mà dịch vụ AI cần. */
async function captureFrame(video: HTMLVideoElement, m: FaceMetrics | null = null): Promise<Captured> {
  const scale = Math.min(1, 720 / video.videoWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Không chụp được ảnh"))), "image/jpeg", 0.92));
  return { blob, dataUrl: canvas.toDataURL("image/jpeg", 0.85), sharpness: faceSharpness(canvas, m) };
}

const STEP_NAMES = ["Nhìn thẳng", ...Object.values(ACTION_TEXT).map(a => a.label)];
const STEP_RE = new RegExp(`(${STEP_NAMES.join("|")})`, "g");

/** Hiển thị thông báo có tên các bước chụp (Mỉm cười, Quay đầu sang trái…) in đậm. */
function StepText({ text }: { text: string }) {
  return <>{text.split(STEP_RE).map((part, i) => (STEP_NAMES.includes(part) ? <strong key={i} className="font-semibold text-white">{part}</strong> : part))}</>;
}

function StepBadge({ n, label, active, done }: { n: number; label: string; active: boolean; done: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${done ? "bg-emerald-500 text-white" : active ? "bg-white text-black" : "bg-white/10 text-white/40"}`}>
        {done ? <CheckCircle2 size={12} /> : n}
      </span>
      <span className={`text-sm ${done ? "text-emerald-400" : active ? "text-white font-medium" : "text-white/30"}`}>{label}</span>
    </div>
  );
}

export default function FaceScanPage() {
  const webcamRef     = useRef<Webcam>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const challengeRef  = useRef<FaceChallenge | null>(null);
  const neutralRef    = useRef<FaceMetrics | null>(null);
  const selfieRef     = useRef<Captured | null>(null);
  const framesRef     = useRef<{ label: string; blob: Blob }[]>([]);
  const actionIdxRef  = useRef(0);
  const actionStartRef = useRef(0);
  const actionHoldRef = useRef<number | null>(null);   // lúc bắt đầu giữ hành động hiện tại
  const actionOkRef   = useRef(0);                     // lần cuối thấy hành động đúng
  const pauseStartRef = useRef(0);                     // > 0: đang chờ quay lại nhìn thẳng giữa hai hành động
  const busyRef       = useRef(false);
  const retryRef      = useRef(0);
  // Bước đầu tiên: người dùng giữ tư thế bình thường, nhìn thẳng; khung hình nét nhất là ảnh chân dung.
  const holdStartRef  = useRef<number | null>(null);
  const holdAnchorRef = useRef<FaceMetrics | null>(null);
  const lastSampleRef = useRef(0);
  const candidatesRef = useRef<Captured[]>([]);

  const [stage, setStage]               = useState<Stage>("intro");
  const aiStatus = useAiStatus();
  const [challenge, setChallenge]       = useState<FaceChallenge | null>(null);
  const [actionIdx, setActionIdx]       = useState(0);
  const [hint, setHint]                 = useState("Đưa khuôn mặt vào khung");
  const [faceReady, setFaceReady]       = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const [returning, setReturning]       = useState(false);   // đang chờ quay lại nhìn thẳng giữa hai hành động
  const [retryCount, setRetryCount]     = useState(0);
  const [decision, setDecision]         = useState<string | null>(null);
  const [completing, setCompleting]     = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [warning, setWarning]           = useState<string | null>(null);
  // Máy chủ báo "tạm khoá đến HH:mm": khoá nút "Thử lại" tới giờ đó.
  const [clock, setClock] = useState(() => Date.now());
  const lockUntil = (() => {
    const m = /tạm khoá[^.\d]*đến (\d{1,2}):(\d{2})/.exec(warning ?? "");
    if (!m) return 0;
    const d = new Date(clock);
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (d.getTime() < clock - 3_600_000) d.setDate(d.getDate() + 1); // khoá qua nửa đêm
    return d.getTime();
  })();
  const locked = lockUntil > clock;
  useEffect(() => {
    if (!lockUntil) return;
    setClock(Date.now());
    const t = setInterval(() => setClock(Date.now()), 5_000);
    return () => clearInterval(t);
  }, [lockUntil]);
  const [camError, setCamError]         = useState<{ message: string; code: string } | null>(null);
  const [camAttempt, setCamAttempt]     = useState(0);

  // Không mở được camera: thử cấu hình đơn giản hơn trước, chỉ báo lỗi khi đã hết cách.
  const onCameraError = useCallback((err: string | DOMException) => {
    if (shouldRetryCamera(err) && camAttempt < MAX_CAMERA_ATTEMPT) {
      setCamAttempt(a => a + 1);
      return;
    }
    setCamError({ message: describeCameraError(err), code: cameraErrorCode(err) });
  }, [camAttempt]);

  const retryCamera = () => { setCamError(null); setCamAttempt(0); };

  useEffect(() => () => landmarkerRef.current?.close(), []);

  /* ── Bắt đầu (hoặc bắt đầu lại) một lượt với thử thách mới từ máy chủ ── */
  const startAttempt = useCallback(async () => {
    setStage("loading");
    setFaceReady(false);
    setActionIdx(0);
    setHint("Đưa khuôn mặt vào khung");
    neutralRef.current = null;
    selfieRef.current = null;
    framesRef.current = [];
    holdStartRef.current = null;
    holdAnchorRef.current = null;
    candidatesRef.current = [];
    setHoldProgress(0);
    setReturning(false);
    actionHoldRef.current = null;
    pauseStartRef.current = 0;
    actionIdxRef.current = 0;
    busyRef.current = false;
    try {
      if (!landmarkerRef.current) landmarkerRef.current = await loadLandmarker();
      const { data } = await kycApi.faceChallenge();
      challengeRef.current = data;
      setChallenge(data);
      setStage("positioning");
    } catch (err) {
      setWarning(getErrorMessage(err, "Không khởi tạo được phiên xác minh khuôn mặt"));
      setStage("failed");
    }
  }, []);

  const completeKyc = async () => {
    setCompleting(true);
    setCompleteError(null);
    try {
      await kycApi.complete();
      window.location.href = "/kyc/complete";
    } catch (err) {
      setCompleteError(getErrorMessage(err, "Không hoàn tất được định danh. Vui lòng thử lại."));
      setCompleting(false);
    }
  };

  const attemptFailed = useCallback((message: string) => {
    setWarning(message);
    retryRef.current += 1;
    setRetryCount(retryRef.current);
    if (retryRef.current >= MAX_RETRIES) setStage("failed");
    else startAttempt();
  }, [startAttempt]);

  const submit = useCallback(async () => {
    setStage("analyzing");
    const ch = challengeRef.current!;
    try {
      const { data } = await kycApi.verifyFace(selfieRef.current!.blob, framesRef.current, ch.nonce);
      setDecision(data.decision);
      setWarning(null);
      setStage("success");
    } catch (err) {
      attemptFailed(getErrorMessage(err, "Xác minh khuôn mặt thất bại"));
    }
  }, [attemptFailed]);

  /* ── Xử lý từng khung hình ── */
  const onMetrics = useCallback(async (m: FaceMetrics | null, video: HTMLVideoElement, current: Stage) => {
    if (busyRef.current) return;

    if (current === "positioning") {
      const resetHold = () => {
        holdStartRef.current = null;
        holdAnchorRef.current = null;
        candidatesRef.current = [];
        setHoldProgress(0);
      };
      const issue = portraitIssue(m);
      setFaceReady(!issue);
      if (issue) {
        setHint(issue);
        resetHold();
        return;
      }
      if (holdStartRef.current !== null && faceMoved(holdAnchorRef.current, m)) {
        setHint("Giữ nguyên, đừng di chuyển");
        resetHold();
        return;
      }
      const now = performance.now();
      if (holdStartRef.current === null) {
        holdStartRef.current = now;
        holdAnchorRef.current = m;
        lastSampleRef.current = 0;
      }
      setHint("Giữ nguyên khuôn mặt, đang chụp ảnh...");
      const progress = Math.min(1, (now - holdStartRef.current) / PORTRAIT_HOLD_MS);
      setHoldProgress(progress);

      if (now - lastSampleRef.current >= PORTRAIT_SAMPLE_MS || progress >= 1) {
        busyRef.current = true;
        candidatesRef.current.push(await captureFrame(video, m));
        lastSampleRef.current = performance.now();
        busyRef.current = false;
      }
      if (progress < 1) return;

      // Khung hình nét nhất của tư thế giữ yên: gửi làm ảnh selfie và giữ làm ảnh thẻ tạm.
      neutralRef.current = m;
      selfieRef.current = candidatesRef.current.reduce((a, b) => (b.sharpness > a.sharpness ? b : a));
      candidatesRef.current = [];
      actionHoldRef.current = null;
      setHoldProgress(0);
      pauseStartRef.current = 0;
      setReturning(false);
      actionStartRef.current = performance.now();
      setStage("liveness");
      return;
    }

    // Lượt mới vừa bắt đầu (hết giờ / thử lại) nhưng vòng nhận diện của lượt cũ còn chạy thêm một khung hình.
    const neutral = neutralRef.current;
    if (current !== "liveness" || !neutral || !challengeRef.current) return;
    const actions = challengeRef.current.actions;
    const action = actions[actionIdxRef.current];
    const now = performance.now();

    // Giữa hai hành động: chờ người dùng thôi làm hành động trước (quay lại nhìn thẳng) rồi mới tính hành động sau.
    if (pauseStartRef.current) {
      const prev = actions[actionIdxRef.current - 1];
      const elapsed = now - pauseStartRef.current;
      const back = !!m && !actionDone(prev, m, neutral);
      if (elapsed < RETURN_MIN_MS || (!back && elapsed < RETURN_MAX_MS)) return;
      pauseStartRef.current = 0;
      setReturning(false);
      actionStartRef.current = now;
      actionHoldRef.current = null;
    }

    let ok = false;
    if (m && m.faceCount > 1) {
      setHint("Chỉ một người trong khung hình");
    } else {
      ok = actionDone(action, m, neutral);
      setHint(!m ? "Đưa khuôn mặt vào khung" : ok ? "Giữ nguyên" : ACTION_TEXT[action].hint);
    }
    if (ok) {
      actionOkRef.current = now;
      if (actionHoldRef.current === null) actionHoldRef.current = now;
    } else if (actionHoldRef.current !== null && now - actionOkRef.current > ACTION_GRACE_MS) {
      actionHoldRef.current = null;
    }
    const progress = actionHoldRef.current === null ? 0 : Math.min(1, (now - actionHoldRef.current) / ACTION_HOLD_MS);
    setHoldProgress(progress);

    if (progress >= 1 && ok) {
      busyRef.current = true;
      const { blob } = await captureFrame(video);
      framesRef.current.push({ label: action, blob });
      actionHoldRef.current = null;
      setHoldProgress(0);
      actionIdxRef.current += 1;
      setActionIdx(actionIdxRef.current);
      if (actionIdxRef.current >= actions.length) {
        submit();
        return;
      }
      pauseStartRef.current = performance.now();
      setReturning(true);
      busyRef.current = false;
    } else if (now - actionStartRef.current > ACTION_TIMEOUT_MS) {
      busyRef.current = true;
      attemptFailed(`Không nhận diện được hành động ${ACTION_TEXT[action].label}. Vui lòng thử lại.`);
    }
  }, [submit, attemptFailed]);

  /* ── Vòng lặp phát hiện ── */
  useEffect(() => {
    if (stage !== "positioning" && stage !== "liveness") return;
    let cancelled = false;
    let lastTime = -1;
    let raf = 0;

    const tick = async () => {
      if (cancelled) return;
      const video = webcamRef.current?.video;
      const landmarker = landmarkerRef.current;
      if (video && landmarker && video.readyState >= 2 && video.videoWidth > 0 && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        const result = landmarker.detectForVideo(video, performance.now());
        await onMetrics(measureFace(result, video.videoWidth, video.videoHeight), video, stage);
      }
      if (!cancelled) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelled = true; cancelAnimationFrame(raf); };
  }, [stage, onMetrics]);

  const handleStart = () => {
    retryRef.current = 0;
    setRetryCount(0);
    setWarning(null);
    startAttempt();
  };

  const showCamera = stage === "loading" || stage === "positioning" || stage === "liveness";
  const currentAction = challenge?.actions[actionIdx];

  /* ── Lớp phủ hình bầu dục ── */
  const FaceOval = ({ pulse = false }: { pulse?: boolean }) => (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
      <div className={`relative rounded-full border-4 transition-all duration-500 ${faceReady || stage === "liveness" ? "border-emerald-400" : "border-white/30"} ${pulse ? "animate-pulse" : ""}`} style={{ width: 220, height: 280 }}>
        {["tl","tr","bl","br"].map(c => (
          <span key={c} className={`absolute w-6 h-6 border-white/60 ${c.includes("t") ? "-top-1" : "-bottom-1"} ${c.includes("l") ? "-left-1" : "-right-1"} ${c==="tl"?"border-t-2 border-l-2 rounded-tl":c==="tr"?"border-t-2 border-r-2 rounded-tr":c==="bl"?"border-b-2 border-l-2 rounded-bl":"border-b-2 border-r-2 rounded-br"}`} />
        ))}
      </div>
    </div>
  );

  return (
    <main className="flex min-h-screen w-full bg-black selection:bg-white/30 p-2 lg:h-screen lg:p-4">
      {/* Khung bên trái */}
      <div className="relative hidden w-[52%] flex-col items-center justify-end pb-32 px-12 rounded-3xl overflow-hidden shadow-2xl h-full lg:flex bg-panel">
        <div className="absolute inset-0 opacity-10" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,0.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.05) 1px,transparent 1px)", backgroundSize: "40px 40px" }} />
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-80 rounded-full bg-blue-500/10 blur-3xl" />
        <motion.div className="relative z-10 w-full max-w-xs space-y-8" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          <div className="flex items-center gap-2">
            <VNChainIcon size={22} />
            <span className="text-xl font-semibold tracking-tight text-white">VNChain</span>
          </div>
          <div className="space-y-2">
            <p className="text-xs text-white/30 uppercase tracking-widest mb-4">Tiến trình đăng ký</p>
            <StepBadge n={1} label="Thông tin cơ bản"    active={false} done={true} />
            <div className="ml-3 w-px h-4 bg-white/10" />
            <StepBadge n={2} label="Xác thực CCCD"       active={false} done={true} />
            <div className="ml-3 w-px h-4 bg-white/10" />
            <StepBadge n={3} label="Xác nhận khuôn mặt"  active={true}  done={stage === "success"} />
            <div className="ml-3 w-px h-4 bg-white/10" />
            <StepBadge n={4} label="Hoàn tất định danh"  active={false} done={false} />
          </div>
          <div className="rounded-2xl bg-white/5 border border-white/10 p-5 space-y-3">
            <div className="flex items-center gap-2"><ShieldCheck size={16} className="text-emerald-400" /><span className="text-sm font-medium text-white">Bảo mật tối đa</span></div>
            <p className="text-xs text-white/40 leading-relaxed">Các khung hình kiểm tra người thật chỉ được xử lý trong bộ nhớ và không được lưu. Riêng ảnh chân dung ở bước đầu được mã hoá và lưu: dùng làm ảnh thẻ tạm và để đối chiếu mỗi khi bạn đổi ảnh thẻ.</p>
          </div>
          <div className="space-y-2">
            <p className="text-xs text-white/30 uppercase tracking-widest">Yêu cầu</p>
            {["Ánh sáng đầy đủ, không ngược sáng","Khuôn mặt rõ ràng, không đeo kính đen","Chỉ một người trong khung hình"].map(r => (
              <div key={r} className="flex items-start gap-2"><span className="mt-1 h-1.5 w-1.5 rounded-full bg-white/30 shrink-0" /><span className="text-xs text-white/50">{r}</span></div>
            ))}
          </div>
        </motion.div>
      </div>

      {/* Khung bên phải */}
      <div className="flex flex-1 flex-col items-center justify-start py-12 lg:py-8 px-4 sm:px-12 lg:px-16 xl:px-20 overflow-y-auto">
        <motion.div className="w-full max-w-md space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8 }}>
          <div className="space-y-1">
            <h2 className="text-3xl font-medium tracking-tight text-white">Xác nhận khuôn mặt</h2>
            <p className="text-white/40 text-sm">Bước 3 / 4 — Kiểm tra người thật và so khớp với ảnh CCCD</p>
          </div>

          <AnimatePresence mode="wait">

            {/* GIỚI THIỆU */}
            {stage === "intro" && (
              <motion.div key="intro" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="space-y-5">
                <div className="flex items-center justify-center h-48 rounded-2xl bg-panel-3 border border-white/5">
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-16 h-16 rounded-full bg-white/10 flex items-center justify-center"><Camera size={28} className="text-white/70" /></div>
                    <p className="text-white/50 text-sm text-center px-6">
                      Đầu tiên <b className="text-white/80">nhìn thẳng và giữ nguyên khuôn mặt</b> khoảng 2 giây để chụp ảnh chân dung
                      (dùng tạm làm ảnh thẻ), sau đó thực hiện 2 hành động ngẫu nhiên
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {(Object.keys(ACTION_TEXT) as LivenessAction[]).map(a => {
                    const Icon = ACTION_ICON[a];
                    return (
                      <div key={a} className="flex flex-col items-center gap-2 rounded-xl bg-panel-3 p-4 border border-white/5">
                        <Icon size={20} className="text-white/60" />
                        <span className="text-xs text-white/50 text-center">{ACTION_TEXT[a].label}</span>
                      </div>
                    );
                  })}
                </div>
                <AiStatusBanner status={aiStatus} />
                <ConsentGate kind="face">
                  <button onClick={handleStart} disabled={aiStatus?.available === false}
                    className="h-14 w-full rounded-xl bg-white text-black font-semibold text-sm hover:bg-white/90 transition-all flex items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-40">
                    <Camera size={18} /> Bắt đầu quét khuôn mặt
                  </button>
                </ConsentGate>
              </motion.div>
            )}

            {/* CAMERA: đang tải / đang căn vị trí / kiểm tra người thật */}
            {showCamera && (
              <motion.div key="camera" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="space-y-4">
                <div className="theme-locked relative rounded-2xl overflow-hidden bg-panel-2 aspect-[3/4] w-full max-w-sm mx-auto">
                  {camError ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-5">
                      <XCircle size={40} className="text-red-400" />
                      <p className="text-white/70 text-sm text-center leading-relaxed">{camError.message}</p>
                      <button onClick={retryCamera} className="mt-1 flex items-center gap-1.5 h-9 px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-white/90">
                        <RefreshCw size={13} /> Thử lại
                      </button>
                      <p className="text-[10px] text-white/30">Mã lỗi: {camError.code}</p>
                    </div>
                  ) : (
                    <>
                      <Webcam key={camAttempt} ref={webcamRef} audio={false} mirrored
                        videoConstraints={cameraConstraints("user", camAttempt, 640, 480) as MediaTrackConstraints}
                        onUserMediaError={onCameraError}
                        className="absolute inset-0 w-full h-full object-cover" />
                      <div className="absolute inset-0 pointer-events-none" style={{ background: "radial-gradient(ellipse 60% 70% at 50% 45%, transparent 40%, rgba(0,0,0,0.7) 100%)" }} />
                      <FaceOval pulse={stage === "positioning" && !faceReady} />
                      <div className="absolute top-4 inset-x-4 flex items-center justify-center">
                        <div className="rounded-full bg-black/60 backdrop-blur-sm px-4 py-2 flex items-center gap-2">
                          {stage === "loading" && <><Loader2 size={12} className="text-white/80 animate-spin" /><span className="text-xs text-white/80">Đang tải mô hình nhận diện...</span></>}
                          {stage === "positioning" && <><span className={`h-2 w-2 rounded-full ${faceReady ? "bg-emerald-400" : "bg-yellow-400 animate-pulse"}`} /><span className="text-xs text-white/80">{hint}</span></>}
                          {stage === "liveness" && <><span className="h-2 w-2 rounded-full bg-blue-400 animate-pulse" /><span className="text-xs text-white/80">Đang kiểm tra liveness...</span></>}
                        </div>
                      </div>
                      {stage === "positioning" && faceReady && (
                        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="absolute bottom-4 inset-x-4">
                          <div className="rounded-xl bg-black/70 backdrop-blur-sm border border-white/10 p-4 space-y-2">
                            <div className="flex items-center gap-3">
                              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10"><Camera size={18} className="text-white" /></div>
                              <div><p className="text-sm font-medium text-white">Nhìn thẳng · Giữ nguyên</p><p className="text-xs text-white/50">Ảnh này dùng làm ảnh trên thẻ định danh</p></div>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                              <div className="h-full rounded-full bg-emerald-400 transition-[width] duration-150" style={{ width: `${Math.round(holdProgress * 100)}%` }} />
                            </div>
                          </div>
                        </motion.div>
                      )}
                      {stage === "liveness" && currentAction && (() => {
                        const Icon = ACTION_ICON[currentAction];
                        return (
                          <motion.div key={`${actionIdx}-${returning}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="absolute bottom-4 inset-x-4">
                            <div className="rounded-xl bg-black/70 backdrop-blur-sm border border-white/10 p-4 space-y-2">
                              {returning ? (
                                <div className="flex items-center gap-3">
                                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10"><Camera size={18} className="text-white" /></div>
                                  <div>
                                    <p className="text-sm font-medium text-white">Nhìn thẳng</p>
                                    <p className="text-xs text-white/50">Bước tiếp: <span className="text-white/80">{ACTION_TEXT[currentAction].label}</span></p>
                                  </div>
                                  <span className="ml-auto text-xs text-white/40">{actionIdx + 1}/{challenge!.actions.length}</span>
                                </div>
                              ) : (
                                <div className="flex items-center gap-3">
                                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10"><Icon size={18} className="text-white" /></div>
                                  <div><p className="text-sm font-medium text-white">{ACTION_TEXT[currentAction].label}</p><p className="text-xs text-white/50">{hint}</p></div>
                                  <span className="ml-auto text-xs text-white/40">{actionIdx + 1}/{challenge!.actions.length}</span>
                                </div>
                              )}
                              {!returning && (
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                                  <div className="h-full rounded-full bg-emerald-400 transition-[width] duration-150" style={{ width: `${Math.round(holdProgress * 100)}%` }} />
                                </div>
                              )}
                            </div>
                          </motion.div>
                        );
                      })()}
                    </>
                  )}
                </div>
                {challenge && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <span className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs ${stage === "liveness" ? "bg-emerald-500/15 text-emerald-400" : stage === "positioning" ? "bg-white/15 text-white" : "bg-white/5 text-white/30"}`}>
                      {stage === "liveness" && <CheckCircle2 size={12} />}Nhìn thẳng
                    </span>
                    {challenge.actions.map((a, i) => (
                      <span key={a} className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs ${stage === "liveness" && i < actionIdx ? "bg-emerald-500/15 text-emerald-400" : stage === "liveness" && i === actionIdx ? "bg-white/15 text-white" : "bg-white/5 text-white/30"}`}>
                        {stage === "liveness" && i < actionIdx && <CheckCircle2 size={12} />}{ACTION_TEXT[a].label}
                      </span>
                    ))}
                  </div>
                )}
              </motion.div>
            )}

            {/* ĐANG PHÂN TÍCH */}
            {stage === "analyzing" && (
              <motion.div key="analyzing" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-6">
                <div className="flex flex-col items-center justify-center gap-5 h-56 rounded-2xl bg-panel-3 border border-white/5">
                  <div className="relative">
                    <div className="w-20 h-20 rounded-full border-2 border-white/10 flex items-center justify-center"><Loader2 size={32} className="text-white/60 animate-spin" /></div>
                    <span className="absolute -top-1 -right-1 h-5 w-5 rounded-full bg-blue-500 flex items-center justify-center"><ShieldCheck size={10} className="text-white" /></span>
                  </div>
                  <div className="text-center"><p className="text-white font-medium text-sm">Đang phân tích khuôn mặt</p><p className="text-white/40 text-xs">So khớp với ảnh CCCD...</p></div>
                  <div className="space-y-2 w-full px-8">
                    {["Kiểm tra người thật trước camera","Xác minh các hành động","So khớp với ảnh trên CCCD"].map((s, i) => (
                      <motion.div key={s} className="flex items-center gap-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.6 }}>
                        <Loader2 size={12} className="text-white/40 animate-spin shrink-0" /><span className="text-xs text-white/40">{s}</span>
                      </motion.div>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}

            {/* THÀNH CÔNG */}
            {stage === "success" && (
              <motion.div key="success" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="space-y-5">
                <div className="flex flex-col items-center gap-5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 p-8">
                  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 200, delay: 0.1 }} className="w-20 h-20 rounded-full bg-emerald-500/20 flex items-center justify-center">
                    <CheckCircle2 size={40} className="text-emerald-400" />
                  </motion.div>
                  <div className="text-center"><p className="text-xl font-semibold text-white">Xác nhận thành công!</p><p className="text-white/50 text-sm">Khuôn mặt khớp với ảnh CCCD.</p></div>
                </div>
                <ul className="rounded-2xl bg-panel-3 border border-white/5 divide-y divide-white/5">
                  {["Người thật trước camera", "Thực hiện đúng các hành động", "Khuôn mặt khớp với ảnh trên CCCD"].map((label, i) => (
                    <motion.li key={label} className="flex items-center justify-between gap-3 px-4 py-3"
                      initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.12 }}>
                      <span className="text-sm text-white/70">{label}</span>
                      <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-emerald-400"><CheckCircle2 size={14} /> Đạt</span>
                    </motion.li>
                  ))}
                </ul>
                {decision === "REVIEW" && (
                  <div className="rounded-xl bg-yellow-500/10 border border-yellow-500/20 px-4 py-3">
                    <p className="text-yellow-300 text-xs leading-relaxed">Hồ sơ của bạn sẽ được quản trị viên kiểm tra thêm. Bạn vẫn có thể tiếp tục hoàn tất định danh.</p>
                  </div>
                )}
                {completeError && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3"><p className="text-red-400 text-xs">{completeError}</p></div>
                )}
                <button onClick={completeKyc} disabled={completing}
                  className="h-14 w-full rounded-xl bg-white text-black font-semibold text-sm hover:bg-white/90 active:scale-[0.98] transition-all disabled:opacity-60 flex items-center justify-center gap-2">
                  {completing
                    ? <><Loader2 size={18} className="animate-spin" /> Đang tạo định danh số...</>
                    : <>Tiếp tục hoàn tất định danh <ArrowRight size={18} /></>}
                </button>
              </motion.div>
            )}

            {/* THẤT BẠI */}
            {stage === "failed" && (
              <motion.div key="failed" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-5">
                <div className="flex flex-col items-center gap-4 rounded-2xl bg-red-500/10 border border-red-500/20 p-8">
                  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 200, delay: 0.1 }} className="w-20 h-20 rounded-full bg-red-500/20 flex items-center justify-center">
                    <XCircle size={40} className="text-red-400" />
                  </motion.div>
                  <div className="text-center space-y-1">
                    <p className="text-xl font-semibold text-white">Xác nhận thất bại</p>
                    {warning && <p className="text-white/60 text-sm"><StepText text={warning} /></p>}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button onClick={() => window.location.href = "/kyc/cccd"} className="h-12 rounded-xl border border-white/10 bg-black text-white/70 text-sm font-medium hover:bg-white/5 transition-all">Quét lại CCCD</button>
                  <button onClick={handleStart} disabled={locked}
                    className="h-12 rounded-xl bg-white text-black text-sm font-semibold hover:bg-white/90 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white disabled:active:scale-100">
                    <RefreshCw size={15} /> Thử lại
                  </button>
                </div>
              </motion.div>
            )}

          </AnimatePresence>

          {showCamera && retryCount > 0 && (
            <div className="space-y-2">
              <p className="text-center text-xs text-white/30">Lần thử {retryCount + 1} / {MAX_RETRIES}</p>
              {warning && (
                <div className="rounded-xl bg-yellow-500/10 border border-yellow-500/20 px-4 py-3">
                  <p className="text-yellow-400 text-xs text-center"><StepText text={warning} /></p>
                </div>
              )}
            </div>
          )}
        </motion.div>
      </div>
    </main>
  );
}
