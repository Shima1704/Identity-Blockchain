import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BlockedIdentity } from '../../database/entities/blocked-identity.entity';
import { BlocklistService } from './blocklist.service';

/** Blocks used by sign-up (AuthModule), identity verification (KycModule) and the back office (AdminModule). */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([BlockedIdentity])],
  providers: [BlocklistService],
  exports: [BlocklistService],
})
export class BlocklistModule {}
