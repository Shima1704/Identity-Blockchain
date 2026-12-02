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
  const mail = { sendEmailChanged: jest.fn(async () => undefined) };
  const kyc = { updateAddress: jest.fn(async () => undefined) };
  const contact = jest.fn(async (_id: string, changes: any) => ({ ...existing, ...changes }));
  Object.assign(users, { updateContact: contact });
  const config = { get: jest.fn((k: string) => (k === 'admin' ? ADMIN : undefined)) };
  const service = new AuthService(users as any, jwt as any, config as any, mail as any, kyc as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any));
  return { service, users, jwt, mail, kyc, contact };
}

describe('AuthService.updateAccount', () => {
  const me = { ...USER, firstName: 'An', lastName: 'Nguyễn' } as any;

  it('requires the current password and changes nothing without it', async () => {
    const { service, contact, kyc } = setup(me, false);
    await expect(service.updateAccount(me, { currentPassword: 'x', email: 'new@gmail.com', address: 'Số 1 Hà Nội' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(contact).not.toHaveBeenCalled();
    expect(kyc.updateAddress).not.toHaveBeenCalled();
  });

  it('updates email, phone and address and warns the old email address', async () => {
    const { service, contact, kyc, mail } = setup(me, true);
    (service as any).usersService.findByEmail = jest.fn(async () => null);
    (service as any).usersService.findByPhone = jest.fn(async () => null);
    await service.updateAccount(me, { currentPassword: 'ok', email: 'new@gmail.com', phone: '0987654321', address: 'Số 1 Hà Nội' });
    expect(contact).toHaveBeenCalledWith('u1', { email: 'new@gmail.com', phone: '0987654321' });
    expect(kyc.updateAddress).toHaveBeenCalledWith('u1', 'Số 1 Hà Nội');
    expect(mail.sendEmailChanged).toHaveBeenCalledWith('an@gmail.com', 'Nguyễn An', 'new@gmail.com');
  });

  it('lets a user with an email remove their phone number', async () => {
    const { service, contact } = setup(me, true);
    await service.updateAccount(me, { currentPassword: 'ok', phone: '' });
    expect(contact).toHaveBeenCalledWith('u1', { phone: null });
  });

  it('never leaves an account without email and phone (no way to sign in)', async () => {
    const phoneOnly = { ...me, email: null };
    const { service, contact, kyc } = setup(phoneOnly, true);
    await expect(service.updateAccount(phoneOnly, { currentPassword: 'ok', phone: '', address: 'Số 1 Hà Nội' }))
      .rejects.toThrow('ít nhất email hoặc số điện thoại');
    expect(contact).not.toHaveBeenCalled();
    expect(kyc.updateAddress).not.toHaveBeenCalled();
  });

  it('rejects an email that belongs to another account', async () => {
    const { service, contact } = setup(me, true);
    (service as any).usersService.findByEmail = jest.fn(async () => ({ id: 'someone-else' }));
    await expect(service.updateAccount(me, { currentPassword: 'ok', email: 'taken@gmail.com' }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(contact).not.toHaveBeenCalled();
  });

  it('can remove the phone number', async () => {
    const { service, contact } = setup(me, true);
    await service.updateAccount(me, { currentPassword: 'ok', phone: '' });
    expect(contact).toHaveBeenCalledWith('u1', { phone: null });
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

  it('creates the account and returns a token', async () => {
    const { service, users } = setup(null);
    const res = await service.register(dto);
    expect(users.create).toHaveBeenCalled();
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
  it('lower-cases emails and normalises Vietnamese phone formats', async () => {
    const dto = plainToInstance(RegisterDto, {
      lastName: '  Nguyễn ', firstName: 'Văn   An', email: ' An@Gmail.COM ', phone: '+84 912.345.678', password: 'Secret123',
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
