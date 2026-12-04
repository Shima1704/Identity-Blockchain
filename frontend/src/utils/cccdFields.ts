import type { CCCDData } from "@/services/api";

export type CCCDField = "cccd_number" | "full_name" | "dob" | "gender" | "hometown" | "address" | "expiry";

export const OCR_FIELD_LABELS: Record<string, string> = {
  cccd_number: "Số CCCD",
  full_name: "Họ và tên",
  dob: "Ngày sinh",
  gender: "Giới tính",
  hometown: "Quê quán",
  address: "Nơi thường trú",
  expiry: "Ngày hết hạn",
};

export const CCCD_FIELDS = Object.keys(OCR_FIELD_LABELS) as CCCDField[];

/** Dữ liệu in trên thẻ lấy đúng như đọc từ thẻ: không sửa được (họ tên và nơi thường trú thì sửa được). */
export const LOCKED_FIELDS: CCCDField[] = ["cccd_number", "dob", "gender", "hometown", "expiry"];

/**
 * Trường bị khoá chỉ là chỉ đọc khi OCR đọc được giá trị dùng được; nếu không đọc được,
 * người dùng tự nhập (backend áp dụng cùng quy tắc và đánh dấu để duyệt).
 */
export function isLocked(field: CCCDField, ocrValue: string | undefined | null): boolean {
  if (!LOCKED_FIELDS.includes(field)) return false;
  const v = (ocrValue ?? "").trim();
  switch (field) {
    case "cccd_number": return /^\d{12}$/.test(v);
    case "gender": return v === "Nam" || v === "Nữ";
    case "hometown": return v.length >= 2;
    default: return parseDate(v) !== null;      // ngày sinh, ngày hết hạn
  }
}

export type CCCDForm = Record<CCCDField, string>;

const DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

function parseDate(value: string): Date | null {
  const m = DATE_RE.exec(value.trim());
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}

export function toForm(data: CCCDData): CCCDForm {
  return Object.fromEntries(CCCD_FIELDS.map(f => [f, (data[f] ?? "").trim()])) as CCCDForm;
}

/** Cùng quy tắc với ConfirmCCCDDto ở backend, để người dùng thấy lỗi trước khi gửi. */
export function validateField(field: CCCDField, raw: string): string | null {
  const value = raw.trim();
  switch (field) {
    case "cccd_number":
      return /^\d{12}$/.test(value) ? null : "Phải gồm đúng 12 chữ số";
    case "full_name":
      return value.length >= 2 && value.length <= 100 ? null : "Nhập họ và tên (2–100 ký tự)";
    case "gender":
      return value === "Nam" || value === "Nữ" ? null : "Chọn Nam hoặc Nữ";
    case "hometown":
    case "address":
      return value.length >= 2 ? null : "Không được để trống";
    case "dob": {
      const d = parseDate(value);
      return d && d < new Date() ? null : "Ngày sinh dạng dd/mm/yyyy, trước hôm nay";
    }
    case "expiry": {
      const d = parseDate(value);
      if (!d) return "Ngày hết hạn dạng dd/mm/yyyy";
      return d >= new Date() ? null : "CCCD đã hết hạn";
    }
  }
}
