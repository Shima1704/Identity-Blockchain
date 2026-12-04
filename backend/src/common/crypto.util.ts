import * as CryptoJS from 'crypto-js';
import { createHash } from 'crypto';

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

  /** SHA-256 dạng hex bytes32 cho Solidity */
  static sha256Bytes32(data: string): string {
    return '0x' + createHash('sha256').update(data).digest('hex');
  }
}
