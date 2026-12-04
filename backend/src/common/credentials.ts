/** Một chính sách mật khẩu chung cho đăng ký và đặt lại mật khẩu. */
export const PASSWORD_RULE = /(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;
export const PASSWORD_RULE_MESSAGE = 'Mật khẩu phải có chữ hoa, chữ thường và chữ số';

/** Email được so sánh không phân biệt hoa thường: lưu và tra cứu ở dạng chữ thường. */
export function normalizeEmail(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().toLowerCase();
  return v || undefined;
}

/** Số di động Việt Nam: bỏ khoảng trắng/dấu chấm/gạch ngang và đổi +84 / 84 thành số 0 ở đầu. */
export function normalizePhone(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  let v = value.replace(/[\s.\-()]/g, '');
  if (v.startsWith('+84')) v = `0${v.slice(3)}`;
  else if (v.startsWith('84') && v.length === 11) v = `0${v.slice(2)}`;
  return v || undefined;
}

/** Đăng nhập nhận email hoặc số điện thoại trong cùng một ô. */
export function normalizeLogin(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.includes('@') ? normalizeEmail(value) ?? '' : normalizePhone(value) ?? value.trim();
}

export function normalizeName(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}
