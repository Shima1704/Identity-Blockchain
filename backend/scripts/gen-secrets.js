#!/usr/bin/env node
/**
 * Prints fresh random secrets for a new deployment. Paste them into the host's environment
 * variables (Railway → backend; AI_SERVICE_API_KEY also into the AI service). Keep them private and
 * never change AES_SECRET_KEY / ANCHOR_HASH_KEY once real data exists.
 *   npm run secrets
 */
const { randomBytes } = require('crypto');
const gen = bytes => randomBytes(bytes).toString('base64url');

console.log(`JWT_SECRET=${gen(48)}`);
console.log(`AES_SECRET_KEY=${gen(32)}`);
console.log(`ANCHOR_HASH_KEY=${gen(32)}`);
console.log(`AI_SERVICE_API_KEY=${gen(24)}`);
