import { Metadata } from 'next';
import AdminLoginPage from '@/components/admin/AdminLoginPage';

export const metadata: Metadata = {
  title: 'Đăng nhập quản trị – VNChain',
  description: 'Đăng nhập trang quản trị VNChain',
};

export default function LoginPage() {
  return <AdminLoginPage />;
}
