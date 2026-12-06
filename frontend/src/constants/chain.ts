/** Trình xem khối của mạng đang dùng (mặc định Sepolia Etherscan). Đặt NEXT_PUBLIC_EXPLORER_URL nếu đổi mạng. */
export const EXPLORER_URL = (process.env.NEXT_PUBLIC_EXPLORER_URL || "https://sepolia.etherscan.io").replace(/\/+$/, "");

const FULL_TX_HASH = /^0x[0-9a-fA-F]{64}$/;

/** Link xem giao dịch trên Etherscan; null nếu mã giao dịch không đầy đủ (ví dụ đã bị rút gọn cho quản lý). */
export function explorerTxUrl(txHash: string | null | undefined): string | null {
  return txHash && FULL_TX_HASH.test(txHash) ? `${EXPLORER_URL}/tx/${txHash}` : null;
}
