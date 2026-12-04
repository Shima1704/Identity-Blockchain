import { Metadata } from 'next';
import AdminBlockedPage from '@/components/admin/AdminBlockedPage';

export const metadata: Metadata = { title: 'Bị chặn đăng ký lại – VNChain' };

export default function BlockedPage() {
  return <AdminBlockedPage />;
}
