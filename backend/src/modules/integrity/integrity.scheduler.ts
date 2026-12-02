import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from './audit.service';
import { IntegrityService } from './integrity.service';
import { SessionService } from '../../common/session/session.service';

const STARTUP_DELAY_MS = 15_000;

/**
 * Background checks: every INTEGRITY_SCAN_MINUTES (default 60) all profiles are compared with the
 * blockchain and the activity log chain is verified; every AUDIT_ANCHOR_MINUTES (default 60) the
 * head of the activity log is anchored on the blockchain. 0 disables a job.
 */
@Injectable()
export class IntegrityScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(IntegrityScheduler.name);
  private readonly timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly integrity: IntegrityService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly sessions: SessionService,
  ) {}

  private minutes(name: string): number {
    const v = Number(this.config.get<string>(name) ?? 60);
    return Number.isFinite(v) && v >= 0 ? v : 60;
  }

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    const scan = this.minutes('INTEGRITY_SCAN_MINUTES');
    const anchor = this.minutes('AUDIT_ANCHOR_MINUTES');
    const first = setTimeout(async () => {
      await this.run('hash upgrade', () => this.integrity.upgradeHashes());
      if (scan) await this.scan();
      if (anchor) await this.run('audit anchor', () => this.audit.anchorNow());
    }, STARTUP_DELAY_MS);
    this.timers.push(first);
    if (scan) this.timers.push(setInterval(() => void this.scan(), scan * 60_000));
    if (anchor) this.timers.push(setInterval(() => void this.run('audit anchor', () => this.audit.anchorNow()), anchor * 60_000));
    this.timers.forEach(t => t.unref());
  }

  onModuleDestroy() {
    this.timers.forEach(t => clearTimeout(t));
  }

  private async scan() {
    if (this.running) return;
    this.running = true;
    try {
      await this.run('integrity scan', () => this.integrity.scanAll());
      await this.run('auto-anchor', () => this.integrity.anchorPending());
      await this.run('activity log check', () => this.audit.verify());
      await this.run('session cleanup', () => this.sessions.purgeExpired());
    } finally {
      this.running = false;
    }
  }

  private async run(name: string, job: () => Promise<unknown>) {
    try {
      await job();
    } catch (err) {
      this.logger.warn(`${name} failed: ${(err as Error).message}`);
    }
  }
}
