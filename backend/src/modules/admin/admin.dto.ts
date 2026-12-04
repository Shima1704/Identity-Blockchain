import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { PROVINCES } from '../../common/provinces';

const PROVINCE_CODES = PROVINCES.map(p => p.code);
import { PASSWORD_RULE, PASSWORD_RULE_MESSAGE } from '../../common/credentials';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/* ── Xác thực ────────────────────────────────────────────────────────── */

export class StaffLoginDto {
  @IsString() @MinLength(1) @MaxLength(50) @Transform(trim)
  username: string;

  @IsString() @MinLength(1) @MaxLength(72)
  password: string;
}

export class ChangeOwnPasswordDto {
  @IsString() @MinLength(1) @MaxLength(72)
  currentPassword: string;

  @IsString() @MinLength(8, { message: 'Mật khẩu mới phải có ít nhất 8 ký tự' }) @MaxLength(72)
  @Matches(PASSWORD_RULE, { message: PASSWORD_RULE_MESSAGE })
  newPassword: string;
}

/* ── Danh sách ───────────────────────────────────────────────────────── */

export class PageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000)
  page: number = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(100)
  limit: number = 20;

  /** Họ tên, email, số điện thoại, số CCCD 12 chữ số hoặc DID, tuỳ danh sách. */
  @IsOptional() @IsString() @MaxLength(100) @Transform(trim)
  search?: string;
}

export const KYC_FILTERS = ['all', 'verified', 'in_progress', 'not_started', 'rejected'] as const;
export const ACCOUNT_FILTERS = ['all', 'active', 'disabled', 'locked'] as const;
export const USER_SORTS = ['newest', 'oldest', 'last_login', 'name'] as const;

export class UserListQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(KYC_FILTERS)
  kyc: (typeof KYC_FILTERS)[number] = 'all';

  @IsOptional() @IsIn(['all', 'pending'])
  review: 'all' | 'pending' = 'all';

  @IsOptional() @IsIn(ACCOUNT_FILTERS)
  account: (typeof ACCOUNT_FILTERS)[number] = 'all';

  @IsOptional() @IsIn(USER_SORTS)
  sort: (typeof USER_SORTS)[number] = 'newest';

  /** Một mã tỉnh, hoặc "none" cho người dùng chưa xác định được tỉnh (chỉ admin). */
  @IsOptional() @IsIn(['all', 'none', ...PROVINCE_CODES])
  province: string = 'all';
}

export class ProvinceQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(['all', ...PROVINCE_CODES])
  province: string = 'all';
}

export class StaffListQueryDto extends PageQueryDto {
  /** "deleted" liệt kê tài khoản đã xoá; mọi giá trị khác đều ẩn chúng. */
  @IsOptional() @IsIn(['all', 'active', 'disabled', 'deleted'])
  status: 'all' | 'active' | 'disabled' | 'deleted' = 'all';

  @IsOptional() @IsIn(['all', ...PROVINCE_CODES])
  province: string = 'all';
}

export class AuditQueryDto extends PageQueryDto {
  @IsOptional() @IsString() @MaxLength(40)
  action?: string;

  /** Id tài khoản nhân viên ("admin" với quản trị viên gốc). */
  @IsOptional() @IsString() @MaxLength(64)
  actorId?: string;

  /** Mọi việc đã làm với một tài khoản người dùng hoặc nhân viên. */
  @IsOptional() @IsString() @MaxLength(64)
  targetId?: string;

  @IsOptional() @IsISO8601()
  from?: string;

  @IsOptional() @IsISO8601()
  to?: string;
}

/* ── Thao tác với người dùng ─────────────────────────────────────────── */

export class ReviewDecisionDto {
  @IsIn(['approve', 'reject'])
  decision: 'approve' | 'reject';

  /** Bắt buộc khi từ chối; được hiển thị cho người dùng. */
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim)
  note?: string;
}

export class SetActiveDto {
  @IsBoolean()
  active: boolean;

  @IsOptional() @IsString() @MaxLength(300) @Transform(trim)
  reason?: string;
}

/* ── Tài khoản nhân viên (chỉ admin) ─────────────────────────────────── */

export class CreateStaffDto {
  @IsString() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @Matches(/^[a-z0-9._]{3,30}$/, { message: 'Tên đăng nhập 3–30 ký tự: chữ thường không dấu, số, dấu chấm, gạch dưới' })
  username: string;

  @IsString() @MinLength(2, { message: 'Họ tên phải có ít nhất 2 ký tự' }) @MaxLength(100, { message: 'Họ tên tối đa 100 ký tự' }) @Transform(trim)
  fullName: string;

  @IsString() @MinLength(8, { message: 'Mật khẩu tạm phải có ít nhất 8 ký tự' }) @MaxLength(72)
  @Matches(PASSWORD_RULE, { message: PASSWORD_RULE_MESSAGE })
  password: string;

  /** Các tỉnh người quản lý phụ trách (ít nhất một). */
  @IsArray() @ArrayUnique() @ArrayMaxSize(63)
  @IsIn(PROVINCE_CODES, { each: true, message: 'Mã tỉnh không hợp lệ' })
  provinceCodes: string[];
}

export class SetProvincesDto {
  @IsArray() @ArrayUnique() @ArrayMaxSize(63)
  @IsIn(PROVINCE_CODES, { each: true, message: 'Mã tỉnh không hợp lệ' })
  provinceCodes: string[];
}

/** Tạo mỗi tỉnh một người quản lý; không có provinceCodes thì tạo cho mọi tỉnh chưa có quản lý. */
export class BulkCreateStaffDto {
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(63)
  @IsIn(PROVINCE_CODES, { each: true, message: 'Mã tỉnh không hợp lệ' })
  provinceCodes?: string[];
}

export class DeleteStaffDto {
  /** Quản trị viên nhập lại mật khẩu của chính mình để xác nhận. */
  @IsString() @MinLength(1, { message: 'Vui lòng nhập mật khẩu quản trị viên' }) @MaxLength(72)
  adminPassword: string;

  /** Gửi cho người quản lý: họ đã làm sai điều gì. */
  @IsString() @Transform(trim)
  @MinLength(10, { message: 'Lý do xoá phải có ít nhất 10 ký tự' }) @MaxLength(500, { message: 'Lý do xoá tối đa 500 ký tự' })
  reason: string;
}

export class NotifyStaffDto {
  @IsIn(['warning', 'info'])
  kind: 'warning' | 'info';

  @IsString() @Transform(trim)
  @MinLength(5, { message: 'Nội dung phải có ít nhất 5 ký tự' }) @MaxLength(1000, { message: 'Nội dung tối đa 1000 ký tự' })
  message: string;
}

export class ResetStaffPasswordDto {
  @IsString() @MinLength(8, { message: 'Mật khẩu tạm phải có ít nhất 8 ký tự' }) @MaxLength(72)
  @Matches(PASSWORD_RULE, { message: PASSWORD_RULE_MESSAGE })
  password: string;
}

export class IntegrityIssuesQueryDto extends PageQueryDto {
  @IsOptional()
  @IsIn(['all', 'tampered', 'not_anchored', 'chain_missing', 'unavailable'])
  status?: string;
}

export class DeleteUserDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  adminPassword: string;

  /** Lý do xoá tài khoản (ví dụ "Người dùng yêu cầu xoá"): được gửi email cho người dùng và lưu trong nhật ký hoạt động. */
  @IsString()
  @MinLength(3, { message: 'Vui lòng nhập lý do xoá (sẽ được gửi cho người dùng)' })
  @MaxLength(300)
  reason: string;

  /** false: email, số điện thoại và CCCD của tài khoản không được đăng ký lại cho đến khi gỡ chặn. */
  @IsBoolean({ message: 'Vui lòng chọn có cho phép đăng ký lại hay không' })
  allowReRegister: boolean;
}

export class AdminPasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  adminPassword: string;
}
