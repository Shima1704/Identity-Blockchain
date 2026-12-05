'use client';

import { ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, X, CheckCircle2, AlertCircle } from 'lucide-react';

/* ── Tiêu đề trang ───────────────────────────────────────────────────── */

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-gray-600">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

/* ── Nhãn trạng thái ─────────────────────────────────────────────────── */

const TONES = {
  green: 'bg-green-100 text-green-800',
  blue: 'bg-blue-100 text-blue-800',
  yellow: 'bg-yellow-100 text-yellow-800',
  red: 'bg-red-100 text-red-800',
  gray: 'bg-gray-100 text-gray-700',
  purple: 'bg-purple-100 text-purple-800',
  orange: 'bg-orange-100 text-orange-800',
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
}

export function KycBadge({ status, step }: { status: string; step?: string }) {
  if (status === 'verified') return <Badge tone="green">Đã xác thực</Badge>;
  if (status === 'rejected') return <Badge tone="red">Bị từ chối</Badge>;
  if (step === 'cccd_done' || step === 'face_done' || status === 'processing') return <Badge tone="blue">Đang làm KYC</Badge>;
  return <Badge tone="gray">Chưa làm KYC</Badge>;
}

export function ReviewBadge({ status }: { status: string }) {
  if (status === 'pending') return <Badge tone="orange">Chờ duyệt</Badge>;
  if (status === 'approved') return <Badge tone="green">Đã duyệt</Badge>;
  if (status === 'rejected') return <Badge tone="red">Từ chối</Badge>;
  return null;
}

export function AccountBadge({ isActive, isLocked }: { isActive: boolean; isLocked?: boolean }) {
  if (!isActive) return <Badge tone="red">Vô hiệu hoá</Badge>;
  if (isLocked) return <Badge tone="yellow">Tạm khoá đăng nhập</Badge>;
  return <Badge tone="green">Hoạt động</Badge>;
}

/* ── Bộ lọc ──────────────────────────────────────────────────────────── */

export function FilterChips<T extends string>({ value, options, onChange }: {
  value: T; options: { key: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(o => (
        <button key={o.key} type="button" onClick={() => onChange(o.key)}
          className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${value === o.key ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Ô nhập chữ báo giá trị sau khi người dùng ngừng gõ 350 ms. */
export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => onChange(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text, value, onChange]);
  return (
    <div className="relative min-w-0 flex-1 basis-full sm:basis-0">
      <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
      <input value={text} onChange={e => setText(e.target.value)} placeholder={placeholder} maxLength={100}
        className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600" />
      {text && (
        <button type="button" onClick={() => { setText(''); onChange(''); }} aria-label="Xoá tìm kiếm"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700"><X className="h-4 w-4" /></button>
      )}
    </div>
  );
}

/* ── Ô chọn có tìm kiếm (ví dụ chọn tỉnh/thành) ───────────────────────── */

/** Chữ thường, bỏ dấu ("Đà Nẵng" → "da nang") để gõ không dấu vẫn tìm được. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();
}

export interface SelectOption { value: string; label: string }

/**
 * Khớp khi đoạn đã gõ nằm ở đầu một từ của tên ("nang", "ha noi", "vũng") hoặc là chữ cái đầu các từ
 * ("hcm", "hn", "brvt"). Gõ có dấu thì so đúng dấu ("Hà" không ra "Hải Phòng"), gõ không dấu thì bỏ qua dấu.
 */
function matches(label: string, query: string): boolean {
  const raw = query.toLowerCase().trim().replace(/\s+/g, ' ');
  if (!raw) return true;
  const accented = fold(raw) !== raw;
  const norm = (s: string) => (accented ? s.toLowerCase() : fold(s));
  const name = ` ${norm(label).replace(/[\-.()/]+/g, ' ').replace(/\s+/g, ' ')}`;
  if (name.includes(` ${norm(raw)}`)) return true;
  const initials = fold(label).split(/[\s\-.()/]+/).filter(Boolean).map(w => w[0]).join('');
  const q = fold(raw);
  return !q.includes(' ') && q.length >= 2 && initials.startsWith(q);
}

/**
 * Thay cho <select> khi danh sách dài: bấm vào rồi gõ để lọc (không cần dấu), dùng phím ↑ ↓ để chọn,
 * Enter để xác nhận, Esc để đóng. Các lựa chọn đứng đầu `pinned` (ví dụ "Mọi tỉnh/thành") luôn hiện.
 */
export function SearchableSelect({ value, options, onChange, ariaLabel, pinned = 0, placeholder = 'Gõ để tìm…' }: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  pinned?: number;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  const selected = options.find(o => o.value === value);
  const shown = useMemo(() => {
    const head = query ? [] : options.slice(0, pinned);
    return [...head, ...options.slice(pinned).filter(o => matches(o.label, query)), ...(query ? options.slice(0, pinned).filter(o => matches(o.label, query)) : [])];
  }, [options, pinned, query]);

  // Đóng khi bấm ra ngoài.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) close(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Giữ mục đang chọn trong vùng nhìn thấy khi dùng phím mũi tên.
  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  function openList() {
    setOpen(true);
    setQuery('');
    setActive(Math.max(0, options.findIndex(o => o.value === value)));
  }
  function close() {
    setOpen(false);
    setQuery('');
  }
  function choose(o: SelectOption) {
    if (o.value !== value) onChange(o.value);
    close();
    inputRef.current?.blur();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) { e.preventDefault(); openList(); return; }
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(shown.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) choose(shown[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close();
  }

  return (
    <div ref={boxRef} className="relative w-full sm:w-56">
      <input
        ref={inputRef}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && shown[active] ? `${id}-${active}` : undefined}
        value={open ? query : selected?.label ?? ''}
        placeholder={open ? (selected?.label ?? placeholder) : placeholder}
        onFocus={() => { if (!open) openList(); }}
        onClick={() => { if (!open) openList(); }}
        onChange={e => { setQuery(e.target.value); setActive(0); if (!open) setOpen(true); }}
        onKeyDown={onKeyDown}
        className="w-full cursor-pointer rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-8 text-sm focus:cursor-text focus:outline-none focus:ring-2 focus:ring-blue-600"
      />
      <svg className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
      {open && (
        <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label={ariaLabel}
          className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-gray-200 bg-white py-1 text-sm shadow-lg">
          {shown.length === 0 && <li className="px-3 py-2 text-gray-500">Không tìm thấy “{query}”</li>}
          {shown.map((o, i) => (
            <li key={o.value} id={`${id}-${i}`} data-index={i} role="option" aria-selected={o.value === value}
              onMouseDown={e => { e.preventDefault(); choose(o); }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 ${i === active ? 'bg-blue-50 text-blue-800' : 'text-gray-800'} ${o.value === value ? 'font-semibold' : ''}`}>
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── Phân trang ──────────────────────────────────────────────────────── */

export function Pagination({ page, pages, total, limit, onPage, onLimit }: {
  page: number; pages: number; total: number; limit: number; onPage: (p: number) => void; onLimit?: (l: number) => void;
}) {
  const from = total === 0 ? 0 : (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);
  const nums = Array.from(new Set([1, page - 1, page, page + 1, pages].filter(n => n >= 1 && n <= pages))).sort((a, b) => a - b);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 px-4 py-3 text-sm text-gray-600">
      <div className="flex items-center gap-3">
        <span>Hiển thị <b className="text-gray-900">{from.toLocaleString('vi-VN')}–{to.toLocaleString('vi-VN')}</b> / {total.toLocaleString('vi-VN')}</span>
        {onLimit && (
          <select value={limit} onChange={e => onLimit(Number(e.target.value))} aria-label="Số dòng mỗi trang"
            className="rounded-md border border-gray-300 bg-white px-2 py-1 text-sm">
            {[10, 20, 50, 100].map(n => <option key={n} value={n}>{n} / trang</option>)}
          </select>
        )}
      </div>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Trang trước"
          className="rounded-md p-1.5 hover:bg-gray-100 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
        {nums.map((n, i) => (
          <span key={n} className="flex items-center">
            {i > 0 && n - nums[i - 1] > 1 && <span className="px-1 text-gray-400">…</span>}
            <button type="button" onClick={() => onPage(n)}
              className={`min-w-8 rounded-md px-2 py-1 ${n === page ? 'bg-blue-600 font-semibold text-white' : 'hover:bg-gray-100'}`}>{n}</button>
          </span>
        ))}
        <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Trang sau"
          className="rounded-md p-1.5 hover:bg-gray-100 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

/* ── Trạng thái bảng ─────────────────────────────────────────────────── */

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="divide-y divide-gray-100">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-14 animate-pulse bg-gray-50" />)}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="px-6 py-12 text-center text-sm text-gray-500">{children}</div>;
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{children}</div>;
}

/* ── Hộp thoại có ô lý do (không bắt buộc) ───────────────────────────── */

export function ActionDialog({ title, description, confirmLabel, tone = 'blue', reason, onConfirm, onClose, children, confirmDisabled }: {
  title: string; description?: ReactNode; confirmLabel: string; tone?: 'blue' | 'red' | 'green';
  reason?: { label: string; required: boolean; minLength?: number; placeholder?: string };
  onConfirm: (reason: string) => Promise<void>; onClose: () => void; children?: ReactNode;
  /** Điều kiện thêm, ví dụ một ô bắt buộc nằm trong children. */
  confirmDisabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const min = reason?.required ? reason.minLength ?? 5 : 0;
  const ok = !reason?.required || text.trim().length >= min;
  const btn = { blue: 'bg-blue-600 hover:bg-blue-700', red: 'bg-red-600 hover:bg-red-700', green: 'bg-green-600 hover:bg-green-700' }[tone];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await onConfirm(text.trim());
    } catch (err) {
      const e = err as { response?: { data?: { message?: string | string[] } } };
      const m = e.response?.data?.message;
      setError((Array.isArray(m) ? m[0] : m) || 'Không thực hiện được, vui lòng thử lại');
      setBusy(false);
    }
  };

  return (
    // Bấm ra nền ngoài không đóng hộp thoại: bôi đen chữ rồi thả chuột ở bên ngoài
    // trước đây được tính là một cú bấm ở đó và làm mất những gì đã gõ. Đóng bằng Huỷ (hoặc Esc).
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-md rounded-xl bg-white shadow-xl">
        <div className="border-b border-gray-100 px-5 py-4">
          <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
          {description && <div className="mt-1 text-sm text-gray-600">{description}</div>}
        </div>
        <div className="space-y-3 px-5 py-4">
          {children}
          {reason && (
            <label className="block text-sm">
              <span className="font-medium text-gray-700">{reason.label}{reason.required && <span className="text-red-600"> *</span>}</span>
              <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={500} placeholder={reason.placeholder}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600" />
              {reason.required && <span className="text-xs text-gray-500">Ít nhất {min} ký tự. Nội dung được ghi vào nhật ký hoạt động.</span>}
            </label>
          )}
          {error && <ErrorBox>{error}</ErrorBox>}
        </div>
        <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-3">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100">Huỷ</button>
          <button type="button" onClick={submit} disabled={busy || !ok || confirmDisabled}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${btn}`}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}{confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Thông báo nhanh (toast) ─────────────────────────────────────────── */

/** Kết quả không tốt (hồ sơ bị sửa, mất kết nối…) hiện dạng cảnh báo thay vì dấu tích xanh. */
const WARNING_TEXT = /bị sửa|không |lỗi|thất bại|kết quả:|chưa /i;

export function useToast() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(t);
  }, [message]);
  const warning = !!message && WARNING_TEXT.test(message);
  const node = message ? (
    <div className="pointer-events-none fixed inset-x-0 top-6 z-[60] flex justify-center px-4">
      <div role="status" aria-live="polite"
        className={`pointer-events-auto flex w-full max-w-xl items-center gap-4 rounded-2xl border-l-[6px] bg-white px-6 py-5 shadow-2xl ring-1 ring-black/5 animate-[toast-in_.25s_ease-out] ${
          warning ? 'border-amber-500' : 'border-green-500'}`}>
        {warning
          ? <AlertCircle className="h-8 w-8 shrink-0 text-amber-500" />
          : <CheckCircle2 className="h-8 w-8 shrink-0 text-green-600" />}
        <p className="flex-1 text-lg font-semibold text-gray-900">{message}</p>
        <button type="button" onClick={() => setMessage(null)} aria-label="Đóng thông báo"
          className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
          <X className="h-5 w-5" />
        </button>
      </div>
    </div>
  ) : null;
  return { show: setMessage, node };
}
