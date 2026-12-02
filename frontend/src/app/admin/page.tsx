import { Metadata } from 'next';
import AdminDashboard from '@/components/admin/AdminDashboard';

export const metadata: Metadata = {
  title: 'Quản trị – VNChain',
  description: 'Trang quản trị hệ thống định danh số VNChain',
};

export default function AdminPage() {
  return <AdminDashboard />;
}
