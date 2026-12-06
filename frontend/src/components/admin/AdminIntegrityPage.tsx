'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Anchor, CheckCircle2, Link2, Loader2, RefreshCw, ScrollText, ShieldAlert, ShieldCheck } from 'lucide-react';
import AdminLayout from './AdminLayout';
import {
  AUDIT_PROBLEM_LABEL, AuditChainCheck, INTEGRITY_LABEL, IntegrityIssue, IntegrityOverview, Paginated,
  adminApi, apiError, formatDateTime,
} from '@/services/adminApi';
import { useProvinces } from './provinces';
import { EmptyState, ErrorBox, FilterChips, PageHeader, Pagination, TableSkeleton, useToast } from './ui';
import { EtherscanLink } from '@/components/shared/EtherscanLink';

type IssueFilter = 'all' | 'tampered' | 'not_anchored' | 'chain_missing';

function StatusPill({ status }: { status: string | null }) {
  const s = INTEGRITY_LABEL[status ?? 'unchecked'] ?? INTEGRITY_LABEL.unchecked;
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${s.tone}`}>{s.label}</span>;
}

function Stat({ label, value, tone, hint }: { label: string; value: number; tone: string; hint: string }) {
  return (
    <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
      <p className="text-sm text-gray-600">{label}</p>
      <p className={`mt-1 text-3xl font-bold ${tone}`}>{value.toLocaleString('vi-VN')}</p>
      <p className="mt-1 text-xs text-gray-500">{hint}</p>
    </div>
  );
}

function ChainResult({ check }: { check: AuditChainCheck }) {
  const anchorText = {
    match: `khớp ${check.anchors.checked} điểm neo trên Blockchain`,
    mismatch: 'KHÔNG khớp điểm neo trên Blockchain',
    unavailable: 'chưa đối chiếu được Blockchain (mất kết nối)',
    none: 'chưa có điểm neo nào trên Blockchain',
  }[check.anchors.chain];
  return check.ok ? (
    <div className="flex items-start gap-3 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-900">
      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" />
      <div>
        <p className="font-semibold">Nhật ký nguyên vẹn</p>
        <p className="mt-0.5">{check.entries.toLocaleString('vi-VN')} mục, chuỗi mã băm liên tục, {anchorText}. Kiểm lúc {formatDateTime(check.checkedAt)}.</p>
      </div>
    </div>
  ) : (
    <div role="alert" className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
      <div>
        <p className="font-semibold">Phát hiện nhật ký bị can thiệp</p>
        <p className="mt-0.5">{AUDIT_PROBLEM_LABEL[check.problem ?? ''] ?? 'Chuỗi mã băm bị đứt'} — tại mục #{check.brokenAt}.</p>
        <p className="mt-1 text-xs text-red-800">Các mục từ #{check.brokenAt} trở đi không còn đáng tin. Kiểm tra quyền truy cập cơ sở dữ liệu và sao lưu.</p>
      </div>
    </div>
  );
}

export default function AdminIntegrityPage() {
  const { names } = useProvinces();
  const provinceName = (code: string) => names.get(code) ?? code;
  const toast = useToast();
  const [overview, setOverview] = useState<IntegrityOverview | null>(null);
  const [issues, setIssues] = useState<Paginated<IntegrityIssue> | null>(null);
  const [filter, setFilter] = useState<IssueFilter>('all');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'' | 'scan' | 'verify' | 'anchor'>('');
  const [check, setCheck] = useState<AuditChainCheck | null>(null);

  const loadOverview = useCallback(() => {
    adminApi.integrity()
      .then(r => { setOverview(r.data); setCheck(c => c ?? r.data.auditLog.lastCheck); })
      .catch(err => setError(apiError(err, 'Không tải được trạng thái toàn vẹn')));
  }, []);

  const loadIssues = useCallback(() => {
    adminApi.integrityIssues({ page, limit: 20, status: filter })
      .then(r => setIssues(r.data))
      .catch(err => setError(apiError(err, 'Không tải được danh sách hồ sơ')));
  }, [page, filter]);

  useEffect(loadOverview, [loadOverview]);
  useEffect(loadIssues, [loadIssues]);

  const run = async (kind: 'scan' | 'verify' | 'anchor') => {
    setBusy(kind);
    setError('');
    try {
      if (kind === 'scan') {
        const r = await adminApi.integrityScan();
        toast.show(`Đã kiểm ${r.data.checked} hồ sơ${r.data.counts.tampered ? ` — ${r.data.counts.tampered} hồ sơ bị sửa` : ''}`);
        loadIssues();
      } else if (kind === 'verify') {
        const r = await adminApi.verifyAuditLog();
        setCheck(r.data);
      } else {
        const r = await adminApi.anchorAuditLog();
        toast.show({
          anchored: `Đã neo nhật ký đến mục #${r.data.seq} lên Blockchain`,
          up_to_date: 'Nhật ký đã được neo đến mục mới nhất',
          unavailable: 'Không kết nối được Blockchain',
          empty: 'Nhật ký đang trống',
        }[r.data.status]);
      }
      loadOverview();
    } catch (err) {
      setError(apiError(err, 'Không thực hiện được, vui lòng thử lại'));
    } finally {
      setBusy('');
    }
  };

  const c = overview?.profiles.counts;
  const anchor = overview?.auditLog.lastAnchor;

  return (
    <AdminLayout adminOnly>
      <div className="space-y-6">
        <PageHeader title="Toàn vẹn dữ liệu"
          subtitle="Đối chiếu hồ sơ người dùng và nhật ký hoạt động với dấu vân tay đã ghi trên Blockchain, để phát hiện mọi chỉnh sửa không đi qua hệ thống." />
        {error && <ErrorBox>{error}</ErrorBox>}

        {/* ── Hồ sơ ─────────────────────────────────────────────────────── */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900"><ShieldCheck className="h-5 w-5 text-blue-600" />Hồ sơ định danh</h2>
              <p className="text-sm text-gray-600">
                {overview?.profiles.lastScan
                  ? <>Lần quét gần nhất: {formatDateTime(overview.profiles.lastScan.at)} · {overview.profiles.lastScan.checked} hồ sơ. Hệ thống tự quét định kỳ.</>
                  : 'Hệ thống tự quét định kỳ; có thể quét ngay.'}
              </p>
            </div>
            <button onClick={() => run('scan')} disabled={!!busy}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              {busy === 'scan' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}Quét ngay
            </button>
          </div>

          {c ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Khớp Blockchain" value={c.ok} tone="text-green-700" hint="Dữ liệu đúng như lúc ghi" />
              <Stat label="Bị sửa ngoài hệ thống" value={c.tampered} tone={c.tampered ? 'text-red-600' : 'text-gray-900'} hint="Cần khôi phục" />
              <Stat label="Chưa có trên Blockchain" value={c.not_anchored + c.chain_missing} tone="text-amber-700" hint="Chưa ghi hoặc mạng đã đổi" />
              <Stat label="Chưa kiểm tra được" value={c.unavailable + c.unchecked} tone="text-gray-700" hint="Mất kết nối hoặc hồ sơ mới" />
            </div>
          ) : <div className="h-28 animate-pulse rounded-xl bg-white" />}

          <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
            <div className="border-b border-gray-100 p-4">
              <FilterChips<IssueFilter> value={filter} onChange={v => { setFilter(v); setPage(1); }} options={[
                { key: 'all', label: 'Cần xử lý' }, { key: 'tampered', label: 'Bị sửa' },
                { key: 'not_anchored', label: 'Chưa ghi chuỗi' }, { key: 'chain_missing', label: 'Không có trên chuỗi' },
              ]} />
            </div>
            {!issues ? <TableSkeleton rows={4} /> : issues.items.length === 0 ? (
              <EmptyState>
                <ShieldCheck className="mx-auto mb-2 h-8 w-8 text-green-500" />
                Không có hồ sơ nào cần xử lý.
              </EmptyState>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-left text-gray-600">
                      <tr><th className="px-4 py-3 font-medium">Người dùng</th><th className="px-4 py-3 font-medium">Tỉnh/thành</th><th className="px-4 py-3 font-medium">Tình trạng</th><th className="px-4 py-3 font-medium">Trường bị đổi</th><th className="px-4 py-3 font-medium">Kiểm lúc</th><th className="px-4 py-3" /></tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {issues.items.map(i => (
                        <tr key={i.userId} className={i.status === 'tampered' ? 'bg-red-50/40' : ''}>
                          <td className="px-4 py-3">
                            <p className="font-medium text-gray-900">{i.userName || '—'}</p>
                            <p className="text-xs text-gray-500">{i.email || i.phone}</p>
                          </td>
                          <td className="px-4 py-3 text-gray-700">{i.provinceCode ? provinceName(i.provinceCode) : '—'}</td>
                          <td className="px-4 py-3"><StatusPill status={i.status} /></td>
                          <td className="px-4 py-3 text-gray-700">{i.detail?.changedFields?.length ? i.detail.changedFields.join(', ') : '—'}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-gray-600">{formatDateTime(i.checkedAt)}</td>
                          <td className="px-4 py-3 text-right">
                            <Link href={`/admin/users/${i.userId}#integrity`} className="font-medium text-blue-600 hover:text-blue-800">
                              {i.status === 'tampered' ? 'Xem & khôi phục' : 'Xem hồ sơ'}
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination page={issues.page} pages={issues.pages} total={issues.total} limit={issues.limit} onPage={setPage} />
              </>
            )}
          </div>
        </section>

        {/* ── Nhật ký hoạt động ─────────────────────────────────────────── */}
        <section className="space-y-4 rounded-xl bg-white p-5 shadow-sm ring-1 ring-gray-100">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900"><ScrollText className="h-5 w-5 text-blue-600" />Nhật ký hoạt động</h2>
              <p className="mt-1 max-w-2xl text-sm text-gray-600">
                Mỗi mục nhật ký chứa mã băm của chính nó và của mục trước (chuỗi mã băm). Sửa hay xoá một mục sẽ làm đứt chuỗi;
                điểm cuối của chuỗi được neo định kỳ lên Blockchain nên không thể viết lại toàn bộ mà không bị phát hiện.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => run('verify')} disabled={!!busy}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                {busy === 'verify' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}Kiểm chứng nhật ký
              </button>
              <button onClick={() => run('anchor')} disabled={!!busy}
                className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-50">
                {busy === 'anchor' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Anchor className="h-4 w-4" />}Neo lên Blockchain ngay
              </button>
            </div>
          </div>

          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-lg bg-gray-50 p-3"><dt className="text-gray-500">Số mục</dt><dd className="mt-0.5 font-semibold text-gray-900">{overview ? overview.auditLog.entries.toLocaleString('vi-VN') : '…'}</dd></div>
            <div className="rounded-lg bg-gray-50 p-3"><dt className="text-gray-500">Neo gần nhất</dt><dd className="mt-0.5 font-semibold text-gray-900">{anchor ? `Mục #${anchor.seq} · ${formatDateTime(anchor.createdAt)}` : 'Chưa neo'}</dd></div>
            <div className="min-w-0 rounded-lg bg-gray-50 p-3"><dt className="text-gray-500">Giao dịch neo</dt><dd className="mt-0.5 truncate font-mono text-xs text-gray-900" title={anchor?.txHash}>{anchor ? `${anchor.txHash}${anchor.blockNumber ? ` (khối ${anchor.blockNumber})` : ''}` : '—'}</dd>{anchor && <EtherscanLink txHash={anchor.txHash} className="mt-1" />}</div>
          </dl>

          {check ? <ChainResult check={check} /> : (
            <p className="text-sm text-gray-500">Chưa kiểm chứng trong phiên này. Bấm “Kiểm chứng nhật ký” để duyệt toàn bộ chuỗi và đối chiếu với Blockchain.</p>
          )}
        </section>
      </div>
      {toast.node}
    </AdminLayout>
  );
}
