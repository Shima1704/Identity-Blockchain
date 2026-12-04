import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

import { User } from '../../database/entities/user.entity';
import { Identity } from '../../database/entities/identity.entity';
import { StaffAccount } from '../../database/entities/staff-account.entity';
import { AuditLog } from '../../database/entities/audit-log.entity';
import { StaffNotification } from '../../database/entities/staff-notification.entity';
import { BlockchainModule } from '../../blockchain/blockchain.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { IntegrityModule } from '../integrity/integrity.module';
import { StaffService } from './staff.service';
import { StaffGuard } from './staff-auth';
import { MailService } from '../../common/mail.service';
import { UnfinishedAccountsService } from './unfinished-accounts.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Identity, StaffAccount, AuditLog, StaffNotification]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get('jwt.secret'),
        signOptions: { expiresIn: config.get('admin.tokenExpiresIn') || '15m' },
      }),
    }),
    BlockchainModule,
    IntegrityModule,
  ],
  providers: [AdminService, StaffService, StaffGuard, MailService, UnfinishedAccountsService],
  controllers: [AdminController],
})
export class AdminModule {}
