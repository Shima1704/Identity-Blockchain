'use client';

import { useEffect, useMemo, useState } from 'react';
import { MapPin, X } from 'lucide-react';
import { ProvinceStat, loadProvinces } from '@/services/adminApi';

/** "Đà Nẵng" → "da nang", to search without typing diacritics. */
export function fold(text: string): string {
  return text.replace(/[Đđ]/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Provinces visible to the signed-in staff member (all 63 for the administrator). */
export function useProvinces(refreshKey = 0) {
  const [items, setItems] = useState<ProvinceStat[] | null>(null);
  const [unknown, setUnknown] = useState<number | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadProvinces(refreshKey > 0)
      .then(r => { if (!cancelled) { setItems(r.items); setUnknown(r.unknown); } })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [refreshKey]);
  const names = useMemo(() => new Map((items ?? []).map(p => [p.code, p.name])), [items]);
  return { items, unknown, names, error };
}

export function ProvinceChips({ codes, names, max = 3 }: { codes: string[]; names: Map<string, string>; max?: number }) {
  if (!codes.length) return <span className="text-xs text-red-600">Chưa phân công</span>;
  const shown = codes.slice(0, max);
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map(c => (
        <span key={c} className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">
          <MapPin className="h-3 w-3" />{names.get(c) ?? c}
        </span>
      ))}
      {codes.length > max && <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-600" title={codes.slice(max).map(c => names.get(c) ?? c).join(', ')}>+{codes.length - max}</span>}
    </div>
  );
}

/** Searchable multi-select of provinces. */
export function ProvincePicker({ provinces, value, onChange }: {
  provinces: ProvinceStat[]; value: string[]; onChange: (codes: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const selected = new Set(value);
  const list = provinces.filter(p => !query || fold(p.name).includes(fold(query)));
  const toggle = (code: string) => onChange(selected.has(code) ? value.filter(c => c !== code) : [...value, code]);
  const names = new Map(provinces.map(p => [p.code, p.name]));

  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-medium text-gray-700">Tỉnh/thành phụ trách <span className="text-red-600">*</span></span>
        <span className="text-xs text-gray-500">Đã chọn {value.length}</span>
      </div>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map(c => (
            <button key={c} type="button" onClick={() => toggle(c)}
              className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-blue-700">
              {names.get(c) ?? c}<X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}
      <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm tỉnh/thành (gõ không dấu được)"
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600" />
      <div className="max-h-48 overflow-y-auto rounded-lg border border-gray-200">
        {list.length === 0 ? <p className="px-3 py-4 text-center text-xs text-gray-500">Không tìm thấy</p> : list.map(p => (
          <label key={p.code} className="flex cursor-pointer items-center gap-3 border-b border-gray-100 px-3 py-2 last:border-0 hover:bg-gray-50">
            <input type="checkbox" checked={selected.has(p.code)} onChange={() => toggle(p.code)} className="h-4 w-4 rounded border-gray-300 text-blue-600" />
            <span className="flex-1 text-gray-900">{p.name}</span>
            {p.managers && p.managers.some(m => m.isActive)
              ? <span className="text-xs text-gray-500">{p.managers.filter(m => m.isActive).length} quản lý</span>
              : p.managers ? <span className="text-xs text-orange-600">chưa có quản lý</span> : null}
          </label>
        ))}
      </div>
    </div>
  );
}
