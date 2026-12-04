import { Logger } from '@nestjs/common';

const PLACEHOLDERS = [/^fallback/i, /^your_/i, /change.?in.?production/i, /^secret$/i];

/**
 * Từ chối khởi động ở môi trường production khi thiếu khoá bí mật hoặc còn giá trị mẫu; ở môi trường phát triển chỉ cảnh báo.
 * Lưu ý: AES_SECRET_KEY mã hoá dữ liệu cá nhân đã lưu. Đổi nó sẽ làm các bản ghi hiện có không đọc được.
 */
export function checkEnvironment(env: NodeJS.ProcessEnv = process.env): string[] {
  const production = env.NODE_ENV === 'production';
  const problems: string[] = [];
  const secret = (name: string, minLength: number) => {
    const value = env[name] ?? '';
    if (!value) problems.push(`${name} is not set`);
    else if (value.length < minLength) problems.push(`${name} must be at least ${minLength} characters`);
    else if (PLACEHOLDERS.some(p => p.test(value))) problems.push(`${name} still has a placeholder value`);
  };

  secret('JWT_SECRET', 32);
  secret('AES_SECRET_KEY', 32);
  if (production) {
    secret('ANCHOR_HASH_KEY', 32);
    if (env.DATABASE_URL) {
      if (!/^postgres(ql)?:\/\/[^:]+:[^@]{12,}@/.test(env.DATABASE_URL)) {
        problems.push('DATABASE_URL must be postgres://user:password@host/db with a password of at least 12 characters');
      }
    } else {
      secret('DB_PASSWORD', 12);
    }
    secret('AI_SERVICE_API_KEY', 16);
    if (!env.FRONTEND_URL) problems.push('FRONTEND_URL is not set (used for CORS and email links)');
    if (env.ADMIN_PASSWORD_HASH && !/^\$2[aby]\$\d{2}\$/.test(env.ADMIN_PASSWORD_HASH)) {
      problems.push('ADMIN_PASSWORD_HASH is not a bcrypt hash (create one with: npm run admin:hash)');
    }
    if (env.DB_SYNCHRONIZE === 'true') problems.push('DB_SYNCHRONIZE=true is not allowed in production');
  }

  if (problems.length && production) {
    throw new Error(`Invalid production configuration:\n  - ${problems.join('\n  - ')}`);
  }
  problems.forEach(p => new Logger('Config').warn(p));
  return problems;
}
