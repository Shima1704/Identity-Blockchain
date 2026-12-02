"use client";

import { useEffect, useState } from "react";
import { Download, Eye, EyeOff, Loader2 } from "lucide-react";

export interface IdCardData {
  fullName: string;
  cccdNumber: string;
  dob: string;
  age: number | null;
  gender: string;
  hometown: string;
  address: string;
  issuedAt: string | null;    // account creation date (ISO)
  validUntil: string;         // CCCD expiry, dd/mm/yyyy
  photo: string | null;       // card photo (object/data URL); initials are drawn when missing
}

const W = 1012;
const H = 638;
const SCALE = 2;

const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
const spacedId = (id: string) => id.replace(/(\d{3})(\d{3})(\d{6})/, "$1 $2 $3");
const maskedId = (id: string) => `••• ••• ••${id.slice(-4)}`;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Draws text inside maxWidth, wrapping onto at most `maxLines` lines (last line ellipsised). */
function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = test;
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    let last = shown[maxLines - 1];
    while (ctx.measureText(`${last}…`).width > maxWidth && last.length) last = last.slice(0, -1);
    shown[maxLines - 1] = `${last}…`;
  }
  shown.forEach((l, i) => ctx.fillText(l, x, y + i * lineHeight));
}

function drawLogo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size / 48;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  [[24, 2], [44, 13], [44, 35], [24, 46], [4, 35], [4, 13]].forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#111827";
  ctx.lineWidth = 2.5;
  [[16, 24], [32, 24]].forEach(([cx, cy]) => { ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.stroke(); });
  ctx.beginPath(); ctx.moveTo(21, 24); ctx.lineTo(27, 24); ctx.stroke();
  ctx.fillStyle = "#f5a623";
  [[24, 13], [24, 35]].forEach(([cx, cy]) => { ctx.beginPath(); ctx.arc(cx, cy, 2.5, 0, Math.PI * 2); ctx.fill(); });
  ctx.restore();
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function renderIdCard(d: IdCardData, showNumber: boolean): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  const font = (weight: number, size: number, family = "Inter, 'Segoe UI', Arial, sans-serif") => `${weight} ${size}px ${family}`;
  const mono = "'JetBrains Mono', Consolas, 'Courier New', monospace";

  // Card background
  roundRect(ctx, 0, 0, W, H, 36);
  ctx.save();
  ctx.clip();
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#0d1b3a");
  bg.addColorStop(0.55, "#0b1226");
  bg.addColorStop(1, "#06251d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "transparent");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  };
  glow(W - 60, 40, 340, "rgba(26,110,245,0.28)");
  glow(80, H - 20, 300, "rgba(16,185,129,0.16)");

  // Faint hexagon pattern
  ctx.strokeStyle = "rgba(255,255,255,0.035)";
  ctx.lineWidth = 1;
  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < 22; col++) {
      const cx = col * 52 + (row % 2) * 26;
      const cy = row * 45 + 10;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k + Math.PI / 6;
        const px = cx + 24 * Math.cos(a);
        const py = cy + 24 * Math.sin(a);
        k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }

  // Header
  drawLogo(ctx, 48, 40, 46);
  ctx.fillStyle = "#ffffff";
  ctx.font = font(700, 30);
  ctx.textBaseline = "alphabetic";
  ctx.fillText("VNChain", 106, 72);
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.font = font(600, 14);
  ctx.fillText("THẺ ĐỊNH DANH SỐ  ·  DIGITAL IDENTITY CARD", 108, 96);

  // Verified badge
  const badge = "ĐÃ XÁC THỰC";
  ctx.font = font(700, 15);
  const bw = ctx.measureText(badge).width + 52;
  roundRect(ctx, W - 48 - bw, 44, bw, 36, 18);
  ctx.fillStyle = "rgba(16,185,129,0.18)";
  ctx.fill();
  ctx.strokeStyle = "rgba(52,211,153,0.55)";
  ctx.stroke();
  ctx.fillStyle = "#6ee7b7";
  ctx.beginPath();
  ctx.arc(W - 48 - bw + 22, 62, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillText(badge, W - 48 - bw + 36, 67);

  // Photo
  const px = 48, py = 140, pw = 214, ph = 270;
  roundRect(ctx, px, py, pw, ph, 22);
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "rgba(255,255,255,0.06)";
  ctx.fillRect(px, py, pw, ph);
  const photo = d.photo ? await loadImage(d.photo) : null;
  if (photo) {
    const scale = Math.max(pw / photo.width, ph / photo.height);
    const dw = photo.width * scale, dh = photo.height * scale;
    ctx.drawImage(photo, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
  } else {
    const initials = d.fullName.split(/\s+/).filter(Boolean);
    const text = ((initials[0]?.[0] ?? "") + (initials.length > 1 ? initials[initials.length - 1][0] : "")).toUpperCase();
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = font(700, 64);
    ctx.textAlign = "center";
    ctx.fillText(text || "?", px + pw / 2, py + ph / 2 + 22);
    ctx.textAlign = "left";
  }
  ctx.restore();
  roundRect(ctx, px, py, pw, ph, 22);
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Fields
  const fx = 300;
  const label = (text: string, x: number, y: number) => {
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.font = font(500, 15);
    ctx.fillText(text, x, y);
  };
  const value = (text: string, x: number, y: number, size = 22, family?: string) => {
    ctx.fillStyle = "#ffffff";
    ctx.font = font(600, size, family);
    ctx.fillText(text || "—", x, y);
  };

  label("Họ và tên", fx, 152);
  ctx.fillStyle = "#ffffff";
  ctx.font = font(800, 38);
  wrapText(ctx, d.fullName.toUpperCase() || "—", fx, 194, W - fx - 48, 44, 1);

  label("Số CCCD", fx, 240);
  value(showNumber ? spacedId(d.cccdNumber) : maskedId(d.cccdNumber), fx, 272, 26, mono);
  label("Ngày sinh", fx + 330, 240);
  value(d.age != null ? `${d.dob}  (${d.age} tuổi)` : d.dob, fx + 330, 272);
  label("Giới tính", fx + 570, 240);
  value(d.gender, fx + 570, 272);

  label("Quê quán", fx, 316);
  ctx.fillStyle = "#ffffff";
  ctx.font = font(600, 20);
  wrapText(ctx, d.hometown || "—", fx, 344, W - fx - 48, 26, 1);

  label("Nơi thường trú", fx, 386);
  ctx.fillStyle = "#ffffff";
  ctx.font = font(600, 20);
  wrapText(ctx, d.address || "—", fx, 414, W - fx - 48, 26, 2);

  // Footer band
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.fillRect(0, H - 150, W, 150);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath(); ctx.moveTo(0, H - 150); ctx.lineTo(W, H - 150); ctx.stroke();

  label("Ngày cấp", 48, H - 108);
  value(formatDate(d.issuedAt), 48, H - 78);
  label("Có giá trị đến", 300, H - 108);
  value(d.validUntil, 300, H - 78);
  label("Nơi cấp", 560, H - 108);
  value("Hệ thống VNChain eKYC", 560, H - 78, 20);

  ctx.fillStyle = "rgba(255,255,255,0.38)";
  ctx.font = font(500, 13);
  ctx.fillText("Thẻ do VNChain cấp sau khi xác thực eKYC · Chỉ có giá trị trong hệ thống VNChain · Không thay thế CCCD", 48, H - 32);
  drawLogo(ctx, W - 92, H - 128, 44);

  ctx.restore();
  return canvas.toDataURL("image/png");
}

/** Shows the card as an image and lets the owner download it as a PNG. */
export default function VNChainIdCard({ data, previewOnly = false }: { data: IdCardData; previewOnly?: boolean }) {
  const [showNumber, setShowNumber] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  // Keyed on the content, so a new-but-equal `data` object from the parent does not redraw.
  const dataKey = JSON.stringify(data);
  useEffect(() => {
    let alive = true;
    renderIdCard(JSON.parse(dataKey), showNumber).then(url => alive && setSrc(url));
    return () => { alive = false; };
  }, [dataKey, showNumber]);

  const download = async () => {
    setDownloading(true);
    try {
      const url = await renderIdCard(data, true);
      const a = document.createElement("a");
      a.href = url;
      a.download = `VNChain-ID-${data.cccdNumber.slice(-4)}.png`;
      a.click();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-[1.6rem] shadow-2xl shadow-black/60 ring-1 ring-white/10">
        {src
          ? <img src={src} alt={`Thẻ định danh số VNChain của ${data.fullName}`} className="block h-auto w-full" />
          : <div className="aspect-[1012/638] w-full animate-pulse bg-white/5" />}
      </div>
      {!previewOnly && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button onClick={() => setShowNumber(v => !v)} className="flex items-center gap-1.5 text-xs text-white/50 hover:text-white/80">
          {showNumber ? <EyeOff size={13} /> : <Eye size={13} />} {showNumber ? "Ẩn số CCCD" : "Hiện số CCCD"}
        </button>
        <button onClick={download} disabled={downloading}
          className="flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98] disabled:opacity-60">
          {downloading ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Tải ảnh thẻ (PNG)
        </button>
      </div>
      <p className="text-[11px] leading-relaxed text-white/30">
        Ảnh tải về hiển thị đầy đủ số CCCD. Chỉ chia sẻ khi cần thiết.
      </p>
      </>}
    </div>
  );
}
