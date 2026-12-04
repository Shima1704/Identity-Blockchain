import { createHash, createHmac } from 'crypto';

/**
 * Các mã băm ghi lên Blockchain công khai (và dùng để tra CCCD trùng).
 *
 * v1 (cũ): SHA-256 thuần của "name|dob|cccd". Số CCCD chỉ có khoảng 10^10 giá trị,
 *              nên ai đọc chuỗi cũng có thể dò ngược ra.
 * v2:          HMAC-SHA256 (ANCHOR_HASH_KEY) của "name|dob|cccd". Không có khoá thì mã băm không lộ gì.
 * v3:          HMAC-SHA256 của TOÀN BỘ hồ sơ (cả tám trường CCCD), nên sửa bất kỳ trường nào trong
 *              database — nơi thường trú, quê quán, giới tính, ngày hết hạn… — sẽ không còn khớp với chuỗi.
 *
 * Bản ghi giữ phiên bản lúc được ghi (identities.hash_version) và được kiểm tra theo phiên bản đó;
 * bản cũ được IntegrityService nâng lên v3 khi đã xác nhận dữ liệu chưa bị sửa.
 */
export const CURRENT_HASH_VERSION = 3;

/** Các trường danh tính mà mã băm v3 bao gồm, theo thứ tự cố định. */
export interface ProfileFields {
  full_name: string;
  dob: string;
  gender: string;
  nationality: string;
  hometown: string;
  address: string;
  cccd_number: string;
  cccd_expiry: string;
}

export const PROFILE_FIELDS: readonly (keyof ProfileFields)[] = [
  'full_name', 'dob', 'gender', 'nationality', 'hometown', 'address', 'cccd_number', 'cccd_expiry',
];

/** Cùng một chuỗi cho cùng giá trị, bất kể khoảng trắng hay dạng chuẩn hoá Unicode của đầu vào. */
function canonical(value: string | null | undefined): string {
  return (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
}

export class AnchorHasher {
  constructor(private readonly key: string) {
    if (!key) throw new Error('Anchor hash key is empty');
  }

  /** Phương án cho môi trường phát triển: khoá suy ra từ khoá AES, nên chạy ở máy không cần cấu hình thêm. */
  static fromConfig(anchorKey: string | undefined, aesKey: string): AnchorHasher {
    return new AnchorHasher(anchorKey || createHmac('sha256', aesKey).update('vnchain-anchor-hash-v2').digest('hex'));
  }

  hash(value: string, version = CURRENT_HASH_VERSION): string {
    return version === 1
      ? createHash('sha256').update(value).digest('hex')
      : createHmac('sha256', this.key).update(value).digest('hex');
  }

  /** MAC có khoá của văn bản bất kỳ (chuỗi nhật ký hoạt động). */
  mac(value: string): string {
    return createHmac('sha256', this.key).update(value).digest('hex');
  }

  cccdHash(cccdNumber: string, version = CURRENT_HASH_VERSION): string {
    return this.hash(cccdNumber.trim(), version);
  }

  /** Dấu vân tay v1/v2: chỉ họ tên, ngày sinh, số CCCD. */
  dataHash(fullName: string, dob: string, cccdNumber: string, version = 2): string {
    return this.hash(`${fullName}|${dob}|${cccdNumber}`, version);
  }

  /** Dấu vân tay v3 của toàn bộ hồ sơ. Ký tự phân tách đơn vị không thể xuất hiện trong các trường. */
  profileHash(p: ProfileFields): string {
    return this.mac(['vnchain-profile-v3', ...PROFILE_FIELDS.map(f => canonical(p[f]))].join('\u001f'));
  }

  /** Dấu vân tay của hồ sơ theo phiên bản mà bản ghi được ghi. */
  hashFor(version: number, p: ProfileFields): string {
    return version >= 3 ? this.profileHash(p) : this.dataHash(p.full_name, p.dob, p.cccd_number, version);
  }
}
