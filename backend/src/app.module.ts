import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HttpModule } from '@nestjs/axios';
import { ThrottlerModule } from '@nestjs/throttler';

import configuration from './config/configuration';
import { User }     from './database/entities/user.entity';
import { Identity } from './database/entities/identity.entity';
import { StaffAccount } from './database/entities/staff-account.entity';
import { AuditLog } from './database/entities/audit-log.entity';
import { StaffNotification } from './database/entities/staff-notification.entity';
import { IdentityVersion } from './database/entities/identity-version.entity';
import { FaceAttempt } from './database/entities/face-attempt.entity';
import { UserConsent } from './database/entities/user-consent.entity';
import { AuditAnchor } from './database/entities/audit-anchor.entity';
import { RefreshToken } from './database/entities/refresh-token.entity';
import { ContactChange } from './database/entities/contact-change.entity';
import { BlockedIdentity } from './database/entities/blocked-identity.entity';
import { BlocklistModule } from './common/blocklist/blocklist.module';
import { SessionModule } from './common/session/session.module';

import { AuthModule }       from './modules/auth/auth.module';
import { UsersModule }      from './modules/users/users.module';
import { KycModule }        from './modules/kyc/kyc.module';
import { AdminModule }      from './modules/admin/admin.module';
import { BlockchainModule } from './blockchain/blockchain.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),

    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type:        'postgres',
        ...(config.get<string>('database.url')
          ? { url: config.get<string>('database.url') }
          : {
              host:     config.get<string>('database.host'),
              port:     config.get<number>('database.port'),
              username: config.get<string>('database.username'),
              password: config.get<string>('database.password'),
              database: config.get<string>('database.database'),
            }),
        ssl:         config.get<boolean>('database.ssl') ? { rejectUnauthorized: true } : false,
        entities:    [User, Identity, StaffAccount, AuditLog, StaffNotification, IdentityVersion, AuditAnchor, RefreshToken, ContactChange, BlockedIdentity, FaceAttempt, UserConsent],
        synchronize: config.get<boolean>('database.synchronize'),
        logging:     false,
      }),
    }),

    HttpModule.register({ timeout: 30_000 }),
    // Chỉ áp dụng ở nơi dùng ThrottlerGuard (các endpoint xác thực); giới hạn tính theo IP của client.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 20 }],
      errorMessage: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.',
    }),
    SessionModule,
    BlocklistModule,
    BlockchainModule,
    UsersModule,
    AuthModule,
    AdminModule,
    KycModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
