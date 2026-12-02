import { checkEnvironment } from './check-env';

const good = {
  JWT_SECRET: 'j'.repeat(40), AES_SECRET_KEY: 'a'.repeat(32), DB_PASSWORD: 'db-password-123',
  AI_SERVICE_API_KEY: 'k'.repeat(24), FRONTEND_URL: 'https://vnchain.example', ANCHOR_HASH_KEY: 'h'.repeat(64),
};

describe('checkEnvironment', () => {
  it('accepts a complete production configuration', () => {
    expect(checkEnvironment({ ...good, NODE_ENV: 'production' })).toEqual([]);
  });

  it('refuses to start in production with placeholder or missing secrets', () => {
    expect(() => checkEnvironment({ ...good, NODE_ENV: 'production', AES_SECRET_KEY: 'fallback_key_32_chars_minimum!!!' }))
      .toThrow('AES_SECRET_KEY still has a placeholder value');
    expect(() => checkEnvironment({ ...good, NODE_ENV: 'production', JWT_SECRET: '' })).toThrow('JWT_SECRET is not set');
    expect(() => checkEnvironment({ ...good, NODE_ENV: 'production', DB_SYNCHRONIZE: 'true' })).toThrow('DB_SYNCHRONIZE');
    expect(() => checkEnvironment({ ...good, NODE_ENV: 'production', ADMIN_PASSWORD_HASH: 'admin@123' })).toThrow('bcrypt');
  });

  it('accepts a hosted database given as DATABASE_URL instead of DB_PASSWORD', () => {
    const { DB_PASSWORD: _, ...rest } = good;
    const url = 'postgresql://app:a-long-db-password@ep-x.neon.tech/vnchain?sslmode=require';
    expect(checkEnvironment({ ...rest, NODE_ENV: 'production', DATABASE_URL: url })).toEqual([]);
    expect(() => checkEnvironment({ ...rest, NODE_ENV: 'production', DATABASE_URL: 'postgresql://app:short@h/db' }))
      .toThrow('DATABASE_URL');
  });

  it('only warns in development', () => {
    expect(checkEnvironment({ NODE_ENV: 'development' })).toContain('JWT_SECRET is not set');
  });
});
