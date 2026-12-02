import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { BlockchainService } from './blockchain/blockchain.service';

/** Liveness probe for the hosting platform (Railway/Render health check). Reveals no configuration. */
@Controller('health')
export class HealthController {
  constructor(private readonly db: DataSource, private readonly blockchain: BlockchainService) {}

  @Get()
  async health() {
    try {
      await this.db.query('SELECT 1');
    } catch {
      throw new ServiceUnavailableException({ status: 'error', database: false });
    }
    return { status: 'ok', database: true, blockchain: this.blockchain.isAvailable };
  }
}
