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

/** The back-office account behind a request. */
export interface StaffPrincipal {
  id: string;              // staff account id, or "admin" for the root administrator
  username: string;
  fullName: string;
  role: StaffRole;
  mustChangePassword: boolean;
  /** Provinces a manager may see and act on; null for the administrator (every province). */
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

/** Roles allowed on a route; without it, every staff role is allowed. */
export const StaffRoles = (...roles: StaffRole[]) => SetMetadata(ROLES_KEY, roles);

/** Routes still reachable while the account must change its temporary password. */
export const AllowDuringPasswordChange = () => SetMetadata(PASSWORD_CHANGE_KEY, true);

export const CurrentStaff = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): StaffPrincipal => ctx.switchToHttp().getRequest().staff,
);

export const ROOT_ADMIN_NAME = 'Quản trị viên';

/**
 * Accepts only tokens issued by the back-office login. Manager accounts are re-read on every
 * request, so disabling an account or changing its password ends its sessions immediately.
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
    // 1 s of slack: iat has second precision.
    if (!staff || !staff.isActive || issuedAt < staff.passwordChangedAt.getTime() - 1000) {
      throw new UnauthorizedException('Phiên đăng nhập không còn hiệu lực, vui lòng đăng nhập lại');
    }
    return {
      id: staff.id, username: staff.username, fullName: staff.fullName,
      role: StaffRole.MANAGER, mustChangePassword: staff.mustChangePassword,
      // Read on every request: a change of assignment applies immediately.
      provinces: staff.provinceCodes ?? [],
    };
  }
}
