import {
  Controller, Post, Get, UseGuards, Body,
  UseInterceptors, UploadedFile, UploadedFiles, HttpCode, HttpStatus,
  Param, Res, BadRequestException, ForbiddenException, NotFoundException,
} from '@nestjs/common';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { extname } from 'path';
import {
  ApiTags, ApiOperation, ApiBearerAuth,
  ApiConsumes, ApiBody, ApiResponse,
} from '@nestjs/swagger';
import { Response } from 'express';

import { KycService } from './kyc.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../../database/entities/user.entity';
import { CCCDData } from './kyc.types';
import { ConfirmCCCDDto, GrantConsentDto, VerifyFaceDto } from './kyc.dto';
import { ConsentService } from './consent.service';

/** Ảnh CCCD chỉ nằm trong bộ nhớ cho đến khi được mã hoá (KycService.storeCccdImage); không ghi bản rõ xuống đĩa. */
const cccdStorage = memoryStorage();

const imageFilter = (_req, file, cb) => {
  if (['image/jpeg', 'image/png'].includes(file.mimetype)) cb(null, true);
  else cb(new BadRequestException('Chỉ chấp nhận ảnh JPEG hoặc PNG'), false);
};

const photoFilter = (_req, file, cb) => {
  if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
  else cb(new BadRequestException('Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP'), false);
};

const fileFilter = (_req, file, cb) => {
  const ext = extname(file.originalname).toLowerCase();
  if (['image/jpeg', 'image/png'].includes(file.mimetype) && ['.jpg', '.jpeg', '.png'].includes(ext)) cb(null, true);
  else cb(new BadRequestException('Chỉ chấp nhận ảnh JPG hoặc PNG'), false);
};

@ApiTags('KYC')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('kyc')
export class KycController {
  constructor(private kycService: KycService, private consents: ConsentService) {}

  @Get('consents')
  @ApiOperation({ summary: 'Các đồng ý còn hiệu lực của người dùng (theo phiên bản chính sách hiện hành)' })
  async consentStatus(@CurrentUser() user: User) {
    return this.consents.status(user.id);
  }

  @Post('consents')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ghi nhận đồng ý xử lý ảnh CCCD (cccd_image) hoặc dữ liệu khuôn mặt (face)' })
  async grantConsent(@Body() dto: GrantConsentDto, @CurrentUser() user: User) {
    const c = await this.consents.grant(user.id, dto.kind);
    return { kind: c.kind, policy_version: c.policyVersion, granted_at: c.grantedAt };
  }

  @Post('consents/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rút lại đồng ý xử lý ảnh CCCD và khuôn mặt; xoá mọi ảnh đã lưu' })
  async withdrawConsent(@CurrentUser() user: User) {
    return this.kycService.withdrawBiometricConsent(user.id);
  }

  @Post('cccd/scan')
  @ApiOperation({ summary: 'Quét CCCD bằng EasyOCR — Bước 1' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiResponse({ status: 200, description: 'Trích xuất thông tin CCCD thành công' })
  @UseInterceptors(FileInterceptor('file', {
    storage: cccdStorage,
    fileFilter,
    limits: { fileSize: 10 * 1024 * 1024 },
  }))
  async scanCCCD(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: User,
  ): Promise<{ success: boolean; message: string; data: CCCDData; warning: string | null }> {
    return this.kycService.scanCCCD(file, user.id);
  }

  @Post('cccd/scan-back')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đọc mặt sau CCCD (nơi cư trú, nơi đăng ký khai sinh, ngày hết hạn, MRZ) — Bước 1' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', {
    storage: cccdStorage,
    fileFilter,
    limits: { fileSize: 10 * 1024 * 1024 },
  }))
  async scanCCCDBack(@UploadedFile() file: Express.Multer.File, @CurrentUser() user: User) {
    return this.kycService.scanCCCDBack(file, user.id);
  }

  @Post('cccd/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận (và sửa nếu OCR sai) thông tin CCCD — Bước 1b' })
  @ApiResponse({ status: 200, description: 'Đã lưu thông tin; trả về danh sách trường người dùng đã sửa' })
  async confirmCCCD(@Body() dto: ConfirmCCCDDto, @CurrentUser() user: User) {
    return this.kycService.confirmCCCD(user.id, dto);
  }

  @Post('face/challenge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cấp thử thách liveness (nonce + 2 hành động ngẫu nhiên) — Bước 2a' })
  async faceChallenge(@CurrentUser() user: User) {
    return this.kycService.createFaceChallenge(user.id);
  }

  @Post('face/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác minh liveness + so khớp khuôn mặt với CCCD — Bước 2b' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: {
    selfie:       { type: 'string', format: 'binary', description: 'Ảnh nhìn thẳng' },
    frames:       { type: 'array', items: { type: 'string', format: 'binary' }, description: 'Một ảnh cho mỗi hành động' },
    frame_labels: { type: 'string', example: 'smile,turn_left' },
    nonce:        { type: 'string' },
  } } })
  @ApiResponse({ status: 200, description: 'Khuôn mặt khớp với CCCD' })
  @ApiResponse({ status: 400, description: 'Khuôn mặt không khớp hoặc liveness thất bại' })
  @UseInterceptors(FileFieldsInterceptor(
    [{ name: 'selfie', maxCount: 1 }, { name: 'frames', maxCount: 3 }],
    { storage: memoryStorage(), fileFilter: imageFilter, limits: { fileSize: 5 * 1024 * 1024 } },
  ))
  async verifyFace(
    @UploadedFiles() files: { selfie?: Express.Multer.File[]; frames?: Express.Multer.File[] },
    @Body() body: VerifyFaceDto,
    @CurrentUser() user: User,
  ) {
    return this.kycService.verifyFace(files?.selfie?.[0], files?.frames ?? [], body.nonce, body.frame_labels, user.id);
  }

  @Post('complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hoàn tất KYC, ghi DID lên Blockchain — Bước 3' })
  @ApiResponse({ status: 200, description: 'KYC hoàn tất, DID đã được tạo' })
  async complete(@CurrentUser() user: User) {
    return this.kycService.completeKYC(user.id);
  }

  @Post('card-photo')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tải ảnh thẻ: kiểm tra chất lượng, so khớp với CCCD, cắt 3:4 (chờ xác nhận)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { photo: { type: 'string', format: 'binary' } } } })
  @ApiResponse({ status: 200, description: 'Ảnh hợp lệ, trả về ảnh đã cắt để xem trước' })
  @ApiResponse({ status: 400, description: 'Ảnh không đạt yêu cầu hoặc không khớp với CCCD' })
  @UseInterceptors(FileInterceptor('photo', {
    storage: memoryStorage(), fileFilter: photoFilter, limits: { fileSize: 8 * 1024 * 1024 },
  }))
  async uploadCardPhoto(@UploadedFile() file: Express.Multer.File, @CurrentUser() user: User) {
    return this.kycService.uploadCardPhoto(user.id, file);
  }

  @Post('card-photo/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận ảnh thẻ vừa kiểm tra' })
  async confirmCardPhoto(@CurrentUser() user: User) {
    return this.kycService.confirmCardPhoto(user.id);
  }

  @Get('card-photo')
  @ApiOperation({ summary: 'Ảnh thẻ của người dùng hiện tại (JPEG)' })
  async cardPhoto(@CurrentUser() user: User, @Res() res: Response) {
    const jpeg = await this.kycService.getCardPhoto(user.id);
    if (!jpeg) throw new NotFoundException('Chưa có ảnh thẻ');
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(jpeg);
  }

  @Get('face-photo')
  @ApiOperation({ summary: 'Ảnh chân dung lúc xác thực khuôn mặt của người dùng hiện tại (JPEG)' })
  async facePhoto(@CurrentUser() user: User, @Res() res: Response) {
    const jpeg = await this.kycService.getFacePhoto(user.id);
    if (!jpeg) throw new NotFoundException('Chưa có ảnh khuôn mặt đã xác thực');
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(jpeg);
  }

  @Get('ai-status')
  @ApiOperation({ summary: 'Dịch vụ AI (đọc CCCD, xác minh khuôn mặt) có đang hoạt động không' })
  async aiStatus() {
    return this.kycService.aiStatus();
  }

  @Get('status')
  @ApiOperation({ summary: 'Lấy trạng thái KYC của user hiện tại' })
  async status(@CurrentUser() user: User) {
    return this.kycService.getStatus(user.id);
  }

  @Get('profile')
  @ApiOperation({ summary: 'Lấy thông tin cá nhân đã giải mã từ CCCD' })
  async profile(@CurrentUser() user: User) {
    return this.kycService.getProfile(user.id);
  }

  @Get('integrity')
  @ApiOperation({ summary: 'Kiểm chứng dữ liệu: băm lại hồ sơ và so với mã băm trong DB và trên Blockchain' })
  async integrity(@CurrentUser() user: User) {
    return this.kycService.verifyIntegrity(user.id);
  }

  @Get('cccd-images/:filename')
  @ApiOperation({ summary: 'Serve CCCD image file with security checks' })
  async serveCCCDImage(
    @Param('filename') filename: string,
    @CurrentUser() user: User,
    @Res() res: Response,
  ) {
    // 1. Kiểm tra định dạng tên file để chặn duyệt thư mục (directory traversal)
    const filenameRegex = /^[a-zA-Z0-9._-]+$/;
    if (!filenameRegex.test(filename)) {
      throw new BadRequestException('Invalid filename format');
    }

    // 2. Kiểm tra người dùng có quyền xem ảnh CCCD này
    const identity = await this.kycService.getIdentityByUserId(user.id);
    if (
      !identity ||
      (identity.cccdFrontFilename !== filename && identity.cccdBackFilename !== filename)
    ) {
      throw new ForbiddenException('User does not have permission to access this image');
    }

    // 3. Đọc và giải mã ảnh (ảnh có thể đã bị xoá theo thời hạn lưu)
    const image = await this.kycService.readCccdImage(filename);
    if (!image) {
      throw new NotFoundException('Image file not found');
    }

    // 4. Trả ảnh, không cho lưu đệm
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(image);
  }
}
