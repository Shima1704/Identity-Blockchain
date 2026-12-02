import { Metadata } from 'next';
import AdminBlockchainPage from '@/components/admin/AdminBlockchainPage';

export const metadata: Metadata = {
  title: 'Bản ghi Blockchain – VNChain',
  description: 'View all blockchain records and DID information',
};

export default function BlockchainPage() {
  return <AdminBlockchainPage />;
}
