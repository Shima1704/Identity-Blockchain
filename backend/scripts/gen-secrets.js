#!/usr/bin/env node
/**
 * In ra các khoá bí mật ngẫu nhiên mới cho một lần triển khai. Dán chúng vào biến môi trường
 * của máy chủ (Railway → backend; AI_SERVICE_API_KEY dán thêm vào dịch vụ AI). Giữ kín và
 * không bao giờ đổi AES_SECRET_KEY / ANCHOR_HASH_KEY khi đã có dữ liệu thật.
 *   npm run secrets
 */
const { randomBytes } = require('crypto');
const gen = bytes => randomBytes(bytes).toString('base64url');

console.log(`JWT_SECRET=${gen(48)}`);
console.log(`AES_SECRET_KEY=${gen(32)}`);
console.log(`ANCHOR_HASH_KEY=${gen(32)}`);
console.log(`AI_SERVICE_API_KEY=${gen(24)}`);
