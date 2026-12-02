import { Metadata } from 'next';
import { Suspense } from 'react';
import AdminUsersPage from '@/components/admin/AdminUsersPage';

export const metadata: Metadata = { title: 'Duyệt hồ sơ – VNChain' };

export default function ReviewsPage() {
  return (
    <Suspense fallback={null}>
      <AdminUsersPage mode="review" />
    </Suspense>
  );
}
