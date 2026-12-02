import { timingSafeEqual } from 'crypto';
import * as bcrypt from 'bcrypt';

/** Hash of a random string: compared against when the admin login is disabled, so timing stays the same. */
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
 * Checks the single admin account configured with ADMIN_USERNAME / ADMIN_PASSWORD_HASH (bcrypt).
 * Without ADMIN_PASSWORD_HASH the admin login is disabled. Always does the bcrypt work.
 */
export async function verifyAdmin(admin: AdminConfig, username: string, password: string): Promise<boolean> {
  const enabled = !!admin.passwordHash;
  const passwordOk = await bcrypt.compare(password ?? '', enabled ? admin.passwordHash : DISABLED_HASH);
  return enabled && passwordOk && sameText(username ?? '', admin.username);
}

export function adminTokenPayload(username: string) {
  return { sub: ADMIN_SUBJECT, username, role: 'admin' as const, kind: 'staff' as const, isAdmin: true };
}
