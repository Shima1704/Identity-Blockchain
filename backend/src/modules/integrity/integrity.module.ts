import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BlockchainModule } from '../../blockchain/blockchain.module';
import { AuditAnchor } from '../../database/entities/audit-anchor.entity';
import { AuditLog } from '../../database/entities/audit-log.entity';
import { IdentityVersion } from '../../database/entities/identity-version.entity';
import { Identity } from '../../database/entities/identity.entity';
import { StaffNotification } from '../../database/entities/staff-notification.entity';
import { AuditService } from './audit.service';
import { IntegrityScheduler } from './integrity.scheduler';
import { IntegrityService } from './integrity.service';

/** Phát hiện sửa trái phép: dấu vân tay hồ sơ, lịch sử phiên bản, và nhật ký hoạt động dạng chuỗi mã băm. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Identity, IdentityVersion, AuditLog, AuditAnchor, StaffNotification]),
    BlockchainModule,
  ],
  providers: [AuditService, IntegrityService, IntegrityScheduler],
  exports: [AuditService, IntegrityService],
})
export class IntegrityModule {}
