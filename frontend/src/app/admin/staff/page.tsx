import { Metadata } from 'next';
import { Suspense } from 'react';
import AdminStaffPage from '@/components/admin/AdminStaffPage';

export const metadata: Metadata = { title: 'Tài khoản quản lý – VNChain' };

export default function StaffPage() {
  return (
    <Suspense fallback={null}>
      <AdminStaffPage />
    </Suspense>
  );
}
