'use client';

import { ReactNode, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft, Ban, CheckCircle2, Unlock, RotateCcw, ScrollText, ShieldAlert, Trash2, XCircle,
} from 'lucide-react';
import AdminLayout, { useStaff } from './AdminLayout';
import VNChainIdCard from '@/components/dashboard/VNChainIdCard';
import IntegrityPanel from './IntegrityPanel';
import PasswordInput from '@/components/shared/PasswordInput';
import { OCR_FIELD_LABELS } from '@/utils/cccdFields';
import { REVIEW_REASON_LABEL, UserDetail, adminApi, apiError, formatDateTime, fullName } from '@/services/adminApi';
import { AccountBadge, ActionDialog, ErrorBox, KycBadge, ReviewBadge, useToast } from './ui';
import { EtherscanLink } from '@/components/shared/EtherscanLink';

type Dialog = 'approve' | 'reject' | 'disable' | 'enable' | 'unlock' | 'delete' | null;

/** Số CCCD luôn che 4 số cuối; bấm "Hiện" mới lấy đủ 12 số và việc đó được ghi vào nhật ký hoạt động. */
function CccdNumber({ userId, masked }: { userId: string; masked: string | null }) {
  const [full, setFull] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const reveal = async () => {
    setBusy(true); setErr('');
    try { setFull((await adminApi.revealCccd(userId)).data.cccd_number); }
    catch (e) { setErr(apiError(e, 'Không lấy được số CCCD')); }
    finally { setBusy(false); }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="font-mono">{full ?? masked}</span>
      {full ? (
        <button type="button" onClick={() => setFull(null)} className="text-xs font-medium text-blue-600 hover:underline">Ẩn</button>
      ) : (
        <button type="button" onClick={reveal} disabled={busy} title="Việc xem đủ số được ghi vào nhật ký hoạt động"
          className="text-xs font-medium text-blue-600 hover:underline disabled:opacity-50">{busy ? 'Đang lấy…' : 'Hiện'}</button>
      )}
      {err && <span className="text-xs text-red-600">{err}</span>}
    </span>
  );
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</dt>
      <dd className="mt-1 break-words text-sm text-gray-900">{children || '—'}</dd>
    </div>
  );
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
      <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3">
        <h2 className="font-semibold text-gray-900">{title}</h2>{action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export default function AdminUserDetailPage({ userId }: { userId: string }) {
  const router = useRouter();
  const me = useStaff();
  const toast = useToast();
  const [user, setUser] = useState<UserDetail | null>(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [allowReRegister, setAllowReRegister] = useState<boolean | null>(null);
  // Object URL của ảnh thẻ; nhân viên xem thẻ định danh số VNChain, không bao giờ xem ảnh CCCD thật.
  const [photo, setPhoto] = useState<string | null>(null);

  const load = useCallback(() => {
    adminApi.user(userId).then(r => setUser(r.data)).catch(err => setError(apiError(err, 'Không tải được hồ sơ')));
  }, [userId]);
  useEffect(load, [load]);
  const hasPhoto = !!user?.identity?.photoSource;
  useEffect(() => {
    if (!hasPhoto) return;
    let url: string | null = null;
    let cancelled = false;
    adminApi.cardPhoto(userId)
      .then(r => { if (!cancelled) { url = URL.createObjectURL(r.data); setPhoto(url); } })
      .catch(() => {});
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [userId, hasPhoto]);

  const done = (message?: string) => {
    setDialog(null);
    if (message) toast.show(message);
    load();
  };

  if (!user) {
    return (
      <AdminLayout>
        {error ? (
          <div className="space-y-4">
            <ErrorBox>{error}</ErrorBox>
            <Link href="/admin/users" className="inline-flex items-center gap-2 text-sm font-medium text-blue-600 hover:text-blue-800">
              <ArrowLeft className="h-4 w-4" />Về danh sách người dùng
            </Link>
          </div>
        ) : <div className="h-96 animate-pulse rounded-xl bg-gray-200" />}
      </AdminLayout>
    );
  }

  const id = user.identity;
  const p = id?.profile;
  const canApprove = id?.kycStatus === 'verified' && id.reviewStatus === 'pending';
  const canReject = id?.kycStatus === 'verified';

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <button onClick={() => router.back()} aria-label="Quay lại" className="mt-1 rounded-lg p-1.5 text-gray-600 hover:bg-gray-200"><ArrowLeft className="h-5 w-5" /></button>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{p?.full_name || fullName(user)}</h1>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <AccountBadge isActive={user.isActive} isLocked={user.isLocked} />
                {id ? <KycBadge status={id.kycStatus} step={id.kycStep} /> : <KycBadge status="pending" />}
                {id && <ReviewBadge status={id.reviewStatus} />}
                {id?.integrity?.status === 'tampered' && (
                  <a href="#integrity" className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                    <ShieldAlert className="h-3.5 w-3.5" />Dữ liệu bị sửa
                  </a>
                )}
              </div>
            </div>
          </div>
          {me?.role === 'admin' && (
            <Link href={`/admin/audit?targetId=${user.id}`} className="inline-flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-medium text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50">
              <ScrollText className="h-4 w-4" />Lịch sử thao tác trên tài khoản
            </Link>
          )}
        </div>

        {id?.reviewStatus === 'pending' && id.kycStatus === 'verified' && (
          <div className="rounded-xl border border-orange-200 bg-orange-50 p-4">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-orange-600" />
              <div className="flex-1">
                <p className="font-semibold text-orange-900">Hồ sơ đang chờ duyệt</p>
                <ul className="mt-1 list-inside list-disc text-sm text-orange-800">
                  {id.reviewReasons.map(r => <li key={r}>{REVIEW_REASON_LABEL[r] ?? r}</li>)}
                </ul>
                <p className="mt-2 text-sm text-orange-800">Đối chiếu thẻ định danh và thông tin bên dưới trước khi quyết định.</p>
              </div>
            </div>
          </div>
        )}
        {id?.reviewStatus === 'rejected' && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <p className="font-semibold">Hồ sơ đã bị từ chối bởi @{id.reviewedBy} lúc {formatDateTime(id.reviewedAt)}</p>
            {id.reviewNote && <p className="mt-1">Lý do: {id.reviewNote}</p>}
          </div>
        )}
        {id?.reviewStatus === 'approved' && (
          <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">
            Đã duyệt bởi @{id.reviewedBy} lúc {formatDateTime(id.reviewedAt)}{id.reviewNote ? ` · Ghi chú: ${id.reviewNote}` : ''}
          </div>
        )}

        <div className="flex flex-wrap gap-2 rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
          {canApprove && (
            <button onClick={() => setDialog('approve')} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700">
              <CheckCircle2 className="h-4 w-4" />Duyệt hồ sơ
            </button>
          )}
          {canReject && (
            <button onClick={() => setDialog('reject')} className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">
              <XCircle className="h-4 w-4" />Từ chối hồ sơ
            </button>
          )}
          {user.isActive ? (
            <button onClick={() => setDialog('disable')} className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-50">
              <Ban className="h-4 w-4" />Vô hiệu hoá tài khoản
            </button>
          ) : (
            <button onClick={() => setDialog('enable')} className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-green-700 ring-1 ring-green-200 hover:bg-green-50">
              <RotateCcw className="h-4 w-4" />Kích hoạt lại tài khoản
            </button>
          )}
          {user.isLocked && (
            <button onClick={() => setDialog('unlock')} className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50">
              <Unlock className="h-4 w-4" />Mở khoá đăng nhập
            </button>
          )}
          {me?.role === 'admin' && (
            <button onClick={() => { setAdminPassword(''); setDialog('delete'); }}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-50 sm:ml-auto">
              <Trash2 className="h-4 w-4" />Xoá tài khoản
            </button>
          )}
          <p className="w-full text-xs text-gray-500">Mọi thao tác, kể cả việc mở trang này, đều được ghi vào nhật ký hoạt động.</p>
        </div>

        <div className="grid gap-5 xl:grid-cols-2">
          <Section title="Tài khoản">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Họ tên đăng ký">{fullName(user)}</Field>
              <Field label="Email">{user.email}</Field>
              <Field label="Số điện thoại">{user.phone}</Field>
              <Field label="Ngày tạo">{formatDateTime(user.createdAt)}</Field>
              <Field label="Đăng nhập cuối">{formatDateTime(user.lastLoginAt)}</Field>
              <Field label="Sai mật khẩu liên tiếp">{String(user.loginAttempts)}</Field>
              <Field label="Mã tài khoản" wide><span className="font-mono text-xs">{user.id}</span></Field>
            </dl>
          </Section>

          <Section title="Định danh">
            {!id ? <p className="text-sm text-gray-500">Người dùng chưa bắt đầu KYC.</p> : (
              <dl className="grid gap-4 sm:grid-cols-2">
                <Field label="Tỉnh/thành quản lý">
                  {id.provinceName
                    ? <>{id.provinceName}<span className="ml-1 text-xs text-gray-500">({id.provinceSource === 'cccd' ? 'theo mã tỉnh trên số CCCD' : 'theo nơi thường trú'})</span></>
                    : <span className="text-gray-500">Chưa xác định (chỉ quản trị viên xử lý)</span>}
                </Field>
                <Field label="Bước KYC">{({ not_started: 'Chưa bắt đầu', cccd_done: 'Đã quét CCCD', face_done: 'Đã quét khuôn mặt', completed: 'Hoàn tất' } as Record<string, string>)[id.kycStep] ?? id.kycStep}</Field>
                <Field label="Thời điểm xác thực">{formatDateTime(id.kycVerifiedAt)}</Field>
                <Field label="Điểm KYC">{id.kycScore != null ? `${Math.round(id.kycScore)}/100` : null}</Field>
                <Field label="Độ tương đồng khuôn mặt">{id.faceMatchScore != null ? id.faceMatchScore.toFixed(2) : null}</Field>
                <Field label="Trường CCCD sửa tay" wide>
                  {id.ocrEditedFields.length
                    ? <span className="font-medium text-amber-700">{id.ocrEditedFields.map(f => OCR_FIELD_LABELS[f] ?? f).join(', ')}</span>
                    : 'Không có (giữ nguyên kết quả OCR)'}
                </Field>
                <Field label="DID" wide>
                  <span className="font-mono text-xs">{id.did}</span>
                  {id.chainIdsShortened && id.did && <span className="ml-2 text-xs text-gray-500">(rút gọn, chỉ quản trị viên xem được đầy đủ)</span>}
                </Field>
                <Field label="Mã giao dịch" wide>{id.txHash ? <span className="font-mono text-xs">{id.txHash}{id.blockNumber ? ` · block #${id.blockNumber}` : ''} <EtherscanLink txHash={id.txHash} className="ml-1" /></span> : 'Chưa ghi lên Blockchain'}</Field>
              </dl>
            )}
          </Section>
        </div>

        {id?.integrity && me && (
          <IntegrityPanel userId={user.id} role={me.role} integrity={id.integrity} onChanged={done} />
        )}

        {p && (
          <Section title="Thẻ định danh số VNChain">
            <div className="grid gap-6 xl:grid-cols-[minmax(0,560px)_1fr]">
              <div className="space-y-2">
                <VNChainIdCard previewOnly data={{
                  fullName: p.full_name ?? '',
                  cccdNumber: p.cccd_number ?? '',
                  dob: p.dob ?? '',
                  age: p.age,
                  gender: p.gender ?? '',
                  hometown: p.hometown ?? '',
                  address: p.address ?? '',
                  issuedAt: user.createdAt,
                  validUntil: p.cccd_expiry ?? '',
                  photo,
                }} />
                <p className="text-xs text-gray-500">
                  {id?.kycStatus === 'rejected'
                    ? 'Hồ sơ đã bị từ chối: thẻ này không còn hiệu lực với người dùng.'
                    : id?.photoSource === 'card' ? 'Thẻ do VNChain cấp, ảnh là ảnh thẻ người dùng đã xác nhận (đã đối chiếu với CCCD khi tải lên).'
                    : id?.photoSource === 'face' ? 'Người dùng chưa thêm ảnh thẻ: thẻ tạm dùng ảnh chụp lúc xác thực khuôn mặt (đã khớp với CCCD).'
                    : 'Người dùng chưa thêm ảnh thẻ nên thẻ hiện chữ viết tắt họ tên.'}
                </p>
              </div>
              <dl className="grid content-start gap-4 sm:grid-cols-2">
                <Field label="Họ tên">{p.full_name}</Field>
                <Field label="Số CCCD"><CccdNumber userId={user.id} masked={p.cccd_number} /></Field>
                <Field label="Ngày sinh">{p.dob}{p.age != null ? ` (${p.age} tuổi)` : ''}</Field>
                <Field label="Giới tính">{p.gender}</Field>
                <Field label="Quốc tịch">{p.nationality}</Field>
                <Field label="Có giá trị đến">{p.cccd_expiry}</Field>
                <Field label="Quê quán" wide>{p.hometown}</Field>
                <Field label="Nơi thường trú" wide>{p.address}</Field>
              </dl>
            </div>
          </Section>
        )}
      </div>

      {dialog === 'approve' && (
        <ActionDialog title="Duyệt hồ sơ" confirmLabel="Duyệt" tone="green"
          description="Xác nhận bạn đã đối chiếu thẻ định danh và thông tin, hồ sơ hợp lệ."
          reason={{ label: 'Ghi chú (không bắt buộc)', required: false }}
          onClose={() => setDialog(null)}
          onConfirm={async note => { await adminApi.review(user.id, 'approve', note); done('Đã duyệt hồ sơ'); }} />
      )}
      {dialog === 'reject' && (
        <ActionDialog title="Từ chối hồ sơ" confirmLabel="Từ chối" tone="red"
          description={<>Định danh của người dùng sẽ không còn hiệu lực, trạng thái KYC trên Blockchain chuyển sang <b>Rejected</b>. Người dùng sẽ thấy lý do bạn nhập.</>}
          reason={{ label: 'Lý do từ chối', required: true, placeholder: 'Ví dụ: Thông tin họ tên đã sửa tay không khớp với thông tin trên thẻ' }}
          onClose={() => setDialog(null)}
          onConfirm={async note => { await adminApi.review(user.id, 'reject', note); done('Đã từ chối hồ sơ'); }} />
      )}
      {dialog === 'disable' && (
        <ActionDialog title="Vô hiệu hoá tài khoản" confirmLabel="Vô hiệu hoá" tone="red"
          description="Người dùng bị đăng xuất ngay và không đăng nhập được cho đến khi được kích hoạt lại."
          reason={{ label: 'Lý do', required: true }}
          onClose={() => setDialog(null)}
          onConfirm={async reason => { await adminApi.setUserActive(user.id, false, reason); done('Đã vô hiệu hoá tài khoản'); }} />
      )}
      {dialog === 'enable' && (
        <ActionDialog title="Kích hoạt lại tài khoản" confirmLabel="Kích hoạt" tone="green"
          reason={{ label: 'Ghi chú (không bắt buộc)', required: false }}
          onClose={() => setDialog(null)}
          onConfirm={async reason => { await adminApi.setUserActive(user.id, true, reason); done('Đã kích hoạt lại tài khoản'); }} />
      )}
      {dialog === 'unlock' && (
        <ActionDialog title="Mở khoá đăng nhập" confirmLabel="Mở khoá"
          description="Tài khoản đang bị khoá tạm do nhập sai mật khẩu nhiều lần. Chỉ mở khoá khi đã xác minh đúng chủ tài khoản."
          onClose={() => setDialog(null)}
          onConfirm={async () => { await adminApi.unlockUser(user.id); done('Đã mở khoá đăng nhập'); }} />
      )}
      {dialog === 'delete' && (
        <ActionDialog title="Xoá tài khoản" confirmLabel="Xoá vĩnh viễn" tone="red"
          description={<>Xoá <b>{user.email || user.phone}</b> và <b>toàn bộ dữ liệu</b>: thông tin CCCD, hồ sơ định danh, ảnh CCCD, ảnh khuôn mặt, ảnh thẻ. DID trên Blockchain bị thu hồi. <b>Không thể hoàn tác.</b>{user.email ? <> Người dùng sẽ nhận email báo lý do.</> : null}</>}
          reason={{ label: 'Lý do xoá (gửi cho người dùng)', required: true, minLength: 3, placeholder: 'Ví dụ: Người dùng yêu cầu xoá tài khoản' }}
          confirmDisabled={!adminPassword || allowReRegister === null}
          onClose={() => { setDialog(null); setAllowReRegister(null); }}
          onConfirm={async reason => {
            const { data } = await adminApi.deleteUser(user.id, adminPassword, reason, allowReRegister!);
            try { sessionStorage.setItem('adminToast', data.message); } catch {}
            setDialog(null);
            router.replace('/admin/users?deleted=1');
          }}>
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 font-medium text-gray-700">Đăng ký lại<span className="text-red-600"> *</span></legend>
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-gray-200 p-3 has-[:checked]:border-blue-500 has-[:checked]:bg-blue-50">
              <input type="radio" name="reregister" className="mt-0.5" checked={allowReRegister === true} onChange={() => setAllowReRegister(true)} />
              <span><b className="text-gray-900">Cho phép đăng ký lại</b><br /><span className="text-gray-500">Người dùng có thể tạo tài khoản mới bằng chính email, số điện thoại và CCCD này.</span></span>
            </label>
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-gray-200 p-3 has-[:checked]:border-red-500 has-[:checked]:bg-red-50">
              <input type="radio" name="reregister" className="mt-0.5" checked={allowReRegister === false} onChange={() => setAllowReRegister(false)} />
              <span><b className="text-gray-900">Không cho phép đăng ký lại</b><br /><span className="text-gray-500">Chặn email, số điện thoại và số CCCD này. Có thể gỡ chặn sau ở trang <i>Bị chặn</i>.</span></span>
            </label>
          </fieldset>
          <div className="text-sm">
            <label htmlFor="delete-password" className="font-medium text-gray-700">Mật khẩu quản trị viên<span className="text-red-600"> *</span></label>
            <div className="mt-1">
              <PasswordInput id="delete-password" value={adminPassword} onChange={setAdminPassword} variant="light" autoComplete="current-password" placeholder="Nhập lại mật khẩu để xác nhận" />
            </div>
          </div>
        </ActionDialog>
      )}
      {toast.node}
    </AdminLayout>
  );
}
