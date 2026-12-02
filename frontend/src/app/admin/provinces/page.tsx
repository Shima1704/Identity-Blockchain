import { Metadata } from 'next';
import AdminProvincesPage from '@/components/admin/AdminProvincesPage';

export const metadata: Metadata = { title: 'Tỉnh/thành – VNChain' };

export default function ProvincesPage() {
  return <AdminProvincesPage />;
}
