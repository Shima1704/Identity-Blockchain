import { Metadata } from 'next';
import AdminIntegrityPage from '@/components/admin/AdminIntegrityPage';

export const metadata: Metadata = { title: 'Toàn vẹn dữ liệu – VNChain' };

export default function IntegrityPage() {
  return <AdminIntegrityPage />;
}
