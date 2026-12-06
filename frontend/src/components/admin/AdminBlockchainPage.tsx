'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import AdminLayout from './AdminLayout';
import { BlockchainRow, Paginated, adminApi, apiError, formatDateTime } from '@/services/adminApi';
import { EmptyState, ErrorBox, KycBadge, PageHeader, Pagination, SearchInput, TableSkeleton } from './ui';
import { EtherscanLink } from '@/components/shared/EtherscanLink';

const short = (v: string, n = 10) => (v.length > n * 2 + 1 ? `${v.slice(0, n + 2)}…${v.slice(-n)}` : v);

export default function AdminBlockchainPage() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Paginated<BlockchainRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    adminApi.blockchain({ page, limit, search })
      .then(r => { if (!cancelled) { setData(r.data); setError(''); } })
      .catch(err => { if (!cancelled) setError(apiError(err, 'Không tải được bản ghi')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [page, limit, search]);

  const onSearch = useCallback((v: string) => { setSearch(v); setPage(1); }, []);

  return (
    <AdminLayout adminOnly>
      <div className="space-y-5">
        <PageHeader title="Bản ghi Blockchain"
          subtitle="Định danh đã hoàn tất. Trên chuỗi chỉ có DID, mã băm HMAC và trạng thái, không có dữ liệu cá nhân." />
        <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
          <SearchInput value={search} onChange={onSearch} placeholder="Tìm theo tên, email, DID (did:vnchain:…) hoặc mã giao dịch (0x…)" />
        </div>
        {error && <ErrorBox>{error}</ErrorBox>}
        <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
          {loading && !data ? <TableSkeleton /> : data && data.items.length === 0 ? <EmptyState>Không có bản ghi phù hợp.</EmptyState> : data && (
            <>
              <div className={`overflow-x-auto ${loading ? 'opacity-50' : ''}`}>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-gray-600">
                    <tr><th className="px-4 py-3 font-medium">Người dùng</th><th className="px-4 py-3 font-medium">DID</th><th className="px-4 py-3 font-medium">KYC</th><th className="px-4 py-3 font-medium">Giao dịch</th><th className="px-4 py-3 font-medium">Xác thực lúc</th></tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.items.map(r => (
                      <tr key={r.id} className="hover:bg-gray-50">
                        <td className="px-4 py-3">
                          <Link href={`/admin/users/${r.userId}`} className="font-medium text-blue-600 hover:text-blue-800">{r.userName || r.email || '—'}</Link>
                          {r.userName && r.email && <div className="text-xs text-gray-500">{r.email}</div>}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs" title={r.did}>{short(r.did, 8)}</td>
                        <td className="px-4 py-3"><KycBadge status={r.kycStatus} /></td>
                        <td className="px-4 py-3 font-mono text-xs">
                          {r.txHash ? <span title={r.txHash}>{short(r.txHash, 6)}{r.blockNumber ? <span className="ml-1 font-sans text-gray-500">· #{r.blockNumber}</span> : null}<EtherscanLink txHash={r.txHash} className="ml-2" /></span>
                            : <span className="font-sans text-amber-700">Chưa ghi lên chuỗi</span>}
                        </td>
                        <td className="px-4 py-3 text-gray-600">{formatDateTime(r.kycVerifiedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={data.page} pages={data.pages} total={data.total} limit={data.limit}
                onPage={setPage} onLimit={l => { setLimit(l); setPage(1); }} />
            </>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
