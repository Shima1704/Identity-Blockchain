import { Metadata } from 'next';
import AdminAccountPage from '@/components/admin/AdminAccountPage';

export const metadata: Metadata = { title: 'Tài khoản của tôi – VNChain' };

export default function AccountPage() {
  return <AdminAccountPage />;
}
