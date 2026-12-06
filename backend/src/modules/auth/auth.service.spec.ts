import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { AuthService } from './auth.service';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function setup(user: Record<string, any> | null) {
  let stored = user ? { ...user } : null;
  const users = {
    findByEmailWithReset: jest.fn(async () => stored),
    findByResetHash: jest.fn(async (hash: string) => (stored?.passwordResetHash === hash ? stored : null)),
    setPasswordReset: jest.fn(async (_id: string, hash: string, expiresAt: Date) => {
      stored = { ...stored, passwordResetHash: hash, passwordResetExpiresAt: expiresAt, passwordResetRequestedAt: new Date() };
    }),
    resetPassword: jest.fn(async () => {
      stored = { ...stored, passwordResetHash: null, passwordResetExpiresAt: null };
    }),
  };
  const mail = { sendPasswordReset: jest.fn(async (_to: string, _name: string, _link: string, _min: number) => undefined) };
  const config = { get: jest.fn(() => 'http://localhost:5173') };
  const service = new AuthService(users as any, {} as any, config as any, mail as any, {} as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any), {} as any, {} as any, {} as any, ({ assertAllowed: jest.fn(async () => undefined), block: jest.fn(async () => ({})) } as any), { grant: jest.fn(async () => ({})) } as any);
  const sentToken = () => /token=([a-f0-9]{64})/.exec(mail.sendPasswordReset.mock.calls.at(-1)![2])![1];
  return { service, users, mail, sentToken, current: () => stored };
}

const USER = { id: 'u1', email: 'an@gmail.com', firstName: 'An', lastName: 'Nguyễn', isActive: true };

describe('AuthService password reset', () => {
  it('gives the same answer for unknown emails and sends nothing', async () => {
    const known = setup(USER);
    const unknown = setup(null);
    const a = await known.service.forgotPassword('an@gmail.com');
    const b = await unknown.service.forgotPassword('nobody@gmail.com');
    expect(a).toEqual(b);
    expect(unknown.mail.sendPasswordReset).not.toHaveBeenCalled();
  });

  it('emails a link and stores only the hash of the token', async () => {
    const { service, mail, sentToken, current } = setup(USER);
    await service.forgotPassword('an@gmail.com');
    expect(mail.sendPasswordReset).toHaveBeenCalledWith('an@gmail.com', 'Nguyễn An', expect.stringContaining('/reset-password?token='), 30);
    const token = sentToken();
    expect(current()!.passwordResetHash).toBe(sha256(token));
    expect(current()!.passwordResetHash).not.toBe(token);
  });

  it('does not send a second email within the cooldown', async () => {
    const { service, mail } = setup(USER);
    await service.forgotPassword('an@gmail.com');
    await service.forgotPassword('an@gmail.com');
    expect(mail.sendPasswordReset).toHaveBeenCalledTimes(1);
  });

  it('resets the password once; the link cannot be reused', async () => {
    const { service, users, sentToken } = setup(USER);
    await service.forgotPassword('an@gmail.com');
    const token = sentToken();
    await expect(service.resetPassword(token, 'NewPass@123')).resolves.toHaveProperty('message');
    expect(users.resetPassword).toHaveBeenCalledWith('u1', 'NewPass@123');
    await expect(service.resetPassword(token, 'Again@1234')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an expired or unknown token', async () => {
    const { service, sentToken, current } = setup(USER);
    await service.forgotPassword('an@gmail.com');
    const token = sentToken();
    current()!.passwordResetExpiresAt = new Date(Date.now() - 1000);
    await expect(service.resetPassword(token, 'NewPass@123')).rejects.toThrow('hết hạn');
    await expect(service.resetPassword('f'.repeat(64), 'NewPass@123')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('still answers normally when the mail server fails', async () => {
    const { service, mail } = setup(USER);
    mail.sendPasswordReset.mockRejectedValueOnce(new Error('SMTP down'));
    await expect(service.forgotPassword('an@gmail.com')).resolves.toHaveProperty('message');
  });
});
