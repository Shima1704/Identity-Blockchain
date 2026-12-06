import * as CryptoJS from 'crypto-js';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const FILE_MAGIC = Buffer.from('VNC1');

export class CryptoUtil {
  private static getKey(secret: string) {
    // Suy ra khoá 256-bit từ chuỗi bí mật
    return CryptoJS.enc.Utf8.parse(secret.padEnd(32, '0').slice(0, 32));
  }

  /** Mã hoá chuỗi bằng AES-256-CBC */
  static encrypt(plaintext: string, secret: string): string {
    const key = this.getKey(secret);
    const iv  = CryptoJS.lib.WordArray.random(16);
    const encrypted = CryptoJS.AES.encrypt(plaintext, key, {
      iv,
      mode:    CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    });
    // Gắn IV vào trước bản mã để giải mã
    return iv.toString(CryptoJS.enc.Hex) + ':' + encrypted.toString();
  }

  /** Giải mã AES-256-CBC */
  static decrypt(ciphertext: string, secret: string): string {
    const [ivHex, encryptedStr] = ciphertext.split(':');
    const key = this.getKey(secret);
    const iv  = CryptoJS.enc.Hex.parse(ivHex);
    const decrypted = CryptoJS.AES.decrypt(encryptedStr, key, {
      iv,
      mode:    CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    });
    return decrypted.toString(CryptoJS.enc.Utf8);
  }

  /** Mã băm SHA-256 (hex) */
  static sha256(data: string): string {
    return createHash('sha256').update(data).digest('hex');
  }

  /**
   * Mã hoá dữ liệu nhị phân (ảnh) bằng AES-256-GCM: "VNC1" + IV 12 byte + tag 16 byte + bản mã.
   * Khoá suy ra giống encrypt() để mọi dữ liệu dùng chung một khoá bí mật.
   */
  static encryptBuffer(data: Buffer, secret: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.rawKey(secret), iv);
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([FILE_MAGIC, iv, cipher.getAuthTag(), body]);
  }

  /** Giải mã kết quả của encryptBuffer; ném lỗi nếu sai khoá hoặc dữ liệu đã bị sửa. */
  static decryptBuffer(data: Buffer, secret: string): Buffer {
    if (!this.isEncryptedBuffer(data)) throw new Error('Not an encrypted file');
    const iv = data.subarray(4, 16);
    const tag = data.subarray(16, 32);
    const decipher = createDecipheriv('aes-256-gcm', this.rawKey(secret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data.subarray(32)), decipher.final()]);
  }

  static isEncryptedBuffer(data: Buffer): boolean {
    return data.length >= 32 && data.subarray(0, 4).equals(FILE_MAGIC);
  }

  private static rawKey(secret: string): Buffer {
    return Buffer.from(secret.padEnd(32, '0').slice(0, 32), 'utf8').subarray(0, 32);
  }

  /** SHA-256 dạng hex bytes32 cho Solidity */
  static sha256Bytes32(data: string): string {
    return '0x' + createHash('sha256').update(data).digest('hex');
  }
}
