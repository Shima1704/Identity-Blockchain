import { Metadata } from 'next';
import { Suspense } from 'react';
import AdminAuditPage from '@/components/admin/AdminAuditPage';

export const metadata: Metadata = { title: 'Nhật ký hoạt động – VNChain' };

export default function AuditPage() {
  return (
    <Suspense fallback={null}>
      <AdminAuditPage />
    </Suspense>
  );
}
