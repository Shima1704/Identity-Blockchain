import { timingSafeEqual } from 'crypto';
import * as bcrypt from 'bcrypt';

/** Mã băm của một chuỗi ngẫu nhiên: dùng để so khi đăng nhập admin bị tắt, để thời gian xử lý không đổi. */
const DISABLED_HASH = '$2b$12$dkPZtiq/ZDcEFhGUSu32XufePJ8hWDdD7BmR5ejm8hGiCif6MeIzW';

export const ADMIN_SUBJECT = 'admin';

export interface AdminConfig {
  username: string;
  passwordHash: string;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Kiểm tra tài khoản admin duy nhất được cấu hình bằng ADMIN_USERNAME / ADMIN_PASSWORD_HASH (bcrypt).
 * Không có ADMIN_PASSWORD_HASH thì đăng nhập admin bị tắt. Luôn chạy bcrypt.
 */
export async function verifyAdmin(admin: AdminConfig, username: string, password: string): Promise<boolean> {
  const enabled = !!admin.passwordHash;
  const passwordOk = await bcrypt.compare(password ?? '', enabled ? admin.passwordHash : DISABLED_HASH);
  return enabled && passwordOk && sameText(username ?? '', admin.username);
}

export function adminTokenPayload(username: string) {
  return { sub: ADMIN_SUBJECT, username, role: 'admin' as const, kind: 'staff' as const, isAdmin: true };
}
