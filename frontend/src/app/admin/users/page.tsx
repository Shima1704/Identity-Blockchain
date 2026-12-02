import { Metadata } from 'next';
import { Suspense } from 'react';
import AdminUsersPage from '@/components/admin/AdminUsersPage';

export const metadata: Metadata = {
  title: 'Quản lý người dùng – VNChain',
  description: 'Quản lý người dùng hệ thống VNChain',
};

export default function UsersPage() {
  return (
    <Suspense fallback={null}>
      <AdminUsersPage />
    </Suspense>
  );
}
