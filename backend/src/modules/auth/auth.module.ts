import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { UsersModule } from '../users/users.module';
import { MailService } from '../../common/mail.service';
import { KycModule } from '../kyc/kyc.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ContactChange } from '../../database/entities/contact-change.entity';
import { StaffNotification } from '../../database/entities/staff-notification.entity';
import { IntegrityModule } from '../integrity/integrity.module';

@Module({
  imports: [
    UsersModule,
    KycModule,
    IntegrityModule,
    TypeOrmModule.forFeature([ContactChange, StaffNotification]),
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        secret:      config.get<string>('jwt.secret'),
        signOptions: { expiresIn: config.get<string>('jwt.expiresIn') },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, MailService],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
