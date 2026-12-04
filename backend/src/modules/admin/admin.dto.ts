import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { PROVINCES } from '../../common/provinces';

const PROVINCE_CODES = PROVINCES.map(p => p.code);
import { PASSWORD_RULE, PASSWORD_RULE_MESSAGE } from '../../common/credentials';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/* ── Auth ─────────────────────────────────────────────────────────────── */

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

/* ── Lists ────────────────────────────────────────────────────────────── */

export class PageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000)
  page: number = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(100)
  limit: number = 20;

  /** Name, email, phone, 12-digit CCCD number or DID, depending on the list. */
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

  /** A province code, or "none" for users whose province is unknown (admin only). */
  @IsOptional() @IsIn(['all', 'none', ...PROVINCE_CODES])
  province: string = 'all';
}

export class ProvinceQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(['all', ...PROVINCE_CODES])
  province: string = 'all';
}

export class StaffListQueryDto extends PageQueryDto {
  /** "deleted" lists deleted accounts; every other value hides them. */
  @IsOptional() @IsIn(['all', 'active', 'disabled', 'deleted'])
  status: 'all' | 'active' | 'disabled' | 'deleted' = 'all';

  @IsOptional() @IsIn(['all', ...PROVINCE_CODES])
  province: string = 'all';
}

export class AuditQueryDto extends PageQueryDto {
  @IsOptional() @IsString() @MaxLength(40)
  action?: string;

  /** Staff account id ("admin" for the root administrator). */
  @IsOptional() @IsString() @MaxLength(64)
  actorId?: string;

  /** Everything done to one user or staff account. */
  @IsOptional() @IsString() @MaxLength(64)
  targetId?: string;

  @IsOptional() @IsISO8601()
  from?: string;

  @IsOptional() @IsISO8601()
  to?: string;
}

/* ── Actions on users ─────────────────────────────────────────────────── */

export class ReviewDecisionDto {
  @IsIn(['approve', 'reject'])
  decision: 'approve' | 'reject';

  /** Required when rejecting; shown to the user. */
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim)
  note?: string;
}

export class SetActiveDto {
  @IsBoolean()
  active: boolean;

  @IsOptional() @IsString() @MaxLength(300) @Transform(trim)
  reason?: string;
}

/* ── Staff accounts (admin only) ──────────────────────────────────────── */

export class CreateStaffDto {
  @IsString() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @Matches(/^[a-z0-9._]{3,30}$/, { message: 'Tên đăng nhập 3–30 ký tự: chữ thường không dấu, số, dấu chấm, gạch dưới' })
  username: string;

  @IsString() @MinLength(2, { message: 'Họ tên phải có ít nhất 2 ký tự' }) @MaxLength(100, { message: 'Họ tên tối đa 100 ký tự' }) @Transform(trim)
  fullName: string;

  @IsString() @MinLength(8, { message: 'Mật khẩu tạm phải có ít nhất 8 ký tự' }) @MaxLength(72)
  @Matches(PASSWORD_RULE, { message: PASSWORD_RULE_MESSAGE })
  password: string;

  /** Provinces the manager is responsible for (at least one). */
  @IsArray() @ArrayUnique() @ArrayMaxSize(63)
  @IsIn(PROVINCE_CODES, { each: true, message: 'Mã tỉnh không hợp lệ' })
  provinceCodes: string[];
}

export class SetProvincesDto {
  @IsArray() @ArrayUnique() @ArrayMaxSize(63)
  @IsIn(PROVINCE_CODES, { each: true, message: 'Mã tỉnh không hợp lệ' })
  provinceCodes: string[];
}

/** Creates one manager per province; without provinceCodes, for every province that has no manager yet. */
export class BulkCreateStaffDto {
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(63)
  @IsIn(PROVINCE_CODES, { each: true, message: 'Mã tỉnh không hợp lệ' })
  provinceCodes?: string[];
}

export class DeleteStaffDto {
  /** The administrator re-enters their own password to confirm. */
  @IsString() @MinLength(1, { message: 'Vui lòng nhập mật khẩu quản trị viên' }) @MaxLength(72)
  adminPassword: string;

  /** Sent to the manager: what they did wrong. */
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

  /** Why the account is deleted (e.g. "Người dùng yêu cầu xoá"): emailed to the user and kept in the activity log. */
  @IsString()
  @MinLength(3, { message: 'Vui lòng nhập lý do xoá (sẽ được gửi cho người dùng)' })
  @MaxLength(300)
  reason: string;

  /** false: the email, phone and CCCD of the account cannot register again until the block is lifted. */
  @IsBoolean({ message: 'Vui lòng chọn có cho phép đăng ký lại hay không' })
  allowReRegister: boolean;
}

export class AdminPasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  adminPassword: string;
}
