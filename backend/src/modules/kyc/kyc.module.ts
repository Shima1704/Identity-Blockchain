import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HttpModule } from '@nestjs/axios';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';
import { ConsentService } from './consent.service';
import { Identity } from '../../database/entities/identity.entity';
import { User } from '../../database/entities/user.entity';
import { FaceAttempt } from '../../database/entities/face-attempt.entity';
import { UserConsent } from '../../database/entities/user-consent.entity';
import { BlockchainModule } from '../../blockchain/blockchain.module';
import { IntegrityModule } from '../integrity/integrity.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Identity, User, FaceAttempt, UserConsent]),
    HttpModule,
    BlockchainModule,
    IntegrityModule,
  ],
  controllers: [KycController],
  providers: [KycService, ConsentService],
  exports: [KycService, ConsentService],
})
export class KycModule {}
