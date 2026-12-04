import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata,
  UnauthorizedException, createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ADMIN_SUBJECT } from '../../common/admin-credentials';
import { StaffAccount, StaffRole } from '../../database/entities/staff-account.entity';

/** Tài khoản quản trị đứng sau một request. */
export interface StaffPrincipal {
  id: string;              // id tài khoản nhân viên, hoặc "admin" với quản trị viên gốc
  username: string;
  fullName: string;
  role: StaffRole;
  mustChangePassword: boolean;
  /** Các tỉnh người quản lý được xem và thao tác; null với quản trị viên (mọi tỉnh). */
  provinces: string[] | null;
}

export interface StaffTokenPayload {
  sub: string;
  username: string;
  role: StaffRole;
  kind: 'staff';
  iat?: number;
}

const ROLES_KEY = 'staff_roles';
const PASSWORD_CHANGE_KEY = 'staff_allow_password_change';

/** Các vai trò được phép trên một route; không có thì mọi vai trò nhân viên đều được. */
export const StaffRoles = (...roles: StaffRole[]) => SetMetadata(ROLES_KEY, roles);

/** Các route vẫn vào được khi tài khoản phải đổi mật khẩu tạm. */
export const AllowDuringPasswordChange = () => SetMetadata(PASSWORD_CHANGE_KEY, true);

export const CurrentStaff = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): StaffPrincipal => ctx.switchToHttp().getRequest().staff,
);

export const ROOT_ADMIN_NAME = 'Quản trị viên';

/**
 * Chỉ nhận token do trang đăng nhập quản trị cấp. Tài khoản quản lý được đọc lại ở mỗi
 * request, nên vô hiệu hoá tài khoản hay đổi mật khẩu sẽ kết thúc các phiên của nó ngay lập tức.
 */
@Injectable()
export class StaffGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    @InjectRepository(StaffAccount) private readonly staffRepo: Repository<StaffAccount>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const [type, token] = String(req.headers.authorization ?? '').split(' ');
    if (type !== 'Bearer' || !token) throw new UnauthorizedException('Thiếu token xác thực');

    let payload: StaffTokenPayload & { isAdmin?: boolean };
    try {
      payload = this.jwt.verify(token);
    } catch {
      throw new UnauthorizedException('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại');
    }

    const principal = await this.resolve(payload);
    const roles = this.reflector.getAllAndOverride<StaffRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (roles && !roles.includes(principal.role)) {
      throw new ForbiddenException('Bạn không có quyền thực hiện chức năng này');
    }
    const allowed = this.reflector.get<boolean>(PASSWORD_CHANGE_KEY, ctx.getHandler());
    if (principal.mustChangePassword && !allowed) {
      throw new ForbiddenException('Bạn cần đổi mật khẩu tạm trước khi tiếp tục');
    }
    req.staff = principal;
    return true;
  }

  private async resolve(payload: StaffTokenPayload): Promise<StaffPrincipal> {
    if (payload.role === StaffRole.ADMIN && payload.sub === ADMIN_SUBJECT) {
      return { id: ADMIN_SUBJECT, username: payload.username, fullName: ROOT_ADMIN_NAME, role: StaffRole.ADMIN, mustChangePassword: false, provinces: null };
    }
    if (payload.kind !== 'staff' || payload.role !== StaffRole.MANAGER) {
      throw new UnauthorizedException('Token không hợp lệ cho trang quản trị');
    }
    const staff = await this.staffRepo.findOne({ where: { id: payload.sub } });
    const issuedAt = (payload.iat ?? 0) * 1000;
    // Nới 1 giây: iat chỉ chính xác đến giây.
    if (!staff || !staff.isActive || issuedAt < staff.passwordChangedAt.getTime() - 1000) {
      throw new UnauthorizedException('Phiên đăng nhập không còn hiệu lực, vui lòng đăng nhập lại');
    }
    return {
      id: staff.id, username: staff.username, fullName: staff.fullName,
      role: StaffRole.MANAGER, mustChangePassword: staff.mustChangePassword,
      // Đọc ở mỗi request: thay đổi phân công có hiệu lực ngay.
      provinces: staff.provinceCodes ?? [],
    };
  }
}
