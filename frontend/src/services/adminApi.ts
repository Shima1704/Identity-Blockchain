import axios from "axios";

import { API_BASE, createRefresher, shouldRetry } from "./session";
const TOKEN_KEY = "adminToken";
const PROFILE_KEY = "staffProfile";

export type StaffRole = "admin" | "manager";

export interface StaffProfile {
  id: string;
  username: string;
  fullName: string;
  role: StaffRole;
  mustChangePassword: boolean;
  /** Mã các tỉnh mà người quản lý phụ trách; null với quản trị viên (tất cả). */
  provinces: string[] | null;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface DashboardStats {
  total_users: number;
  active_users: number;
  kyc_verified: number;
  kyc_pending: number;
  kyc_rejected: number;
  review_pending: number;
  blockchain_records: number;
  new_today: number;
  provinces: string[] | null;
  staff?: { total: number; active: number };
}

export interface ProvinceStat {
  code: string;
  name: string;
  kind: string;
  users: number;
  verified: number;
  reviewPending: number;
  /** Chỉ quản trị viên. */
  managers?: { id: string; username: string; fullName: string; isActive: boolean }[];
}

export interface BulkCreated {
  provinceCode: string;
  province: string;
  username: string;
  fullName: string;
  password: string;
}

export interface UserRow {
  id: string;
  email: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  isActive: boolean;
  isLocked: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  kycStep: string;
  kycStatus: string;
  reviewStatus: string;
  reviewReasons: string[] | null;
  provinceCode: string | null;
  integrityStatus: IntegrityStatus | null;
}

export interface UserDetail {
  id: string;
  email: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  isActive: boolean;
  isLocked: boolean;
  loginAttempts: number;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  identity: {
    kycStep: string;
    kycStatus: string;
    did: string | null;
    kycScore: number | null;
    faceMatchScore: number | null;
    kycVerifiedAt: string | null;
    ocrEditedFields: string[];
    reviewStatus: string;
    reviewReasons: string[];
    reviewNote: string | null;
    reviewedBy: string | null;
    reviewedAt: string | null;
    txHash: string | null;
    blockNumber: number | null;
    hasCardPhoto: boolean;
    /** "face": chưa có ảnh thẻ, thẻ hiển thị ảnh chân dung lúc xác thực khuôn mặt. */
    photoSource: "card" | "face" | null;
    provinceCode: string | null;
    provinceName: string | null;
    provinceSource: string | null;
    /** true với quản lý: did / txHash đã được máy chủ rút gọn. */
    chainIdsShortened?: boolean;
    integrity: { status: IntegrityStatus | null; checkedAt: string | null; detail: IntegrityDetail | null } | null;
    profile: {
      full_name: string | null; dob: string | null; age: number | null; gender: string | null;
      hometown: string | null; address: string | null; nationality: string | null;
      cccd_number: string | null; cccd_expiry: string | null;
    } | null;
  } | null;
}

export type IntegrityStatus = "ok" | "tampered" | "not_anchored" | "chain_missing" | "unavailable";

export interface IntegrityDetail {
  dbMatch: boolean;
  chain: string;
  statusMatch?: boolean;
  hashVersion: number;
  changedFields: string[];
  restorable: boolean;
}

export interface IntegrityResult extends Omit<IntegrityDetail, "statusMatch"> {
  status: IntegrityStatus;
  statusMatch: boolean | null;
  checkedAt: string;
}

export interface IntegrityIssue {
  userId: string;
  status: IntegrityStatus;
  checkedAt: string | null;
  detail: IntegrityDetail | null;
  provinceCode: string | null;
  kycStatus: string;
  userName: string;
  email: string | null;
  phone: string | null;
}

export interface AuditChainCheck {
  ok: boolean;
  entries: number;
  brokenAt: number | null;
  problem: "modified" | "deleted" | "anchor_mismatch" | "anchored_entry_missing" | null;
  anchors: { checked: number; latestSeq: number | null; chain: "match" | "mismatch" | "unavailable" | "none" };
  checkedAt: string;
}

export interface IntegrityOverview {
  profiles: {
    counts: Record<IntegrityStatus | "unchecked", number>;
    total: number;
    lastScan: { at: string; checked: number; counts: Record<string, number> } | null;
  };
  auditLog: {
    entries: number;
    lastAnchor: { seq: string; hash: string; txHash: string; blockNumber: string | null; createdAt: string } | null;
    lastCheck: AuditChainCheck | null;
  };
}

export interface BlockchainRow {
  id: string;
  userId: string;
  did: string;
  kycStatus: string;
  txHash: string | null;
  blockNumber: number | null;
  kycVerifiedAt: string | null;
  provinceCode: string | null;
  userName: string;
  email: string | null;
}

export interface StaffRow {
  id: string;
  username: string;
  fullName: string;
  role: StaffRole;
  isActive: boolean;
  mustChangePassword: boolean;
  locked: boolean;
  provinceCodes: string[];
  deletedAt: string | null;
  deletedReason: string | null;
  deletedBy: string | null;
  lastLoginAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface StaffNotification {
  id: string;
  kind: "warning" | "info" | "account_deleted" | "integrity" | "contact_changed";
  title: string;
  message: string;
  createdBy: string;
  createdAt: string;
  readAt: string | null;
}

export interface AuditRow {
  id: string;
  actorId: string | null;
  actorUsername: string;
  actorRole: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

/** Một tài khoản đã xoá không được đăng ký lại (chỉ giữ nhãn đã che). */
export interface BlockedRow {
  id: string;
  label: string;
  reason: string;
  createdBy: string;
  createdAt: string;
  liftedAt: string | null;
  liftedBy: string | null;
}

/* ── Lưu phiên ───────────────────────────────────────────────────────── */

export function getStaffProfile(): StaffProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? (JSON.parse(raw) as StaffProfile) : null;
  } catch {
    return null;
  }
}

export function saveStaffSession(token: string, profile: StaffProfile) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {}
}

export function clearStaffSession() {
  provinceCache = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(PROFILE_KEY);
  } catch {}
}

export function hasStaffToken(): boolean {
  try {
    return !!localStorage.getItem(TOKEN_KEY);
  } catch {
    return false;
  }
}

/* ── HTTP client ─────────────────────────────────────────────────────── */

const http = axios.create({ baseURL: `${API_BASE}/api/admin`, timeout: 20_000 });

const readStaffToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};

const refreshStaff = createRefresher("/api/admin/refresh", {
  get: readStaffToken,
  set: (data) => saveStaffSession(data.access_token, data.staff),
});

http.interceptors.request.use(config => {
  const token = readStaffToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

http.interceptors.response.use(
  res => res,
  async err => {
    const url: string = err.config?.url ?? "";
    // 401 ngoài các form đăng nhập/mật khẩu nghĩa là access token hết hạn (làm mới một lần) hoặc
    // phiên đã kết thúc (hết hạn, bị vô hiệu hoá, bị đặt lại mật khẩu).
    if (err.response?.status !== 401 || /^\/?(login|me\/password|refresh|logout)$/.test(url) || typeof window === "undefined") {
      return Promise.reject(err);
    }
    if (shouldRetry(err)) {
      const sent = String(err.config.headers?.Authorization ?? "").replace(/^Bearer /, "") || null;
      const token = await refreshStaff(sent);
      if (token) {
        err.config.__retried = true;
        err.config.headers.Authorization = `Bearer ${token}`;
        return http.request(err.config);
      }
    }
    clearStaffSession();
    window.location.href = "/admin/login?expired=1";
    return Promise.reject(err);
  },
);

type Query = Record<string, string | number | undefined>;
const clean = (q: Query) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== "" && v !== "all"));

export const adminApi = {
  login: (username: string, password: string) =>
    http.post<{ access_token: string; staff: StaffProfile }>("/login", { username, password }),
  me: () => http.get<StaffProfile>("/me"),
  /** Kết thúc phiên nhân viên của trình duyệt này trên máy chủ và xoá cookie HttpOnly. */
  logout: () => http.post<{ message: string }>("/logout", null, { timeout: 8_000 }),
  changePassword: (currentPassword: string, newPassword: string) =>
    http.post<{ message: string; access_token: string; staff: StaffProfile }>("/me/password", { currentPassword, newPassword }),

  dashboard: () => http.get<DashboardStats>("/dashboard"),
  provinces: () => http.get<{ items: ProvinceStat[]; unknown: number | null }>("/provinces"),
  users: (q: Query) => http.get<Paginated<UserRow>>("/users", { params: clean(q) }),
  user: (id: string) => http.get<UserDetail>(`/users/${id}`),
  revealCccd: (id: string) => http.post<{ cccd_number: string }>(`/users/${id}/reveal-cccd`),
  /** Ảnh chân dung trên thẻ định danh số VNChain của người dùng (nhân viên không bao giờ xem ảnh CCCD thật). */
  cardPhoto: (id: string) => http.get<Blob>(`/users/${id}/card-photo`, { responseType: "blob" }),
  review: (id: string, decision: "approve" | "reject", note?: string) =>
    http.post<{ message: string }>(`/users/${id}/review`, { decision, note: note || undefined }),
  setUserActive: (id: string, active: boolean, reason?: string) =>
    http.post<{ message: string }>(`/users/${id}/status`, { active, reason: reason || undefined }),
  unlockUser: (id: string) => http.post<{ message: string }>(`/users/${id}/unlock`),
  blockchain: (q: Query) => http.get<Paginated<BlockchainRow>>("/blockchain", { params: clean(q) }),

  staff: (q: Query) => http.get<Paginated<StaffRow>>("/staff", { params: clean(q) }),
  createStaff: (username: string, fullName: string, password: string, provinceCodes: string[]) =>
    http.post<StaffRow>("/staff", { username, fullName, password, provinceCodes }),
  bulkCreateStaff: (provinceCodes?: string[]) =>
    http.post<{ created: BulkCreated[]; skipped: number; message: string }>("/staff/bulk", { provinceCodes }, { timeout: 120_000 }),
  setStaffProvinces: (id: string, provinceCodes: string[]) => http.post<StaffRow>(`/staff/${id}/provinces`, { provinceCodes }),
  deleteStaff: (id: string, adminPassword: string, reason: string) =>
    http.post<{ message: string }>(`/staff/${id}/delete`, { adminPassword, reason }),
  notifyStaff: (id: string, kind: "warning" | "info", message: string) =>
    http.post<{ message: string }>(`/staff/${id}/notify`, { kind, message }),
  myNotifications: () => http.get<{ items: StaffNotification[]; unread: number }>("/me/notifications"),
  markNotificationsRead: (id?: string) => http.post<{ unread: number }>("/me/notifications/read", id ? { id } : {}),
  setStaffActive: (id: string, active: boolean, reason?: string) =>
    http.post<StaffRow>(`/staff/${id}/status`, { active, reason: reason || undefined }),
  resetStaffPassword: (id: string, password: string) =>
    http.post<{ message: string }>(`/staff/${id}/reset-password`, { password }),
  audit: (q: Query) => http.get<Paginated<AuditRow>>("/audit", { params: clean(q) }),

  integrity: () => http.get<IntegrityOverview>("/integrity"),
  integrityIssues: (q: Query) => http.get<Paginated<IntegrityIssue>>("/integrity/issues", { params: clean(q) }),
  integrityScan: () => http.post<{ at: string; checked: number; counts: Record<string, number> }>("/integrity/scan", {}, { timeout: 300_000 }),
  checkIntegrity: (id: string) => http.post<IntegrityResult>(`/users/${id}/integrity/check`),
  restoreIntegrity: (id: string, adminPassword: string) =>
    http.post<{ message: string; changed: string[]; result: IntegrityResult }>(`/users/${id}/integrity/restore`, { adminPassword }),
  /** reason được gửi email cho người dùng; allowReRegister=false chặn email, số điện thoại và CCCD của họ. */
  deleteUser: (id: string, adminPassword: string, reason: string, allowReRegister: boolean) =>
    http.post<{ message: string; files: number; emailed: boolean }>(`/users/${id}/delete`, { adminPassword, reason, allowReRegister }),
  blocked: (all = false) => http.get<BlockedRow[]>("/blocked", { params: all ? { all: 1 } : {} }),
  liftBlock: (id: string) => http.post<{ message: string }>(`/blocked/${id}/lift`),
  anchorIdentity: (id: string) =>
    http.post<{ message: string; txHash: string; blockNumber: number; result: IntegrityResult }>(`/users/${id}/integrity/anchor`, {}, { timeout: 60_000 }),
  verifyAuditLog: () => http.post<AuditChainCheck>("/audit/verify", {}, { timeout: 300_000 }),
  anchorAuditLog: () => http.post<{ status: "anchored" | "up_to_date" | "unavailable" | "empty"; seq?: number; txHash?: string }>("/audit/anchor", {}, { timeout: 60_000 }),
};

export const INTEGRITY_LABEL: Record<string, { label: string; tone: string }> = {
  ok:            { label: "Khớp Blockchain",       tone: "bg-green-100 text-green-800" },
  tampered:      { label: "Bị sửa ngoài hệ thống", tone: "bg-red-100 text-red-800" },
  not_anchored:  { label: "Chưa ghi Blockchain",   tone: "bg-amber-100 text-amber-800" },
  chain_missing: { label: "Không có trên chuỗi",   tone: "bg-amber-100 text-amber-800" },
  unavailable:   { label: "Chưa kiểm tra được",    tone: "bg-gray-100 text-gray-700" },
  unchecked:     { label: "Chưa kiểm tra",         tone: "bg-gray-100 text-gray-700" },
};

export const AUDIT_PROBLEM_LABEL: Record<string, string> = {
  modified: "Một mục nhật ký đã bị sửa nội dung",
  deleted: "Một mục nhật ký đã bị xoá (đứt số thứ tự)",
  anchor_mismatch: "Nhật ký không khớp với điểm neo trên Blockchain (bị viết lại)",
  anchored_entry_missing: "Mục nhật ký đã neo trên Blockchain không còn trong cơ sở dữ liệu",
};

/* ── Hàm hiển thị ────────────────────────────────────────────────────── */

export function apiError(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string | string[] }; status?: number } };
  const m = e.response?.data?.message;
  if (Array.isArray(m)) return m[0];
  if (m) return m;
  if (e.response?.status === 429) return "Thao tác quá nhanh, vui lòng thử lại sau.";
  return fallback;
}

export const ROLE_LABEL: Record<string, string> = { admin: "Quản trị viên", manager: "Quản lý", user: "Người dùng" };

export const KYC_LABEL: Record<string, string> = {
  verified: "Đã xác thực", rejected: "Bị từ chối", processing: "Đang làm KYC", pending: "Chưa làm KYC",
};

export const REVIEW_REASON_LABEL: Record<string, string> = {
  face_review: "Khuôn mặt ở mức cần xem lại",
  ocr_edited: "Người dùng sửa tay thông tin CCCD",
};

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  login: "Đăng nhập",
  login_failed: "Đăng nhập thất bại",
  password_changed: "Đổi mật khẩu",
  view_user: "Xem hồ sơ người dùng",
  view_cccd_number: "Hiện đủ số CCCD",
  view_cccd_image: "Xem ảnh CCCD (cũ)",
  kyc_approved: "Duyệt hồ sơ KYC",
  kyc_rejected: "Từ chối hồ sơ KYC",
  user_disabled: "Vô hiệu hoá người dùng",
  user_enabled: "Kích hoạt lại người dùng",
  user_unlocked: "Mở khoá đăng nhập người dùng",
  staff_created: "Tạo tài khoản quản lý",
  staff_disabled: "Vô hiệu hoá quản lý",
  staff_enabled: "Kích hoạt lại quản lý",
  staff_password_reset: "Đặt lại mật khẩu quản lý",
  staff_provinces_changed: "Đổi tỉnh phụ trách",
  staff_deleted: "Xoá tài khoản quản lý",
  staff_delete_denied: "Xoá quản lý: sai mật khẩu admin",
  staff_notified: "Gửi thông báo cho quản lý",
  integrity_alert: "Phát hiện dữ liệu bị sửa",
  data_restored: "Khôi phục dữ liệu theo Blockchain",
  identity_anchored: "Ghi hồ sơ lên Blockchain",
  user_deleted: "Xoá tài khoản người dùng",
  contact_changed: "Đổi email / số điện thoại",
  block_lifted: "Gỡ chặn đăng ký lại",
};

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("vi-VN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/* ── Tỉnh/thành ──────────────────────────────────────────────────────── */

let provinceCache: Promise<{ items: ProvinceStat[]; unknown: number | null }> | null = null;

/** Danh sách tỉnh kèm số liệu, được máy chủ giới hạn theo những gì nhân viên đang đăng nhập được xem. */
export function loadProvinces(refresh = false) {
  if (!provinceCache || refresh) {
    provinceCache = adminApi.provinces().then(r => r.data).catch(err => { provinceCache = null; throw err; });
  }
  return provinceCache;
}

export function clearProvinceCache() {
  provinceCache = null;
}

export function fullName(u: { firstName?: string | null; lastName?: string | null }): string {
  return [u.lastName, u.firstName].filter(Boolean).join(" ") || "—";
}
