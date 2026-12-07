import {
  Body, Controller, Get, HttpCode, HttpStatus, Ip, Param, ParseUUIDPipe, Post, Query, Req, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionService } from '../../common/session/session.service';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Response } from 'express';
import { StaffRole } from '../../database/entities/staff-account.entity';
import {
  AdminPasswordDto, AuditQueryDto, DeleteUserDto, BulkCreateStaffDto, IntegrityIssuesQueryDto, ChangeOwnPasswordDto, CreateStaffDto, DeleteStaffDto, NotifyStaffDto, ProvinceQueryDto, ResetStaffPasswordDto,
  ReviewDecisionDto, SetActiveDto, SetProvincesDto, StaffListQueryDto, StaffLoginDto, UserListQueryDto,
} from './admin.dto';
import { AdminService } from './admin.service';
import { AuditService } from '../integrity/audit.service';
import { AllowDuringPasswordChange, CurrentStaff, StaffGuard, StaffPrincipal, StaffRoles } from './staff-auth';
import { StaffService } from './staff.service';

/**
 * Trang quản trị. Hai vai trò dùng chung một trang đăng nhập:
 *  - manager (quản lý): xử lý tài khoản người dùng (tìm kiếm, hàng đợi duyệt, vô hiệu hoá/mở khoá);
 *  - admin (quản trị viên): mọi việc của quản lý, cộng thêm tài khoản quản lý và nhật ký hoạt động.
 */
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly staff: StaffService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  /* ── Phiên đăng nhập ─────────────────────────────────────────────────── */

  @Post('login')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: StaffLoginDto, @Ip() ip: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.staff.login(dto.username, dto.password, ip);
    await this.sessions.open('staff', result.staff.id, req, res, this.staff.sessionFingerprint(result.staff.id));
    return result;
  }

  /** Access token mới từ cookie refresh HttpOnly (cookie được thay cùng lúc). */
  @Post('refresh')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const session = await this.sessions.rotate('staff', req, res);
    const result = session && (await this.staff.refreshAccess(session.subjectId, session.fingerprint));
    if (!result) {
      if (session) await this.sessions.revokeAll('staff', session.subjectId);
      throw new UnauthorizedException('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }
    return result;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.close('staff', req, res);
    return { message: 'Đã đăng xuất' };
  }

  @Get('me')
  @UseGuards(StaffGuard)
  @AllowDuringPasswordChange()
  me(@CurrentStaff() me: StaffPrincipal) {
    return me;
  }

  @Post('me/password')
  @UseGuards(ThrottlerGuard, StaffGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @AllowDuringPasswordChange()
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentStaff() me: StaffPrincipal, @Body() dto: ChangeOwnPasswordDto, @Ip() ip: string,
    @Req() req: Request, @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.staff.changeOwnPassword(me, dto, ip);
    // Mọi phiên khác đã bị thu hồi; trình duyệt này tiếp tục với một phiên mới.
    await this.sessions.open('staff', me.id, req, res);
    return result;
  }

  /** Tin nhắn từ quản trị viên (cảnh báo, xoá tài khoản). */
  @Get('me/notifications')
  @UseGuards(StaffGuard)
  @AllowDuringPasswordChange()
  myNotifications(@CurrentStaff() me: StaffPrincipal) {
    return this.staff.myNotifications(me);
  }

  /** Đánh dấu đã đọc một thông báo (body.id) hoặc tất cả. */
  @Post('me/notifications/read')
  @UseGuards(StaffGuard)
  @AllowDuringPasswordChange()
  @HttpCode(HttpStatus.OK)
  markRead(@CurrentStaff() me: StaffPrincipal, @Body('id', new ParseUUIDPipe({ optional: true })) id?: string) {
    return this.staff.markRead(me, id);
  }

  /* ── Quản trị viên và quản lý ────────────────────────────────────────── */

  @Get('dashboard')
  @UseGuards(StaffGuard)
  async dashboard(@CurrentStaff() me: StaffPrincipal) {
    const stats = await this.admin.getDashboard(me);
    return me.role === StaffRole.ADMIN ? { ...stats, staff: await this.staff.counts() } : stats;
  }

  /** Số người dùng và hồ sơ chờ duyệt theo tỉnh; với quản trị viên có thêm danh sách quản lý của từng tỉnh. */
  @Get('provinces')
  @UseGuards(StaffGuard)
  async provinces(@CurrentStaff() me: StaffPrincipal) {
    const stats = await this.admin.provinceStats(me);
    if (me.role !== StaffRole.ADMIN) return stats;
    const managers = await this.staff.managersByProvince();
    return { ...stats, items: stats.items.map(p => ({ ...p, managers: managers.get(p.code) ?? [] })) };
  }

  @Get('users')
  @UseGuards(StaffGuard)
  users(@CurrentStaff() me: StaffPrincipal, @Query() q: UserListQueryDto) {
    return this.admin.listUsers(me, q);
  }

  @Get('users/:id')
  @UseGuards(StaffGuard)
  user(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) {
    return this.admin.getUser(me, id, ip);
  }

  /** Hiện đủ số CCCD (mặc định trang quản trị chỉ trả 4 số cuối); mỗi lần gọi đều ghi nhật ký. */
  @Post('users/:id/reveal-cccd')
  @HttpCode(HttpStatus.OK)
  @UseGuards(StaffGuard)
  revealCccd(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) {
    return this.admin.revealCccdNumber(me, id, ip);
  }

  /** Ảnh trên thẻ định danh số VNChain của người dùng (trang quản trị không bao giờ trả ảnh CCCD thật). */
  @Get('users/:id/card-photo')
  @UseGuards(StaffGuard)
  async cardPhoto(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const jpeg = await this.admin.getCardPhoto(me, id);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(jpeg);
  }

  @Post('users/:id/review')
  @UseGuards(StaffGuard)
  @HttpCode(HttpStatus.OK)
  review(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDecisionDto, @Ip() ip: string) {
    return this.admin.review(me, id, dto, ip);
  }

  @Post('users/:id/status')
  @UseGuards(StaffGuard)
  @HttpCode(HttpStatus.OK)
  setUserStatus(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetActiveDto, @Ip() ip: string) {
    return this.admin.setUserActive(me, id, dto.active, dto.reason, ip);
  }

  @Post('users/:id/unlock')
  @UseGuards(StaffGuard)
  @HttpCode(HttpStatus.OK)
  unlockUser(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) {
    return this.admin.unlockUser(me, id, ip);
  }

  /** So sánh hồ sơ với Blockchain ngay bây giờ. */
  @Post('users/:id/integrity/check')
  @UseGuards(StaffGuard)
  @HttpCode(HttpStatus.OK)
  checkIntegrity(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.checkIntegrity(me, id);
  }

  /** Khôi phục phiên bản gần nhất khớp với Blockchain. Cần mật khẩu quản trị viên. */
  @Post('users/:id/integrity/restore')
  @UseGuards(ThrottlerGuard, StaffGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async restoreIntegrity(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminPasswordDto, @Ip() ip: string) {
    await this.staff.assertAdminPassword(me, dto.adminPassword);
    return this.admin.restoreIntegrity(me, id, ip);
  }

  /** Xoá tài khoản người dùng và toàn bộ dữ liệu (hồ sơ, lịch sử, ảnh CCCD, ảnh khuôn mặt). Cần mật khẩu admin. */
  @Post('users/:id/delete')
  @UseGuards(ThrottlerGuard, StaffGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async deleteUser(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DeleteUserDto, @Ip() ip: string) {
    await this.staff.assertAdminPassword(me, dto.adminPassword);
    return this.admin.deleteUser(me, id, dto.reason, dto.allowReRegister, ip);
  }

  /** Tài khoản đã xoá không được đăng ký lại (email, số điện thoại và CCCD bị chặn). */
  @Get('blocked')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  listBlocked(@Query('all') all?: string) {
    return this.admin.listBlocked(all === '1');
  }

  @Post('blocked/:id/lift')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  liftBlock(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) {
    return this.admin.liftBlock(me, id, ip);
  }

  /** Ghi một hồ sơ còn thiếu lên Blockchain. */
  @Post('users/:id/integrity/anchor')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  anchorIdentity(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) {
    return this.admin.anchorIdentity(me, id, ip);
  }

  /** DID đầy đủ và mã giao dịch: chỉ quản trị viên. */
  @Get('blockchain')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  blockchain(@CurrentStaff() me: StaffPrincipal, @Query() q: ProvinceQueryDto) {
    return this.admin.listBlockchain(me, q);
  }

  /* ── Chỉ quản trị viên: tài khoản quản lý và nhật ký hoạt động ─────── */

  @Get('staff')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  staffList(@Query() q: StaffListQueryDto) {
    return this.staff.list(q);
  }

  @Post('staff')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  createStaff(@CurrentStaff() me: StaffPrincipal, @Body() dto: CreateStaffDto, @Ip() ip: string) {
    return this.staff.create(me, dto, ip);
  }

  @Post('staff/bulk')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  bulkCreateStaff(@CurrentStaff() me: StaffPrincipal, @Body() dto: BulkCreateStaffDto, @Ip() ip: string) {
    return this.staff.bulkCreate(me, dto.provinceCodes, ip);
  }

  @Post('staff/:id/provinces')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  setStaffProvinces(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetProvincesDto, @Ip() ip: string) {
    return this.staff.setProvinces(me, id, dto.provinceCodes, ip);
  }

  /** Requires the administrator's password again; the reason is sent to the manager. */
  @Post('staff/:id/delete')
  @UseGuards(ThrottlerGuard, StaffGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  deleteStaff(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DeleteStaffDto, @Ip() ip: string) {
    return this.staff.delete(me, id, dto, ip);
  }

  @Post('staff/:id/notify')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  notifyStaff(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NotifyStaffDto, @Ip() ip: string) {
    return this.staff.notify(me, id, dto, ip);
  }

  @Post('staff/:id/status')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  setStaffStatus(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetActiveDto, @Ip() ip: string) {
    return this.staff.setActive(me, id, dto.active, dto.reason, ip);
  }

  @Post('staff/:id/reset-password')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  resetStaffPassword(@CurrentStaff() me: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResetStaffPasswordDto, @Ip() ip: string) {
    return this.staff.resetPassword(me, id, dto.password, ip);
  }

  @Get('audit')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  auditLog(@Query() q: AuditQueryDto) {
    return this.audit.list(q);
  }

  /* ── Chỉ quản trị viên: toàn vẹn dữ liệu ─────────────────────────────── */

  @Get('integrity')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  async integrity() {
    return { profiles: await this.admin.integritySummary(), auditLog: await this.audit.status() };
  }

  @Get('integrity/issues')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  integrityIssues(@Query() q: IntegrityIssuesQueryDto) {
    return this.admin.integrityIssues(q);
  }

  @Post('integrity/scan')
  @UseGuards(ThrottlerGuard, StaffGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  integrityScan() {
    return this.admin.runIntegrityScan();
  }

  /** Duyệt chuỗi mã băm của nhật ký hoạt động và so với các điểm neo trên Blockchain. */
  @Post('audit/verify')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  verifyAuditLog() {
    return this.audit.verify();
  }

  @Post('audit/anchor')
  @UseGuards(StaffGuard)
  @StaffRoles(StaffRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  anchorAuditLog() {
    return this.audit.anchorNow();
  }
}
