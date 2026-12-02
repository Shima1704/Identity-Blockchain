import {
  Controller, Post, Get, Patch, Body, Req, Res, Ip,
  UseGuards, HttpCode, HttpStatus, UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { SessionService } from '../../common/session/session.service';
import {
  ApiTags, ApiOperation, ApiBearerAuth, ApiResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { RegisterDto, LoginDto, ForgotPasswordDto, ResetPasswordDto, UpdateAccountDto, ConfirmContactDto } from './auth.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../../database/entities/user.entity';

@ApiTags('Auth')
@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(private authService: AuthService, private sessions: SessionService) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @ApiOperation({ summary: 'Đăng ký tài khoản mới' })
  @ApiResponse({ status: 201, description: 'Đăng ký thành công' })
  @ApiResponse({ status: 409, description: 'Số điện thoại/email đã tồn tại' })
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.register(dto);
    await this.sessions.open('user', result.user.id, req, res);
    return result;
  }

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đăng nhập' })
  @ApiResponse({ status: 200, description: 'Đăng nhập thành công, trả về JWT token' })
  @ApiResponse({ status: 401, description: 'Sai thông tin hoặc tài khoản bị khóa' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(dto.phoneOrEmail, dto.password);
    await this.sessions.open('user', result.user.id, req, res);
    return result;
  }

  /** New access token from the HttpOnly refresh cookie (which is replaced at the same time). */
  @Post('refresh')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cấp access token mới bằng refresh token trong cookie HttpOnly' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const session = await this.sessions.rotate('user', req, res);
    const result = session && (await this.authService.accessTokenFor(session.subjectId));
    if (!result) {
      if (session) await this.sessions.revokeAll('user', session.subjectId);
      throw new UnauthorizedException('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }
    return result;
  }

  @Post('logout')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đăng xuất: kết thúc phiên của trình duyệt này' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.close('user', req, res);
    return { message: 'Đã đăng xuất' };
  }

  @Post('forgot-password')
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Gửi email chứa liên kết đặt lại mật khẩu' })
  @ApiResponse({ status: 200, description: 'Luôn trả cùng một thông báo, dù email có tồn tại hay không' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đặt mật khẩu mới bằng token trong email' })
  @ApiResponse({ status: 400, description: 'Token sai, đã dùng hoặc hết hạn' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.password);
  }

  /** Applies an email/phone change once its owner opens the link sent by email. */
  @Post('confirm-contact')
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận đổi email / số điện thoại bằng liên kết trong email' })
  @ApiResponse({ status: 400, description: 'Liên kết sai, đã dùng, đã bị thay bằng yêu cầu mới hoặc hết hạn' })
  async confirmContact(@Body() dto: ConfirmContactDto, @Ip() ip: string) {
    return this.authService.confirmContactChange(dto.token, ip);
  }

  @Patch('me')
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cập nhật email, số điện thoại, nơi thường trú (cần mật khẩu hiện tại)' })
  @ApiResponse({ status: 400, description: 'Mật khẩu hiện tại không đúng' })
  @ApiResponse({ status: 409, description: 'Email/số điện thoại đã thuộc tài khoản khác' })
  async updateMe(@CurrentUser() user: User, @Body() dto: UpdateAccountDto, @Ip() ip: string) {
    return this.authService.updateAccount(user, dto, ip);
  }

  @Get('me')
  @SkipThrottle()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lấy thông tin tài khoản hiện tại' })
  async me(@CurrentUser() user: User) {
    return this.authService.me(user);
  }
}
