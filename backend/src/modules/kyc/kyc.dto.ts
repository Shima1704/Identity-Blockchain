import { IsIn, IsNotEmpty, IsOptional, IsString, Length, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * CCCD scan is multipart/form-data — the DTO describes the form fields.
 * Actual files are injected via @UploadedFiles() from Multer.
 */
export class ScanCCCDDto {
  // front_image and back_image are file uploads — handled by Multer interceptor
}

/**
 * Face verification is multipart/form-data.
 * selfie is a file upload — handled by Multer interceptor.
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

/** CCCD fields after the user reviewed (and possibly corrected) the OCR result. */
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

/** Payload to complete KYC after both CCCD scan and face verify have passed */
export class CompleteKYCDto {
  @ApiPropertyOptional({
    description: 'Optional Ethereum wallet address for DID generation',
    example: '0xAbCd1234...',
  })
  @IsOptional()
  @IsString()
  walletAddress?: string;
}
