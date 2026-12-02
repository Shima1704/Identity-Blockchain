'use client';

import { useState } from 'react';
import { Anchor, CheckCircle2, History, Loader2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import PasswordInput from '@/components/shared/PasswordInput';
import { INTEGRITY_LABEL, IntegrityDetail, IntegrityStatus, StaffRole, adminApi, apiError, formatDateTime } from '@/services/adminApi';
import { ActionDialog, ErrorBox } from './ui';

interface Props {
  userId: string;
  role: StaffRole;
  integrity: { status: IntegrityStatus | null; checkedAt: string | null; detail: IntegrityDetail | null };
  onChanged: (message?: string) => void;
}

const CHAIN_TEXT: Record<string, string> = {
  match: 'Mã băm trên Blockchain khớp với dữ liệu hiện tại.',
  mismatch: 'Mã băm trên Blockchain KHÁC với dữ liệu hiện tại.',
  not_anchored: 'Hồ sơ chưa được ghi lên Blockchain (mạng không sẵn sàng lúc định danh).',
  chain_missing: 'Không tìm thấy hồ sơ trên mạng Blockchain đang kết nối (mạng thử nghiệm đã được khởi tạo lại).',
  unavailable: 'Không kết nối được Blockchain để đối chiếu.',
};

/** Integrity of one profile: compare with the chain, restore the trusted version, or write it to the chain. */
export default function IntegrityPanel({ userId, role, integrity, onChanged }: Props) {
  const [busy, setBusy] = useState<'' | 'check' | 'anchor'>('');
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [password, setPassword] = useState('');
  const { status, detail, checkedAt } = integrity;
  const tampered = status === 'tampered';
  const missing = status === 'not_anchored' || status === 'chain_missing';
  const tone = INTEGRITY_LABEL[status ?? 'unchecked'] ?? INTEGRITY_LABEL.unchecked;

  const run = async (kind: 'check' | 'anchor') => {
    setBusy(kind);
    setError('');
    try {
      if (kind === 'check') {
        const r = await adminApi.checkIntegrity(userId);
        onChanged(r.data.status === 'ok' ? 'Dữ liệu khớp với Blockchain' : `Kết quả: ${INTEGRITY_LABEL[r.data.status]?.label ?? r.data.status}`);
      } else {
        const r = await adminApi.anchorIdentity(userId);
        onChanged(r.data.message);
      }
    } catch (err) {
      setError(apiError(err, 'Không thực hiện được, vui lòng thử lại'));
    } finally {
      setBusy('');
    }
  };

  return (
    <section id="integrity" className={`overflow-hidden rounded-xl bg-white shadow-sm ring-1 ${tampered ? 'ring-red-300' : 'ring-gray-100'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-3">
        <h2 className="flex items-center gap-2 font-semibold text-gray-900">
          {tampered ? <ShieldAlert className="h-5 w-5 text-red-600" /> : <ShieldCheck className="h-5 w-5 text-green-600" />}
          Toàn vẹn dữ liệu
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${tone.tone}`}>{tone.label}</span>
        </h2>
        <button onClick={() => run('check')} disabled={!!busy}
          className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-50">
          {busy === 'check' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}Đối chiếu ngay
        </button>
      </div>
      <div className="space-y-3 p-5 text-sm">
        {tampered ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-900">
            <p className="font-semibold">Dữ liệu hồ sơ đã bị thay đổi ngoài hệ thống</p>
            <ul className="mt-1 list-inside list-disc space-y-0.5 text-red-800">
              {detail?.changedFields?.length ? <li>Trường bị đổi: <b>{detail.changedFields.join(', ')}</b></li> : null}
              {detail && !detail.dbMatch && <li>Dữ liệu không khớp với mã băm lưu kèm.</li>}
              {detail?.chain && <li>{CHAIN_TEXT[detail.chain]}</li>}
              {detail?.statusMatch === false && <li>Trạng thái KYC khác với trạng thái trên Blockchain.</li>}
            </ul>
            {role === 'admin' ? (
              detail?.restorable ? (
                <button onClick={() => { setPassword(''); setRestoring(true); }}
                  className="mt-3 inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">
                  <History className="h-4 w-4" />Khôi phục bản khớp Blockchain
                </button>
              ) : <p className="mt-2 text-xs">Không tìm thấy phiên bản lịch sử nào khớp với Blockchain để khôi phục tự động.</p>
            ) : <p className="mt-2 text-xs">Quản trị viên đã được thông báo và sẽ khôi phục dữ liệu.</p>}
          </div>
        ) : status === 'ok' ? (
          <p className="flex items-start gap-2 text-gray-700"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />Toàn bộ hồ sơ (8 trường CCCD) và trạng thái KYC khớp với dấu vân tay trên Blockchain.</p>
        ) : (
          <p className="text-gray-700">{CHAIN_TEXT[status ?? ''] ?? 'Chưa đối chiếu hồ sơ này.'}</p>
        )}

        {missing && role === 'admin' && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
            <p>Có thể ghi hồ sơ lên Blockchain ngay. Hệ thống chỉ ghi khi dữ liệu hiện tại còn khớp mã băm và phiên bản hợp lệ gần nhất.</p>
            <button onClick={() => run('anchor')} disabled={!!busy}
              className="mt-3 inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
              {busy === 'anchor' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Anchor className="h-4 w-4" />}Ghi lên Blockchain
            </button>
          </div>
        )}

        {error && <ErrorBox>{error}</ErrorBox>}
        <p className="text-xs text-gray-500">
          {checkedAt ? `Đối chiếu lần cuối: ${formatDateTime(checkedAt)}` : 'Chưa đối chiếu'}
          {detail?.hashVersion ? ` · mã băm phiên bản v${detail.hashVersion}${detail.hashVersion >= 3 ? ' (toàn bộ hồ sơ)' : ''}` : ''}
        </p>
      </div>

      {restoring && (
        <ActionDialog title="Khôi phục dữ liệu" confirmLabel="Khôi phục" tone="red"
          description={<>Hệ thống ghi lại phiên bản hồ sơ khớp với mã băm trên Blockchain{detail?.changedFields?.length ? <> (các trường: <b>{detail.changedFields.join(', ')}</b>)</> : null}. Thao tác được ghi vào nhật ký.</>}
          confirmDisabled={!password}
          onClose={() => setRestoring(false)}
          onConfirm={async () => {
            const r = await adminApi.restoreIntegrity(userId, password);
            setRestoring(false);
            onChanged(r.data.message);
          }}>
          <div className="text-sm">
            <label htmlFor="restore-password" className="font-medium text-gray-700">Mật khẩu quản trị viên<span className="text-red-600"> *</span></label>
            <div className="mt-1">
              <PasswordInput id="restore-password" value={password} onChange={setPassword} variant="light" autoComplete="current-password" placeholder="Nhập lại mật khẩu để xác nhận" />
            </div>
          </div>
        </ActionDialog>
      )}
    </section>
  );
}
