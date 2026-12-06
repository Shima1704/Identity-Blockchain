import { Equals, IsString, IsEmail, IsOptional, MinLength, MaxLength, Matches, IsNotEmpty } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PASSWORD_RULE, PASSWORD_RULE_MESSAGE,
  normalizeEmail, normalizeLogin, normalizeName, normalizePhone,
} from '../../common/credentials';

export class RegisterDto {
  @ApiProperty({ example: 'Nguyễn' })
  @Transform(({ value }) => normalizeName(value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập họ' })
  @MaxLength(50, { message: 'Họ quá dài' })
  lastName: string;

  @ApiProperty({ example: 'Văn A' })
  @Transform(({ value }) => normalizeName(value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập tên' })
  @MaxLength(50, { message: 'Tên quá dài' })
  firstName: string;

  @ApiPropertyOptional({ example: '0912345678' })
  @Transform(({ value }) => normalizePhone(value))
  @IsOptional()
  @Matches(/^0[35789]\d{8}$/, { message: 'Số điện thoại không hợp lệ' })
  phone?: string;

  @ApiPropertyOptional({ example: 'user@gmail.com' })
  @Transform(({ value }) => normalizeEmail(value))
  @IsOptional()
  @IsEmail({}, { message: 'Email không hợp lệ' })
  email?: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Mật khẩu phải có ít nhất 8 ký tự' })
  @MaxLength(72, { message: 'Mật khẩu tối đa 72 ký tự' })
  @Matches(PASSWORD_RULE, { message: PASSWORD_RULE_MESSAGE })
  password: string;

  @ApiProperty({ description: 'Đã đọc và đồng ý Chính sách quyền riêng tư (thời điểm và phiên bản được lưu)', example: true })
  @Equals(true, { message: 'Bạn cần đồng ý với Chính sách quyền riêng tư để đăng ký' })
  acceptPolicy: boolean;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'user@gmail.com' })
  @Transform(({ value }) => normalizeEmail(value))
  @IsEmail({}, { message: 'Email không hợp lệ' })
  email: string;
}

export class ConfirmContactDto {
  @ApiProperty({ description: 'Token trong liên kết xác nhận đã gửi qua email' })
  @Matches(/^[a-f0-9]{64}$/, { message: 'Liên kết xác nhận không hợp lệ' })
  token: string;
}

export class ResetPasswordDto {
  @ApiProperty({ description: 'Token trong liên kết đã gửi qua email' })
  @Matches(/^[a-f0-9]{64}$/, { message: 'Liên kết đặt lại mật khẩu không hợp lệ' })
  token: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Mật khẩu phải có ít nhất 8 ký tự' })
  @MaxLength(72, { message: 'Mật khẩu tối đa 72 ký tự' })
  @Matches(PASSWORD_RULE, { message: PASSWORD_RULE_MESSAGE })
  password: string;
}

/** Người dùng tự sửa tài khoản. Chỉ các trường được gửi mới thay đổi; luôn cần mật khẩu hiện tại. */
export class UpdateAccountDto {
  @ApiProperty({ description: 'Mật khẩu hiện tại để xác nhận thay đổi' })
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu hiện tại' })
  @MaxLength(72)
  currentPassword: string;

  @ApiPropertyOptional({ example: 'user@gmail.com' })
  @Transform(({ value }) => normalizeEmail(value))
  @IsOptional()
  @IsEmail({}, { message: 'Email không hợp lệ' })
  email?: string;

  @ApiPropertyOptional({ example: '0912345678', description: 'Chuỗi rỗng để xoá số điện thoại' })
  @Transform(({ value }) => (value === '' ? '' : normalizePhone(value)))
  @IsOptional()
  @Matches(/^(0[35789]\d{8})?$/, { message: 'Số điện thoại không hợp lệ' })
  phone?: string;

  @ApiPropertyOptional({ example: 'Số 12 Hàng Bạc, Hoàn Kiếm, Hà Nội' })
  @Transform(({ value }) => normalizeName(value))
  @IsOptional()
  @MinLength(5, { message: 'Nơi thường trú quá ngắn' })
  @MaxLength(300, { message: 'Nơi thường trú tối đa 300 ký tự' })
  address?: string;
}

export class LoginDto {
  @ApiProperty({ example: '0912345678 hoặc user@gmail.com' })
  @Transform(({ value }) => normalizeLogin(value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập email hoặc số điện thoại' })
  phoneOrEmail: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu' })
  @MaxLength(72)
  password: string;
}
