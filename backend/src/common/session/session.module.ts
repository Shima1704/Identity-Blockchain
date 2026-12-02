import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RefreshToken } from '../../database/entities/refresh-token.entity';
import { SessionService } from './session.service';

/** Refresh-token sessions, shared by citizen sign-in (AuthModule) and staff sign-in (AdminModule). */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([RefreshToken])],
  providers: [SessionService],
  exports: [SessionService],
})
export class SessionModule {}
