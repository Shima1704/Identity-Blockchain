import * as fs from 'fs';
import * as path from 'path';

/**
 * Root of the stored files (CCCD images, encrypted card/face photos). Defaults to src/uploads;
 * on a host whose file system is wiped on each deploy (Railway, Render…) point UPLOAD_DIR at a
 * persistent volume, e.g. /data/uploads. Read on every call so the value from .env is used.
 */
export function uploadsDir(...parts: string[]): string {
  return path.join(process.env.UPLOAD_DIR || path.join(process.cwd(), 'src', 'uploads'), ...parts);
}

/** Same as uploadsDir, creating the directory if needed. */
export function ensureUploadsDir(...parts: string[]): string {
  const dir = uploadsDir(...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
