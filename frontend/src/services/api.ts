import axios from "axios";
import { API_BASE, DIRECT_API_BASE, createRefresher, shouldRetry } from "./session";

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 30_000,
});

const readToken = () => {
  try { return localStorage.getItem("access_token"); } catch { return null; }
};

const refreshUser = createRefresher("/api/auth/refresh", {
  get: readToken,
  set: (data) => {
    try {
      localStorage.setItem("access_token", data.access_token);
      if (data.user) localStorage.setItem("user", JSON.stringify(data.user));
    } catch {}
  },
});

/** Xoá những gì trang giữ về phiên (cookie do /api/auth/logout xoá). */
export function clearUserSession() {
  try { ["access_token", "user", "kyc_avatar"].forEach(k => localStorage.removeItem(k)); } catch {}
}

/* ── Tự gắn JWT token ──────────────────────────────────────────── */
api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = readToken();
    if (token) config.headers.Authorization = `Bearer ${token}`;
  }
  if (typeof FormData !== "undefined" && config.data instanceof FormData) config.baseURL = DIRECT_API_BASE;
  return config;
});

/* ── Access token hết hạn: làm mới một lần rồi gửi lại; nếu không được thì đăng xuất ── */
api.interceptors.response.use(
  (res) => res,
  async (err) => {
    // Lỗi 401 từ các endpoint đăng nhập nghĩa là "sai thông tin đăng nhập", không phải "phiên hết hạn":
    // để form hiện thông báo thay vì tải lại trang.
    const isAuthEndpoint = /\/api\/auth\/(login|register|forgot-password|reset-password|confirm-contact|refresh|logout)$/.test(err.config?.url ?? "");
    if (typeof window === "undefined" || isAuthEndpoint || err.response?.status !== 401) return Promise.reject(err);

    if (shouldRetry(err)) {
      const sent = String(err.config.headers?.Authorization ?? "").replace(/^Bearer /, "") || null;
      const token = await refreshUser(sent);
      if (token) {
        err.config.__retried = true;
        err.config.headers.Authorization = `Bearer ${token}`;
        return api.request(err.config);
      }
    }
    clearUserSession();
    window.location.href = "/";
    return Promise.reject(err);
  }
);

/* ═══════════════════════════════════════════════════════════════
   XÁC THỰC
═══════════════════════════════════════════════════════════════ */
export interface RegisterPayload {
  lastName: string;
  firstName: string;
  phone?: string;
  email?: string;
  password: string;
  /** Đã đồng ý Chính sách quyền riêng tư (máy chủ lưu thời điểm và phiên bản). */
  acceptPolicy: boolean;
}

export interface LoginPayload {
  phoneOrEmail: string;
  password: string;
}

export interface AuthUser {
  id: string;
  phone: string | null;
  email: string | null;
  role: string;
  isActive: boolean;
  isAdmin?: boolean;
  username?: string;
  firstName?: string | null;
  lastName?: string | null;
  createdAt?: string;
}

export interface AuthResponse {
  access_token: string;
  user: AuthUser | {
    id: string;
    username?: string;
    role: string;
    isAdmin?: boolean;
  };
  isAdmin?: boolean;
}

export const authApi = {
  register: (data: RegisterPayload) =>
    api.post<{ message: string; user: AuthUser; access_token: string }>('/api/auth/register', data),

  login: (data: LoginPayload) =>
    api.post<AuthResponse>('/api/auth/login', data),

  me: () => api.get<AuthUser>('/api/auth/me'),

  /** Kết thúc phiên của trình duyệt này trên máy chủ và xoá cookie HttpOnly. */
  logout: () => api.post<{ message: string }>('/api/auth/logout', null, { timeout: 8_000 }),

  /** Nơi thường trú đổi ngay; email/số điện thoại mới chỉ đổi sau khi mở link gửi qua email. */
  updateMe: (data: { currentPassword: string; email?: string; phone?: string; address?: string }) =>
    api.patch<{ message: string; user: AuthUser; pending: { email: string | null; phone: string | null; sentTo: string } | null }>('/api/auth/me', data),

  confirmContact: (token: string) =>
    api.post<{ message: string; user: AuthUser }>('/api/auth/confirm-contact', { token }),

  forgotPassword: (email: string) =>
    api.post<{ message: string }>('/api/auth/forgot-password', { email }),

  resetPassword: (token: string, password: string) =>
    api.post<{ message: string }>('/api/auth/reset-password', { token, password }),
};

/* ═══════════════════════════════════════════════════════════════
   KYC
═══════════════════════════════════════════════════════════════ */
export interface CCCDData {
  cccd_number: string;
  full_name: string;
  dob: string;
  gender: string;
  hometown: string;
  address: string;
  expiry: string;
  ocr_confidence: number;
}

export interface FaceVerifyResult {
  success: boolean;
  message: string;
  match_score: number;
  liveness_score: number;
  decision: "MATCH" | "REVIEW" | "REJECT";
  warning?: string | null;
}

export interface FaceChallenge {
  nonce: string;
  actions: ("smile" | "turn_left" | "turn_right")[];
  expires_at: string;
  /** Số lần thất bại còn được phép trước khi máy chủ tạm khoá xác minh khuôn mặt. */
  attempts_left?: number;
  max_attempts?: number;
}

export type ConsentKind = "terms" | "cccd_image" | "face";
export type ConsentStatus = Record<ConsentKind, { granted: boolean; granted_at: string | null }>;

export interface KycCompleteResult {
  success: boolean;
  message: string;
  did: string;
  tx_hash: string | null;
  block_number: number | null;
  kyc_score: number;
}

export type KycStep = "not_started" | "cccd_done" | "face_done" | "completed";

export interface KycProfile {
  kyc_status: string;
  kyc_step: KycStep;
  did: string | null;
  kyc_score: number | string | null;
  face_match: number | string | null;
  tx_hash: string | null;
  block_number: number | null;
  network: string;
  kyc_verified_at: string | null;
  has_card_photo?: boolean;
  /** Quản lý duyệt thủ công: none | pending | approved | rejected. */
  review_status?: string;
  review_note?: string | null;
  card_photo_updated_at?: string | null;
  /** "card": ảnh người dùng thêm; "face": ảnh tạm từ lần xác thực khuôn mặt; null: không có. */
  card_photo_source?: "card" | "face" | null;
  /** Ảnh thẻ đổi được mỗi năm một lần: ngày từ đó được đổi lại (null = đổi được ngay). */
  card_photo_next_change_at?: string | null;
  profile: {
    full_name: string; dob: string; age: number | null;
    gender: string; hometown: string; address: string;
    nationality: string; cccd_number: string; cccd_expiry: string;
    cccd_front_url?: string; cccd_back_url?: string;
  } | null;
}

/** Mức khớp của ảnh thẻ: 50 % = ngưỡng từ chối, 75 % = khớp rõ ràng (thang hiển thị). */
export interface MatchLevel { percent: number; decision: "MATCH" | "REVIEW" | "REJECT" }
export interface CardPhotoMatch { cccd: MatchLevel | null; face: MatchLevel | null }

export const kycApi = {
  consents: () => api.get<ConsentStatus>("/api/kyc/consents"),

  grantConsent: (kind: "cccd_image" | "face") =>
    api.post<{ kind: string; policy_version: string; granted_at: string }>("/api/kyc/consents", { kind }),

  /** Rút lại đồng ý xử lý ảnh CCCD và khuôn mặt: máy chủ xoá mọi ảnh đã lưu. */
  withdrawConsent: () => api.post<{ message: string }>("/api/kyc/consents/withdraw"),

  scanCCCD: (frontFile: File) => {
    const form = new FormData();
    form.append("file", frontFile);
    return api.post<{ success: boolean; message: string; data: CCCDData; warning?: string }>(
      "/api/kyc/cccd/scan",
      form,
      { headers: { "Content-Type": "multipart/form-data" } }
    );
  },

  /** Mặt sau (sau khi đã quét mặt trước): điền nơi cư trú, nơi đăng ký khai sinh, ngày hết hạn của thẻ mẫu 2024. */
  scanCCCDBack: (backFile: File) => {
    const form = new FormData();
    form.append("file", backFile);
    return api.post<{ success: boolean; message: string; data: CCCDData; filled_fields: string[]; warning?: string | null }>(
      "/api/kyc/cccd/scan-back",
      form,
      { headers: { "Content-Type": "multipart/form-data" } }
    );
  },

  confirmCCCD: (data: Omit<CCCDData, "ocr_confidence">) =>
    api.post<{ success: boolean; data: CCCDData; edited_fields: string[] }>("/api/kyc/cccd/confirm", data),

  faceChallenge: () =>
    api.post<FaceChallenge>("/api/kyc/face/challenge"),

  verifyFace: (selfie: Blob, frames: { label: string; blob: Blob }[], nonce: string) => {
    const form = new FormData();
    form.append("selfie", selfie, "selfie.jpg");
    frames.forEach(f => form.append("frames", f.blob, `${f.label}.jpg`));
    form.append("frame_labels", frames.map(f => f.label).join(","));
    form.append("nonce", nonce);
    return api.post<FaceVerifyResult>(
      "/api/kyc/face/verify",
      form,
      { headers: { "Content-Type": "multipart/form-data" }, timeout: 120_000 }
    );
  },

  complete: () =>
    api.post<KycCompleteResult>("/api/kyc/complete"),


  profile: () => api.get<KycProfile>("/api/kyc/profile"),



  /** Ảnh thẻ bước 1: so với ảnh chân dung CCCD và cắt 3:4, trả về để xem trước. */
  uploadCardPhoto: (photo: Blob) => {
    const form = new FormData();
    form.append("photo", photo, "photo.jpg");
    return api.post<{ message: string; preview: string; match?: CardPhotoMatch }>("/api/kyc/card-photo", form, { timeout: 90_000 });
  },

  /** Ảnh thẻ bước 2: đưa ảnh đã kiểm tra lên thẻ. */
  confirmCardPhoto: () => api.post<{ message: string }>("/api/kyc/card-photo/confirm"),

  cardPhoto: () => api.get<Blob>("/api/kyc/card-photo", { responseType: "blob" }),

  /** Ảnh chân dung lúc xác thực khuôn mặt (lưu mã hoá trên máy chủ, không giữ trong trình duyệt). */
  facePhoto: () => api.get<Blob>("/api/kyc/face-photo", { responseType: "blob" }),

  aiStatus: () => api.get<AiStatus>("/api/kyc/ai-status", { timeout: 10_000 }),
};

/** ok: sẵn sàng; loading: đang khởi động; down: đang tạm tắt. */
export interface AiStatus { available: boolean; state: "ok" | "loading" | "down" }
