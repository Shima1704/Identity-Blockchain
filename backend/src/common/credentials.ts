/** One password policy for registration and password reset. */
export const PASSWORD_RULE = /(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;
export const PASSWORD_RULE_MESSAGE = 'Mật khẩu phải có chữ hoa, chữ thường và chữ số';

/** Emails are compared case-insensitively: stored and looked up in lower case. */
export function normalizeEmail(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().toLowerCase();
  return v || undefined;
}

/** Vietnamese mobile numbers: drop spaces/dots/dashes and turn +84 / 84 into a leading 0. */
export function normalizePhone(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  let v = value.replace(/[\s.\-()]/g, '');
  if (v.startsWith('+84')) v = `0${v.slice(3)}`;
  else if (v.startsWith('84') && v.length === 11) v = `0${v.slice(2)}`;
  return v || undefined;
}

/** Login accepts either an email or a phone number in one field. */
export function normalizeLogin(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.includes('@') ? normalizeEmail(value) ?? '' : normalizePhone(value) ?? value.trim();
}

export function normalizeName(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}
