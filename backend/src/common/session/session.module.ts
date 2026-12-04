import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RefreshToken } from '../../database/entities/refresh-token.entity';
import { SessionService } from './session.service';

/** Phiên đăng nhập bằng refresh token, dùng chung cho đăng nhập công dân (AuthModule) và nhân viên (AdminModule). */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([RefreshToken])],
  providers: [SessionService],
  exports: [SessionService],
})
export class SessionModule {}
