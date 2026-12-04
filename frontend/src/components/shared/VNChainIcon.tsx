"use client";

/**
 * Biểu tượng lục giác VNChain. Màu đi theo giao diện (globals.css): nền tối → lục giác trắng,
 * giao diện sáng → lục giác đen; vùng "theme-locked" giữ màu gốc.
 */
export default function VNChainIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <polygon points="24,2 44,13 44,35 24,46 4,35 4,13" className="fill-white" />
      <circle cx="16" cy="24" r="5" fill="none" strokeWidth="2.5" className="stroke-panel-3" />
      <circle cx="32" cy="24" r="5" fill="none" strokeWidth="2.5" className="stroke-panel-3" />
      <line x1="21" y1="24" x2="27" y2="24" strokeWidth="2.5" className="stroke-panel-3" />
      <circle cx="24" cy="13" r="2.5" fill="#f5a623" />
      <circle cx="24" cy="35" r="2.5" fill="#f5a623" />
    </svg>
  );
}
