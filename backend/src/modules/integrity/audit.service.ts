import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { AnchorHasher } from '../../common/anchor-hash';
import { BlockchainService } from '../../blockchain/blockchain.service';
import { AuditAnchor } from '../../database/entities/audit-anchor.entity';
import { AuditAction, AuditLog } from '../../database/entities/audit-log.entity';
import { AuditQueryDto } from '../admin/admin.dto';
import { Paginated, paginate } from '../admin/pagination';

export interface AuditTarget {
  type: 'user' | 'staff';
  id: string;
  label?: string | null;
}

export interface AuditActor {
  id: string | null;
  username: string;
  role: string;
}

export const SYSTEM_ACTOR: AuditActor = { id: null, username: 'system', role: 'system' };

const GENESIS = '0'.repeat(64);
/** Khoá của pg_advisory_xact_lock: mỗi lúc chỉ một bên ghi, để chuỗi không bao giờ bị rẽ nhánh. */
const CHAIN_LOCK = 742_001;

/** JSON với khoá của object được sắp xếp, để jsonb (vốn đổi thứ tự khoá) cho cùng mã băm. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().filter(k => obj[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export interface ChainCheck {
  ok: boolean;
  entries: number;
  /** Mục đầu tiên không còn khớp, và lý do. */
  brokenAt: number | null;
  problem: 'modified' | 'deleted' | 'anchor_mismatch' | 'anchored_entry_missing' | null;
  anchors: { checked: number; latestSeq: number | null; chain: 'match' | 'mismatch' | 'unavailable' | 'none' };
  checkedAt: string;
}

/**
 * Nhật ký hoạt động của trang quản trị, lưu dạng chuỗi mã băm: mỗi mục lưu HMAC của
 * nội dung cùng với mã băm của mục trước. Sửa một mục làm hỏng mã băm của nó và mọi
 * mã băm sau nó; xoá một mục để lại khoảng trống trong dãy số thứ tự. Đầu chuỗi được neo lên
 * Blockchain định kỳ, nên kể cả viết lại toàn bộ chuỗi cũng bị phát hiện tới điểm neo gần nhất.
 */
@Injectable()
export class AuditService implements OnModuleInit {
  private readonly logger = new Logger(AuditService.name);
  private hasher?: AnchorHasher;
  private lastCheck: ChainCheck | null = null;

  constructor(
    @InjectRepository(AuditLog) private readonly repo: Repository<AuditLog>,
    @InjectRepository(AuditAnchor) private readonly anchors: Repository<AuditAnchor>,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly blockchain: BlockchainService,
  ) {}

  private get mac(): AnchorHasher {
    return (this.hasher ??= AnchorHasher.fromConfig(this.config.get<string>('anchorHashKey'), this.config.get<string>('aes.secretKey') ?? ''));
  }

  /** Các mục được ghi trước khi có chuỗi được nối chuỗi một lần, theo đúng thứ tự ban đầu. */
  async onModuleInit() {
    try {
      const pending = await this.repo.count({ where: { seq: null as unknown as string } });
      if (!pending) return;
      await this.dataSource.transaction(async m => {
        await m.query('SELECT pg_advisory_xact_lock($1)', [CHAIN_LOCK]);
        let last = await this.last(m);
        const rows = await m.getRepository(AuditLog).createQueryBuilder('a').where('a.seq IS NULL')
          .orderBy('a.created_at', 'ASC').addOrderBy('a.id', 'ASC').getMany();
        for (const row of rows) {
          this.link(row, last);
          await m.getRepository(AuditLog).update(row.id, { seq: row.seq, prevHash: row.prevHash, hash: row.hash });
          last = row;
        }
      });
      this.logger.log(`Activity log: ${pending} existing entr${pending === 1 ? 'y' : 'ies'} added to the hash chain`);
    } catch (err) {
      this.logger.error(`Activity log chain backfill failed: ${(err as Error).message}`);
    }
  }

  private async last(m: EntityManager): Promise<AuditLog | null> {
    return m.getRepository(AuditLog).createQueryBuilder('a').where('a.seq IS NOT NULL')
      .orderBy('a.seq', 'DESC').limit(1).getOne();
  }

  /** Nội dung được băm của một mục: mọi trường quan trọng, theo thứ tự cố định. */
  entryHash(e: AuditLog): string {
    return this.mac.mac(canonicalJson([
      String(e.seq), e.prevHash, e.actorId, e.actorUsername, e.actorRole, e.action, e.targetType, e.targetId,
      e.targetLabel, e.details ?? null, e.ip, new Date(e.createdAt).toISOString(),
    ]));
  }

  private link(e: AuditLog, prev: AuditLog | null) {
    e.seq = String(prev ? Number(prev.seq) + 1 : 1);
    e.prevHash = prev?.hash ?? GENESIS;
    e.hash = this.entryHash(e);
  }

  /** Ghi một thao tác. Ghi nhật ký thất bại thì được báo lỗi nhưng không bao giờ làm hỏng chính thao tác đó. */
  async log(
    actor: AuditActor,
    action: AuditAction,
    target?: AuditTarget | null,
    details?: Record<string, unknown> | null,
    ip?: string | null,
  ): Promise<void> {
    try {
      await this.dataSource.transaction(async m => {
        await m.query('SELECT pg_advisory_xact_lock($1)', [CHAIN_LOCK]);
        const entry = m.getRepository(AuditLog).create({
          actorId: actor.id,
          actorUsername: actor.username.slice(0, 50),
          actorRole: actor.role,
          action,
          targetType: target?.type ?? null,
          targetId: target?.id ?? null,
          targetLabel: target?.label?.slice(0, 150) ?? null,
          details: details ? JSON.parse(JSON.stringify(details)) : null,
          ip: ip?.slice(0, 64) ?? null,
          createdAt: new Date(),
        });
        this.link(entry, await this.last(m));
        await m.getRepository(AuditLog).save(entry);
      });
    } catch (err) {
      this.logger.error(`Audit log write failed (${action} by ${actor.username}): ${(err as Error).message}`);
    }
  }

  async list(q: AuditQueryDto): Promise<Paginated<AuditLog>> {
    const qb = this.repo.createQueryBuilder('a').orderBy('a.seq', 'DESC', 'NULLS LAST').addOrderBy('a.created_at', 'DESC');
    if (q.action) qb.andWhere('a.action = :action', { action: q.action });
    if (q.actorId) qb.andWhere('a.actor_id = :actorId', { actorId: q.actorId });
    if (q.targetId) qb.andWhere('a.target_id = :targetId', { targetId: q.targetId });
    if (q.from) qb.andWhere('a.created_at >= :from', { from: q.from });
    if (q.to) qb.andWhere('a.created_at <= :to', { to: q.to });
    if (q.search) {
      qb.andWhere('(a.actor_username ILIKE :s OR a.target_label ILIKE :s)', { s: `%${escapeLike(q.search)}%` });
    }
    const [items, total] = await qb.skip((q.page - 1) * q.limit).take(q.limit).getManyAndCount();
    return paginate(items, total, q.page, q.limit);
  }

  /* ── Kiểm chứng ──────────────────────────────────────────────────────── */

  /** Duyệt toàn bộ chuỗi, rồi so các điểm đã neo với Blockchain. */
  async verify(): Promise<ChainCheck> {
    const result: ChainCheck = {
      ok: true, entries: 0, brokenAt: null, problem: null,
      anchors: { checked: 0, latestSeq: null, chain: 'none' }, checkedAt: new Date().toISOString(),
    };
    const fail = (seq: number, problem: ChainCheck['problem']) => {
      if (result.ok) Object.assign(result, { ok: false, brokenAt: seq, problem });
    };

    const hashes = new Map<number, string>();
    let prev: AuditLog | null = null;
    for (let offset = 0; ; offset += 1000) {
      const rows = await this.repo.createQueryBuilder('a').where('a.seq IS NOT NULL')
        .orderBy('a.seq', 'ASC').skip(offset).take(1000).getMany();
      if (!rows.length) break;
      for (const row of rows) {
        const seq = Number(row.seq);
        const expected = prev ? Number(prev.seq) + 1 : 1;
        if (seq !== expected) fail(expected, 'deleted');
        else if (row.prevHash !== (prev?.hash ?? GENESIS) || row.hash !== this.entryHash(row)) fail(seq, 'modified');
        hashes.set(seq, row.hash!);
        prev = row;
        result.entries++;
      }
    }

    // Điểm neo: Blockchain là chuẩn đối chiếu, bảng audit_anchors chỉ ghi chỗ cần tra.
    if (this.blockchain.isAvailable) {
      try {
        const latest = await this.blockchain.latestAuditSeq();
        result.anchors.latestSeq = latest || null;
        const seqs = new Set((await this.anchors.find({ select: { seq: true } })).map(a => Number(a.seq)));
        if (latest) seqs.add(latest);
        let mismatch = false;
        for (const seq of [...seqs].sort((a, b) => a - b)) {
          const onChain = await this.blockchain.auditAnchor(seq);
          if (!onChain) continue;
          result.anchors.checked++;
          const local = hashes.get(seq);
          if (!local) { fail(seq, 'anchored_entry_missing'); mismatch = true; }
          else if (local !== onChain) { fail(seq, 'anchor_mismatch'); mismatch = true; }
        }
        result.anchors.chain = result.anchors.checked ? (mismatch ? 'mismatch' : 'match') : 'none';
      } catch (err) {
        result.anchors.chain = 'unavailable';
        this.logger.warn(`Audit anchor check failed: ${(err as Error).message}`);
      }
    } else {
      result.anchors.chain = 'unavailable';
    }

    if (!result.ok) this.logger.error(`ACTIVITY LOG TAMPERED: ${result.problem} at entry #${result.brokenAt}`);
    this.lastCheck = result;
    return result;
  }

  get lastVerification(): ChainCheck | null {
    return this.lastCheck;
  }

  /* ── Neo lên Blockchain ──────────────────────────────────────────────── */

  /** Ghi đầu chuỗi hiện tại lên Blockchain nếu nó đã thay đổi kể từ lần neo trước. */
  async anchorNow(): Promise<{ status: 'anchored' | 'up_to_date' | 'unavailable' | 'empty'; seq?: number; txHash?: string }> {
    if (!this.blockchain.isAvailable) return { status: 'unavailable' };
    const head = await this.repo.createQueryBuilder('a').where('a.seq IS NOT NULL').orderBy('a.seq', 'DESC').limit(1).getOne();
    if (!head) return { status: 'empty' };
    const seq = Number(head.seq);
    if (seq <= await this.blockchain.latestAuditSeq()) return { status: 'up_to_date', seq };
    const tx = await this.blockchain.anchorAuditLog(seq, head.hash!);
    if (!tx) return { status: 'unavailable' };
    await this.anchors.save(this.anchors.create({ seq: String(seq), hash: head.hash!, txHash: tx.txHash, blockNumber: String(tx.blockNumber) }));
    this.logger.log(`Activity log anchored at entry #${seq} (tx ${tx.txHash})`);
    return { status: 'anchored', seq, txHash: tx.txHash };
  }

  async status() {
    const [entries, latest] = await Promise.all([
      this.repo.count(),
      this.anchors.find({ order: { seq: 'DESC' }, take: 1 }),
    ]);
    return { entries, lastAnchor: latest[0] ?? null, lastCheck: this.lastCheck };
  }
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, m => `\\${m}`);
}
