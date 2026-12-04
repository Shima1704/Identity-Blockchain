export default () => ({
  port: parseInt(process.env.PORT ?? '3000', 10) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  /** Các origin được CORS cho phép, cách nhau bằng dấu phẩy; mặc định là FRONTEND_URL. */
  corsOrigins: (process.env.CORS_ORIGINS || process.env.FRONTEND_URL || 'http://localhost:5173')
    .split(',').map(s => s.trim()).filter(Boolean),
  swagger: (process.env.SWAGGER_ENABLED ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true',
  admin: {
    username: process.env.ADMIN_USERNAME || 'admin',
    passwordHash: process.env.ADMIN_PASSWORD_HASH || '',
    /** Access token của nhân viên; bản thân phiên nằm trong cookie refresh token (SessionService). */
    tokenExpiresIn: process.env.ADMIN_JWT_EXPIRES_IN || '15m',
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'fallback_secret',
    /** Access token của công dân; được làm mới qua cookie refresh token. */
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
  },
  /**
   * "trust proxy" của Express: có bao nhiêu reverse proxy đứng trước backend (Railway, Render,
   * Cloudflare…), để giới hạn tốc độ và nhật ký hoạt động thấy IP thật của client. 0 = không có (chạy ở máy).
   */
  trustProxy: parseInt(process.env.TRUST_PROXY ?? '0', 10) || 0,
  database: {
    /** Một chuỗi kết nối (Neon, Supabase, Railway). Được ưu tiên hơn DB_HOST/DB_PORT/... */
    url: process.env.DATABASE_URL || '',
    /** TLS tới database; Postgres trên dịch vụ đám mây bắt buộc. Mặc định bật khi dùng DATABASE_URL. */
    ssl: (process.env.DB_SSL ?? (process.env.DATABASE_URL ? 'true' : 'false')) === 'true',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10) || 5432,
    username: process.env.DB_USERNAME || 'identity_user',
    password: process.env.DB_PASSWORD || 'identity_pass',
    database: process.env.DB_DATABASE || 'identity_db',
    /** Tự tạo/sửa bảng theo các entity. Tiện khi phát triển, rủi ro ở production. */
    synchronize: (process.env.DB_SYNCHRONIZE ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true',
  },
  aes: {
    secretKey: process.env.AES_SECRET_KEY || 'fallback_key_32_chars_minimum!!!',
  },
  /** Khoá HMAC cho các mã băm ghi lên chuỗi. Không bao giờ đổi khi đã có danh tính được neo. */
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
    /** API key gửi email giao dịch của Brevo: dùng thay SMTP khi được đặt (máy chủ chặn SMTP). */
    brevoApiKey: process.env.BREVO_API_KEY || '',
  },
});
