import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuthService } from './auth.service';
import { LoginDto, RegisterDto } from './auth.dto';

const USER = {
  id: 'u1', email: 'an@gmail.com', phone: '0912345678', role: 'user',
  isActive: true, isLocked: false, lockedUntil: null, loginAttempts: 0,
};

const ADMIN = { username: 'admin', passwordHash: '' };

function setup(existing: Record<string, any> | null, passwordOk = false) {
  let attempts = 0;
  const users = {
    findByEmail: jest.fn(async (e: string) => (existing?.email === e ? existing : null)),
    findByPhone: jest.fn(async (p: string) => (existing?.phone === p ? existing : null)),
    findByPhoneOrEmail: jest.fn(async () => existing),
    create: jest.fn(async (dto: any) => ({ ...USER, ...dto, id: 'new' })),
    validatePassword: jest.fn(async () => passwordOk),
    burnPasswordCheck: jest.fn(async () => undefined),
    incrementLoginAttempts: jest.fn(async () => ++attempts),
    lockAccount: jest.fn(async () => undefined),
    resetLoginAttempts: jest.fn(async () => undefined),
    updateLastLogin: jest.fn(async () => undefined),
    sanitize: jest.fn((u: any) => u),
  };
  const jwt = { sign: jest.fn(() => 'jwt-token') };
  const mail = {
    sendEmailChanged: jest.fn(async () => undefined),
    sendEmailChangeRequested: jest.fn(async () => undefined),
    sendContactChangeConfirm: jest.fn(async (_to: string, _n: string, _link: string, _c: string[], _m: number) => undefined),
  };
  const kyc = { updateAddress: jest.fn(async () => undefined) };
  const contact = jest.fn(async (_id: string, changes: any) => ({ ...existing, ...changes }));
  Object.assign(users, { updateContact: contact });
  const config = { get: jest.fn((k: string) => (k === 'admin' ? ADMIN : k === 'frontendUrl' ? 'https://app.test' : undefined)) };
  // Bảng contact_changes trong bộ nhớ (hỗ trợ các bộ lọc IsNull() mà service dùng).
  const rows: any[] = [];
  const match = (r: any, w: any) => Object.entries(w).every(([k, v]: [string, any]) =>
    v && typeof v === 'object' && v._type === 'isNull' ? r[k] == null : r[k] === v);
  const changes = {
    rows,
    create: (v: any) => ({ ...v }),
    save: jest.fn(async (v: any) => { const r = { id: `c${rows.length + 1}`, confirmedAt: null, cancelledAt: null, createdAt: new Date(), ...v }; rows.push(r); return r; }),
    findOne: jest.fn(async ({ where, order }: any) => {
      const hit = rows.filter(r => match(r, where));
      return (order ? hit.reverse() : hit)[0] ?? null;
    }),
    update: jest.fn(async (w: any, patch: any) => { const hit = rows.filter(r => match(r, w)); hit.forEach(r => Object.assign(r, patch)); return { affected: hit.length }; }),
  };
  const notifications = { create: (v: any) => v, save: jest.fn(async (v: any) => v) };
  const audit = { log: jest.fn(async () => undefined) };
  Object.assign(users, { findById: jest.fn(async () => existing) });
  const consents = { grant: jest.fn(async () => ({})) };
  const service = new AuthService(users as any, jwt as any, config as any, mail as any, kyc as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any),
    changes as any, notifications as any, audit as any, ({ assertAllowed: jest.fn(async () => undefined), block: jest.fn(async () => ({})) } as any), consents as any);
  return { service, users, jwt, mail, kyc, contact, changes, notifications, audit, consents };
}

describe('AuthService.updateAccount (email/phone changes confirmed by email)', () => {
  const me = { ...USER, firstName: 'An', lastName: 'Nguyễn' } as any;
  const tokenOf = (mail: any) => /token=([a-f0-9]{64})/.exec(mail.sendContactChangeConfirm.mock.calls.at(-1)[2])![1];
  const free = (service: any) => {
    service.usersService.findByEmail = jest.fn(async () => null);
    service.usersService.findByPhone = jest.fn(async () => null);
  };

  it('requires the current password and changes nothing without it', async () => {
    const { service, contact, kyc, mail } = setup(me, false);
    await expect(service.updateAccount(me, { currentPassword: 'x', email: 'new@gmail.com', address: 'Số 1 Hà Nội' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(contact).not.toHaveBeenCalled();
    expect(kyc.updateAddress).not.toHaveBeenCalled();
    expect(mail.sendContactChangeConfirm).not.toHaveBeenCalled();
  });

  it('does not change email or phone at once: sends a link to the NEW email and warns the old one', async () => {
    const { service, contact, kyc, mail, changes } = setup(me, true);
    free(service);
    const res = await service.updateAccount(me, { currentPassword: 'ok', email: 'new@gmail.com', phone: '0987654321', address: 'Số 1 Hà Nội' });
    expect(contact).not.toHaveBeenCalled();                       // chưa có gì thay đổi
    expect(kyc.updateAddress).toHaveBeenCalledWith('u1', 'Số 1 Hà Nội');   // nơi thường trú đổi ngay
    expect(mail.sendContactChangeConfirm.mock.calls[0][0]).toBe('new@gmail.com');
    expect(mail.sendContactChangeConfirm.mock.calls[0][2]).toMatch(/^https:\/\/app\.test\/confirm-contact\?token=[a-f0-9]{64}$/);
    expect(mail.sendEmailChangeRequested).toHaveBeenCalledWith('an@gmail.com', 'Nguyễn An', 'new@gmail.com');
    expect(changes.rows[0].tokenHash).toHaveLength(64);
    expect(changes.rows[0].tokenHash).not.toBe(tokenOf(mail));     // chỉ lưu mã băm
    expect(res.message).toContain('ne*@gmail.com');
  });

  it('sends the link for a phone change to the current email', async () => {
    const { service, mail } = setup(me, true);
    free(service);
    await service.updateAccount(me, { currentPassword: 'ok', phone: '0987654321' });
    expect(mail.sendContactChangeConfirm.mock.calls[0][0]).toBe('an@gmail.com');
    expect(mail.sendEmailChangeRequested).not.toHaveBeenCalled();
  });

  it('applies the change only when the link is opened, once, and tells the administrator', async () => {
    const { service, contact, mail, notifications, audit } = setup(me, true);
    free(service);
    await service.updateAccount(me, { currentPassword: 'ok', email: 'new@gmail.com', phone: '' });
    const token = tokenOf(mail);
    await service.confirmContactChange(token, '203.0.113.5');
    expect(contact).toHaveBeenCalledWith('u1', { email: 'new@gmail.com', phone: null });
    expect(mail.sendEmailChanged).toHaveBeenCalledWith('an@gmail.com', 'Nguyễn An', 'new@gmail.com');
    expect(notifications.save).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'admin', kind: 'contact_changed' }));
    expect(notifications.save.mock.calls[0][0].message).toContain('an@gmail.com → new@gmail.com');
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1', role: 'user' }), 'contact_changed',
      expect.objectContaining({ id: 'u1' }), expect.objectContaining({ email: { from: 'an@gmail.com', to: 'new@gmail.com' } }), '203.0.113.5');
    await expect(service.confirmContactChange(token)).rejects.toThrow('không hợp lệ');   // chỉ dùng một lần
    expect(contact).toHaveBeenCalledTimes(1);
  });

  it('refuses expired links and links replaced by a newer request', async () => {
    const { service, mail, changes, contact } = setup(me, true);
    free(service);
    await service.updateAccount(me, { currentPassword: 'ok', phone: '0987654321' });
    const first = tokenOf(mail);
    changes.rows[0].createdAt = new Date(Date.now() - 120_000);    // đã qua thời gian chờ
    await service.updateAccount(me, { currentPassword: 'ok', phone: '0911111111' });
    await expect(service.confirmContactChange(first)).rejects.toThrow('không hợp lệ');
    const second = tokenOf(mail);
    changes.rows[1].expiresAt = new Date(Date.now() - 1);
    await expect(service.confirmContactChange(second)).rejects.toThrow('không hợp lệ');
    expect(contact).not.toHaveBeenCalled();
  });

  it('limits requests to one per minute', async () => {
    const { service } = setup(me, true);
    free(service);
    await service.updateAccount(me, { currentPassword: 'ok', phone: '0987654321' });
    await expect(service.updateAccount(me, { currentPassword: 'ok', phone: '0911111111' })).rejects.toThrow('đợi 1 phút');
  });

  it('refuses if the new email was taken by someone else before the link was opened', async () => {
    const { service, mail, contact } = setup(me, true);
    free(service);
    await service.updateAccount(me, { currentPassword: 'ok', email: 'new@gmail.com' });
    (service as any).usersService.findByEmail = jest.fn(async () => ({ id: 'someone-else' }));
    await expect(service.confirmContactChange(tokenOf(mail))).rejects.toBeInstanceOf(ConflictException);
    expect(contact).not.toHaveBeenCalled();
  });

  it('never leaves an account without email and phone (no way to sign in)', async () => {
    const phoneOnly = { ...me, email: null };
    const { service, contact, kyc } = setup(phoneOnly, true);
    await expect(service.updateAccount(phoneOnly, { currentPassword: 'ok', phone: '', address: 'Số 1 Hà Nội' }))
      .rejects.toThrow('ít nhất email hoặc số điện thoại');
    expect(contact).not.toHaveBeenCalled();
    expect(kyc.updateAddress).not.toHaveBeenCalled();
  });

  it('a phone-only account must add an email to confirm a phone change', async () => {
    const phoneOnly = { ...me, email: null };
    const { service } = setup(phoneOnly, true);
    free(service);
    await expect(service.updateAccount(phoneOnly, { currentPassword: 'ok', phone: '0987654321' })).rejects.toThrow('thêm email');
  });

  it('rejects an email that belongs to another account', async () => {
    const { service, mail } = setup(me, true);
    (service as any).usersService.findByEmail = jest.fn(async () => ({ id: 'someone-else' }));
    await expect(service.updateAccount(me, { currentPassword: 'ok', email: 'taken@gmail.com' }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(mail.sendContactChangeConfirm).not.toHaveBeenCalled();
  });

  it('changes only the residence without sending any email', async () => {
    const { service, kyc, mail } = setup(me, true);
    const res = await service.updateAccount(me, { currentPassword: 'ok', address: 'Số 2 Hà Nội' });
    expect(kyc.updateAddress).toHaveBeenCalled();
    expect(mail.sendContactChangeConfirm).not.toHaveBeenCalled();
    expect(res.pending).toBeNull();
  });
});

describe('AuthService.register', () => {
  const dto = { lastName: 'Nguyễn', firstName: 'An', email: 'an@gmail.com', password: 'Secret123' } as RegisterDto;

  it('never logs in when the email already exists, even with the right password', async () => {
    const { service, users, jwt } = setup(USER, true);
    await expect(service.register(dto)).rejects.toBeInstanceOf(ConflictException);
    expect(users.validatePassword).not.toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('creates the account, records the privacy-policy consent and returns a token', async () => {
    const { service, users, consents } = setup(null);
    const res = await service.register(dto);
    expect(users.create).toHaveBeenCalled();
    expect(consents.grant).toHaveBeenCalledWith(expect.anything(), 'terms');
    expect(res.access_token).toBe('jwt-token');
  });
});

describe('AuthService.login', () => {
  it('answers an unknown account exactly like a wrong password, after the same bcrypt work', async () => {
    const unknown = setup(null);
    const wrong = setup(USER, false);
    const e1 = await unknown.service.login('nobody@gmail.com', 'x').catch(e => e);
    const e2 = await wrong.service.login('an@gmail.com', 'x').catch(e => e);
    expect(e1).toBeInstanceOf(UnauthorizedException);
    expect(e1.message).toBe(e2.message);
    expect(unknown.users.burnPasswordCheck).toHaveBeenCalled();
  });

  it('locks the account after 5 wrong passwords', async () => {
    const { service, users } = setup(USER, false);
    for (let i = 0; i < 4; i++) await service.login('an@gmail.com', 'x').catch(() => null);
    await expect(service.login('an@gmail.com', 'x')).rejects.toThrow('tạm khoá');
    expect(users.lockAccount).toHaveBeenCalledWith('u1', 30);
  });

  it('logs in with the right password and clears failed attempts', async () => {
    const { service, users } = setup(USER, true);
    const res = await service.login('an@gmail.com', 'Secret123');
    expect(res.access_token).toBe('jwt-token');
    expect(users.resetLoginAttempts).toHaveBeenCalledWith('u1');
  });
});

describe('Auth DTO normalisation', () => {
  it('requires agreeing to the privacy policy to register', async () => {
    const dto = plainToInstance(RegisterDto, { lastName: 'A', firstName: 'B', email: 'a@b.cd', password: 'Secret123' });
    expect((await validate(dto)).map(e => e.property)).toEqual(['acceptPolicy']);
  });

  it('lower-cases emails and normalises Vietnamese phone formats', async () => {
    const dto = plainToInstance(RegisterDto, {
      lastName: '  Nguyễn ', firstName: 'Văn   An', email: ' An@Gmail.COM ', phone: '+84 912.345.678', password: 'Secret123', acceptPolicy: true,
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto).toMatchObject({ lastName: 'Nguyễn', firstName: 'Văn An', email: 'an@gmail.com', phone: '0912345678' });
    expect(plainToInstance(LoginDto, { phoneOrEmail: 'AN@gmail.com', password: 'x' }).phoneOrEmail).toBe('an@gmail.com');
    expect(plainToInstance(LoginDto, { phoneOrEmail: '0912 345 678', password: 'x' }).phoneOrEmail).toBe('0912345678');
  });

  it('rejects weak passwords at registration', async () => {
    const dto = plainToInstance(RegisterDto, { lastName: 'A', firstName: 'B', email: 'a@b.co', password: 'abcdefgh' });
    const errors = await validate(dto);
    expect(errors.map(e => e.property)).toContain('password');
  });
});

describe('Admin account on the citizen login form', () => {
  it('is refused like an unknown account, even with the right admin password', async () => {
    ADMIN.passwordHash = await require('bcrypt').hash('Admin-Pass-2026', 4);
    const { service, users, jwt } = setup(null);
    const err = await service.login('admin', 'Admin-Pass-2026').catch(e => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(err.message).toBe('Email/số điện thoại hoặc mật khẩu không đúng');
    expect(users.burnPasswordCheck).toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
    ADMIN.passwordHash = '';
  });
});
