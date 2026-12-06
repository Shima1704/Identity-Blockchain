import { IsIn, IsNotEmpty, IsOptional, IsString, Length, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConsentKind } from '../../database/entities/user-consent.entity';

/**
 * Quét CCCD dùng multipart/form-data — DTO mô tả các trường của form.
 * File thật được đưa vào qua @UploadedFiles() của Multer.
 */
export class ScanCCCDDto {
  // front_image và back_image là file tải lên — do interceptor của Multer xử lý
}

/**
 * Xác thực khuôn mặt dùng multipart/form-data.
 * selfie là file tải lên — do interceptor của Multer xử lý.
 */
export class VerifyFaceDto {
  @ApiProperty({ description: 'Nonce returned by POST /kyc/face/challenge' })
  @IsString()
  @IsNotEmpty()
  nonce: string;

  @ApiProperty({ description: 'Comma-separated action name for each uploaded frame', example: 'smile,turn_left' })
  @IsString()
  @IsNotEmpty()
  frame_labels: string;
}

const DATE_RE = /^\d{2}\/\d{2}\/\d{4}$/;

/** Các trường CCCD sau khi người dùng xem lại (và có thể sửa) kết quả OCR. */
export class ConfirmCCCDDto {
  @ApiProperty({ example: '001090000001' })
  @Matches(/^\d{12}$/, { message: 'Số CCCD phải gồm đúng 12 chữ số' })
  cccd_number: string;

  @ApiProperty({ example: 'NGUYỄN VĂN AN' })
  @IsString() @Length(2, 100, { message: 'Họ và tên phải từ 2 đến 100 ký tự' })
  full_name: string;

  @ApiProperty({ example: '15/08/1999' })
  @Matches(DATE_RE, { message: 'Ngày sinh phải có dạng dd/mm/yyyy' })
  dob: string;

  @ApiProperty({ enum: ['Nam', 'Nữ'] })
  @IsIn(['Nam', 'Nữ'], { message: 'Giới tính phải là Nam hoặc Nữ' })
  gender: string;

  @ApiProperty()
  @IsString() @Length(2, 200, { message: 'Quê quán phải từ 2 đến 200 ký tự' })
  hometown: string;

  @ApiProperty()
  @IsString() @Length(2, 300, { message: 'Nơi thường trú phải từ 2 đến 300 ký tự' })
  address: string;

  @ApiProperty({ example: '15/08/2039' })
  @Matches(DATE_RE, { message: 'Ngày hết hạn phải có dạng dd/mm/yyyy' })
  expiry: string;
}

/** Dữ liệu để hoàn tất KYC sau khi đã qua cả quét CCCD và xác thực khuôn mặt */
export class CompleteKYCDto {
  @ApiPropertyOptional({
    description: 'Optional Ethereum wallet address for DID generation',
    example: '0xAbCd1234...',
  })
  @IsOptional()
  @IsString()
  walletAddress?: string;
}

/** Người dùng đồng ý cho xử lý ảnh CCCD hoặc dữ liệu khuôn mặt (đồng ý "terms" ghi lúc đăng ký). */
export class GrantConsentDto {
  @ApiProperty({ enum: [ConsentKind.CCCD_IMAGE, ConsentKind.FACE] })
  @IsIn([ConsentKind.CCCD_IMAGE, ConsentKind.FACE], { message: 'Loại đồng ý không hợp lệ' })
  kind: ConsentKind.CCCD_IMAGE | ConsentKind.FACE;
}
