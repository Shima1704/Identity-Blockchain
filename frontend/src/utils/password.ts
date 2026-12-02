/** Minimum lengths, matching the backend DTOs. */
export const USER_PASSWORD_MIN = 8;    // RegisterDto / ResetPasswordDto
export const STAFF_PASSWORD_MIN = 8;   // ChangeOwnPasswordDto / CreateStaffDto (back office)

export type PasswordRule = { label: string; test: (p: string) => boolean };

/** Password policy shown under the field and checked before submitting. */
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
