/** Độ dài tối thiểu, khớp với các DTO của backend. */
export const USER_PASSWORD_MIN = 8;    // RegisterDto / ResetPasswordDto
export const STAFF_PASSWORD_MIN = 8;   // ChangeOwnPasswordDto / CreateStaffDto (trang quản trị)

export type PasswordRule = { label: string; test: (p: string) => boolean };

/** Chính sách mật khẩu hiển thị dưới ô nhập và được kiểm tra trước khi gửi. */
export function passwordRules(minLength = USER_PASSWORD_MIN): PasswordRule[] {
  return [
    { label: `Ít nhất ${minLength} ký tự`, test: p => p.length >= minLength },
    { label: "Có chữ hoa và chữ thường", test: p => /[A-Z]/.test(p) && /[a-z]/.test(p) },
    { label: "Có ít nhất một chữ số", test: p => /\d/.test(p) },
  ];
}

export const PASSWORD_RULES = passwordRules();

export const isStrongPassword = (p: string, minLength = USER_PASSWORD_MIN) =>
  passwordRules(minLength).every(r => r.test(p)) && p.length <= 72;
