import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BlockedIdentity } from '../../database/entities/blocked-identity.entity';
import { BlocklistService } from './blocklist.service';

/** Danh sách chặn dùng cho đăng ký (AuthModule), xác thực danh tính (KycModule) và trang quản trị (AdminModule). */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([BlockedIdentity])],
  providers: [BlocklistService],
  exports: [BlocklistService],
})
export class BlocklistModule {}
