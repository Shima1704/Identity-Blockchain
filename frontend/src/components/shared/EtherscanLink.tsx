import { ExternalLink } from "lucide-react";
import { explorerTxUrl } from "@/constants/chain";

/** Link "Etherscan" mở giao dịch trong tab mới; không hiện gì nếu mã giao dịch không đầy đủ. */
export function EtherscanLink({ txHash, className = "" }: { txHash: string | null | undefined; className?: string }) {
  const href = explorerTxUrl(txHash);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" title="Xem giao dịch trên Etherscan"
      className={`inline-flex items-center gap-0.5 font-sans text-xs font-medium text-blue-600 hover:text-blue-800 ${className}`}>
      Etherscan <ExternalLink size={11} />
    </a>
  );
}
