export default () => ({
  port: parseInt(process.env.PORT ?? '3000', 10) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  /** Comma-separated origins allowed by CORS; defaults to FRONTEND_URL. */
  corsOrigins: (process.env.CORS_ORIGINS || process.env.FRONTEND_URL || 'http://localhost:5173')
    .split(',').map(s => s.trim()).filter(Boolean),
  swagger: (process.env.SWAGGER_ENABLED ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true',
  admin: {
    username: process.env.ADMIN_USERNAME || 'admin',
    passwordHash: process.env.ADMIN_PASSWORD_HASH || '',
    /** Access token of staff; the session itself lives in a refresh-token cookie (SessionService). */
    tokenExpiresIn: process.env.ADMIN_JWT_EXPIRES_IN || '15m',
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'fallback_secret',
    /** Access token of citizens; renewed through the refresh-token cookie. */
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
  },
  /**
   * Express "trust proxy": how many reverse proxies sit in front of the backend (Railway, Render,
   * Cloudflare…), so rate limits and the activity log see the real client IP. 0 = none (local).
   */
  trustProxy: parseInt(process.env.TRUST_PROXY ?? '0', 10) || 0,
  database: {
    /** One connection string (Neon, Supabase, Railway). Takes precedence over DB_HOST/DB_PORT/... */
    url: process.env.DATABASE_URL || '',
    /** TLS to the database; hosted Postgres requires it. Defaults to on when DATABASE_URL is used. */
    ssl: (process.env.DB_SSL ?? (process.env.DATABASE_URL ? 'true' : 'false')) === 'true',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10) || 5432,
    username: process.env.DB_USERNAME || 'identity_user',
    password: process.env.DB_PASSWORD || 'identity_pass',
    database: process.env.DB_DATABASE || 'identity_db',
    /** Auto-create/alter tables from the entities. Convenient in development, risky in production. */
    synchronize: (process.env.DB_SYNCHRONIZE ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true',
  },
  aes: {
    secretKey: process.env.AES_SECRET_KEY || 'fallback_key_32_chars_minimum!!!',
  },
  /** HMAC key for the hashes written on-chain. Never change it once identities are anchored. */
  anchorHashKey: process.env.ANCHOR_HASH_KEY || '',
  aiService: {
    url: process.env.AI_SERVICE_URL || 'http://localhost:8000',
    apiKey: process.env.AI_SERVICE_API_KEY || '',
  },
  blockchain: {
    rpcUrl: process.env.BLOCKCHAIN_RPC_URL || 'http://127.0.0.1:8545',
    chainId: parseInt(process.env.CHAIN_ID ?? '31337', 10) || 31337,
    identityContract: process.env.IDENTITY_CONTRACT_ADDRESS || '',
    operatorPrivateKey: process.env.OPERATOR_PRIVATE_KEY || '',
  },
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  mail: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT ?? '465', 10) || 465,
    secure: (process.env.SMTP_SECURE ?? 'true') !== 'false',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || '',
    /** Brevo transactional email API key: used instead of SMTP when set (hosts that block SMTP). */
    brevoApiKey: process.env.BREVO_API_KEY || '',
  },
});
