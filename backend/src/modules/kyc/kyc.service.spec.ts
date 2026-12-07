import { BadRequestException, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import * as fs from 'fs';
import * as path from 'path';

import { FACE_LOCK_MS, FACE_MAX_FAILURES, KycService, nextCardPhotoChange } from './kyc.service';
import { CryptoUtil } from '../../common/crypto.util';
import { LIVENESS_ACTIONS } from './kyc.types';

const USER = 'user-1';
const REF_NAME = `spec_ref_${process.pid}.jpg`;
const REF_PATH = path.join(process.cwd(), 'src', 'uploads', 'cccd', REF_NAME);

function image(): Express.Multer.File {
  return { buffer: Buffer.from('jpeg'), mimetype: 'image/jpeg' } as Express.Multer.File;
}

function setup(record: Record<string, any> | null, aiResponse?: any, takenByOther = false) {
  let stored = record ? { ...record } : null;
  const identityRepo = {
    findOne: jest.fn(async () => (stored ? { ...stored } : null)),
    find:    jest.fn(async () => []),
    create:  jest.fn(() => ({})),
    save:    jest.fn(async (e) => { stored = { ...e }; return e; }),
    update:  jest.fn(async (_id: string, changes: any) => { stored = { ...stored, ...changes }; }),
    exists:  jest.fn(async () => takenByOther),
  };
  const http = {
    post: jest.fn(() => (aiResponse instanceof Error ? throwError(() => aiResponse) : of({ data: aiResponse }))),
  };
  const config = { get: jest.fn(() => undefined) };
  const integrity = { recordVersion: jest.fn(async () => undefined), check: jest.fn(async () => ({ status: 'not_anchored' })) };
  // Nhật ký lần thử khuôn mặt trong bộ nhớ (mới nhất trước khi sắp xếp DESC).
  const attemptRows: any[] = [];
  const attempts = {
    create: jest.fn((e: any) => ({ ...e })),
    save:   jest.fn(async (e: any) => { attemptRows.push({ createdAt: new Date(Date.now()), ...e }); return e; }),
    find:   jest.fn(async ({ take }: any) => [...attemptRows]
      .filter(a => a.outcome !== 'error')
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, take)),
  };
  const consents = { require: jest.fn(async () => undefined), withdrawBiometric: jest.fn(async () => undefined) };
  const service = new KycService(identityRepo as any, http as any, config as any, {} as any, integrity as any, ({ assertAllowed: jest.fn(async () => undefined), block: jest.fn(async () => ({})) } as any), attempts as any, consents as any);
  return { service, http, current: () => stored, integrity, attemptRows, consents, identityRepo };
}

const cccdDone = { userId: USER, kycStep: 'cccd_done', cccdFrontFilename: REF_NAME, faceChallengeJson: null };

const aiOk = {
  success: true, face_detected: true, is_match: true, match_score: 0.61, decision: 'MATCH',
  liveness_score: 0.9, liveness: { passed: true, score: 0.9, actions: {}, reasons: [] }, error: null,
};

beforeAll(() => fs.writeFileSync(REF_PATH, 'ref'));
afterAll(() => fs.unlinkSync(REF_PATH));

describe('KycService confirmCCCD', () => {
  const ocr = {
    cccd_number: '999090000001', full_name: 'BÙl THỊ LINH', dob: '01/02/1990', gender: 'Nữ',
    hometown: 'Phường 1; Huế', address: 'Số 5 Đường Mẫu, Đà', expiry: '01/02/2040', ocr_confidence: 0.8,
  };
  const corrected = { ...ocr, full_name: 'BÙI THỊ LINH', address: 'Số 5 Đường Mẫu, Đà Nẵng' };
  delete (corrected as any).ocr_confidence;

  it('stores the corrected values and which fields were edited by hand', async () => {
    const { service, current } = setup({ ...cccdDone, cccdDataJson: ocr });
    const res = await service.confirmCCCD(USER, corrected as any);
    expect(res.edited_fields).toEqual(['full_name', 'address']);
    expect(current()).toMatchObject({
      ocrEditedFields: ['full_name', 'address'],
      cccdDataJson: { full_name: 'BÙI THỊ LINH', ocr_original: ocr },
    });
  });

  it('compares with the original OCR, not with an earlier correction', async () => {
    const { service, current } = setup({ ...cccdDone, cccdDataJson: ocr });
    await service.confirmCCCD(USER, corrected as any);
    const res = await service.confirmCCCD(USER, { ...corrected, full_name: ocr.full_name } as any);
    expect(res.edited_fields).toEqual(['address']);
    expect(current()!.cccdDataJson.ocr_original).toEqual(ocr);
  });

  it('rejects impossible or expired dates', async () => {
    const unreadDob = setup({ ...cccdDone, cccdDataJson: { ...ocr, dob: '' } });           // OCR không đọc được: tự nhập
    await expect(unreadDob.service.confirmCCCD(USER, { ...corrected, dob: '31/02/1990' } as any)).rejects.toThrow('Ngày sinh');
    const expired = setup({ ...cccdDone, cccdDataJson: { ...ocr, expiry: '01/01/2001' } }); // thẻ hết hạn, đọc đúng
    await expect(expired.service.confirmCCCD(USER, { ...corrected, expiry: '01/01/2001' } as any)).rejects.toThrow('hết hạn');
  });

  it('does not let the user change printed card data that OCR read (number, birth date, sex, origin, expiry)', async () => {
    const changes: Record<string, string> = {
      cccd_number: '999090000009', dob: '02/02/1990', gender: 'Nam', hometown: 'Hà Nội', expiry: '01/02/2045',
    };
    for (const [field, value] of Object.entries(changes)) {
      const { service, current } = setup({ ...cccdDone, cccdDataJson: ocr });
      await expect(service.confirmCCCD(USER, { ...corrected, [field]: value } as any)).rejects.toThrow('Không thể sửa');
      expect(current()!.cccdDataJson).toBe(ocr);                     // không lưu gì
    }
    // Khác nhau về khoảng trắng không tính là thay đổi.
    const { service } = setup({ ...cccdDone, cccdDataJson: ocr });
    await expect(service.confirmCCCD(USER, { ...corrected, hometown: ' Phường 1;  Huế ' } as any)).resolves.toBeDefined();
  });

  it('lets the user fill in a printed field OCR could not read, flagged for review', async () => {
    const { service, current } = setup({ ...cccdDone, cccdDataJson: { ...ocr, gender: '', expiry: '' } });
    const res = await service.confirmCCCD(USER, { ...corrected, gender: 'Nữ', expiry: '01/02/2040' } as any);
    expect(res.edited_fields).toEqual(expect.arrayContaining(['gender', 'expiry']));
    expect(current()!.ocrEditedFields).toEqual(expect.arrayContaining(['gender', 'expiry']));
  });

  it('requires a scanned CCCD first', async () => {
    const { service } = setup({ userId: USER, kycStep: 'not_started' });
    await expect(service.confirmCCCD(USER, corrected as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks a typed-in number (OCR could not read it) that another account registered', async () => {
    const { service } = setup({ ...cccdDone, cccdDataJson: { ...ocr, cccd_number: '99909000' } });
    jest.spyOn(service as any, 'assertCccdNotRegistered').mockRejectedValue(new Error('CCCD này đã được đăng ký'));
    await expect(service.confirmCCCD(USER, { ...corrected, cccd_number: '999090000002' } as any))
      .rejects.toThrow('đã được đăng ký');
  });
});

describe('KycService scanCCCD khi đã định danh', () => {
  it('refuses to rescan: a new card needs the account deleted (DID revoked) and a fresh registration', async () => {
    const { service } = setup({ userId: USER, kycStep: 'completed' });
    const file = { buffer: Buffer.from('JPEG'), originalname: 'f.jpg', mimetype: 'image/jpeg' } as Express.Multer.File;
    await expect(service.scanCCCD(file, USER)).rejects.toThrow('xoá tài khoản');
  });
});

describe('KycService scanCCCDBack (thẻ Căn cước mẫu 2024)', () => {
  // Mặt trước thẻ mới không có quê quán / nơi cư trú / ngày hết hạn.
  const front = {
    cccd_number: '999085760369', full_name: 'VŨ MINH DŨNG', dob: '11/04/1985', gender: 'Nam',
    hometown: '', address: '', expiry: '', ocr_confidence: 0.8,
  };
  const mrz = { cccd_number: '999085760369', number_checked: true, dob: '11/04/1985', gender: 'Nam', expiry: '11/04/2039', valid: true };
  const back = {
    address: 'Số 56 Đường Mẫu, Phường Thử Nghiệm, Đà Nẵng', hometown: 'Phường Thử Nghiệm, Huế', expiry: '11/04/2039',
    card_format: '2024', mrz,
  };
  const file = () => ({ buffer: Buffer.from('BACKJPEG'), originalname: 'b.jpg', mimetype: 'image/jpeg' }) as Express.Multer.File;
  const cccdPath = (f: string) => path.join(process.cwd(), 'src', 'uploads', 'cccd', f);
  const ok = (data: any) => ({ success: true, data, error: null, warning: null });

  it('fills the blank fields from the back side, which then count as OCR-read (locked)', async () => {
    const { service, current } = setup({ ...cccdDone, cccdDataJson: front }, ok(back));
    const res = await service.scanCCCDBack(file(), USER);
    expect(res.filled_fields).toEqual(['address', 'hometown', 'expiry']);
    expect(current()).toMatchObject({ cccdDataJson: { hometown: back.hometown, expiry: '11/04/2039' } });
    const stored = current()!.cccdBackFilename;
    try {
      // Ảnh mặt sau chỉ được lưu dạng mã hoá; đọc lại qua máy chủ thì ra đúng ảnh gốc.
      expect(stored).toMatch(/^[0-9a-f-]{36}\.enc$/);
      expect(fs.readFileSync(cccdPath(stored)).includes(Buffer.from('BACKJPEG'))).toBe(false);
      expect((await service.readCccdImage(stored))!.toString()).toBe('BACKJPEG');
    } finally {
      fs.unlinkSync(cccdPath(stored));
    }

    await expect(service.confirmCCCD(USER, { ...front, hometown: 'Hà Nội', address: back.address, expiry: '11/04/2039' } as any))
      .rejects.toThrow('Không thể sửa');
  });

  it('never overwrites what the front side already read', async () => {
    const { service, current } = setup({ ...cccdDone, cccdDataJson: { ...front, hometown: 'Huế' } }, ok(back));
    await service.scanCCCDBack(file(), USER);
    expect(current()!.cccdDataJson.hometown).toBe('Huế');
    fs.unlinkSync(cccdPath(current()!.cccdBackFilename));
  });

  it('rejects the back of a different card', async () => {
    for (const other of [{ ...mrz, cccd_number: '999085760370' }, { ...mrz, cccd_number: '', dob: '12/04/1985' }]) {
      const { service, current } = setup({ ...cccdDone, cccdDataJson: front }, ok({ ...back, mrz: other }));
      await expect(service.scanCCCDBack(file(), USER)).rejects.toThrow('không khớp');
      expect(current()!.cccdDataJson).toBe(front);
    }
  });

  it('asks for a retake when the MRZ cannot be read to cross-check', async () => {
    const { service } = setup({ ...cccdDone, cccdDataJson: front },
      ok({ ...back, mrz: { cccd_number: '', number_checked: false, dob: '', gender: '', expiry: '', valid: false } }));
    await expect(service.scanCCCDBack(file(), USER)).rejects.toThrow('chụp lại');
  });

  it('requires the front side first', async () => {
    const { service, http } = setup({ userId: USER, kycStep: 'not_started' }, ok(back));
    await expect(service.scanCCCDBack(file(), USER)).rejects.toThrow('mặt trước');
    expect(http.post).not.toHaveBeenCalled();
  });
});

describe('KycService face challenge', () => {
  it('requires the CCCD step first', async () => {
    const { service } = setup({ userId: USER, kycStep: 'not_started' });
    await expect(service.createFaceChallenge(USER)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('issues a nonce with 2 distinct random actions and stores it', async () => {
    const { service, current } = setup(cccdDone);
    const c = await service.createFaceChallenge(USER);
    expect(c.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(c.actions).toHaveLength(2);
    expect(new Set(c.actions).size).toBe(2);
    c.actions.forEach(a => expect(LIVENESS_ACTIONS).toContain(a));
    expect(current()!.faceChallengeJson.nonce).toBe(c.nonce);
  });
});

describe('KycService verifyFace', () => {
  async function withChallenge(aiResponse: any = aiOk) {
    const ctx = setup(cccdDone, aiResponse);
    const challenge = await ctx.service.createFaceChallenge(USER);
    return { ...ctx, challenge };
  }

  it('rejects a wrong nonce and burns the challenge', async () => {
    const { service, challenge, http } = await withChallenge();
    const labels = challenge.actions.join(',');
    await expect(service.verifyFace(image(), [image(), image()], 'bad', labels, USER))
      .rejects.toThrow('Phiên xác minh không hợp lệ');
    await expect(service.verifyFace(image(), [image(), image()], challenge.nonce, labels, USER))
      .rejects.toThrow('Phiên xác minh không hợp lệ');
    expect(http.post).not.toHaveBeenCalled();
  });

  it('rejects an expired challenge', async () => {
    const { service, challenge } = await withChallenge();
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse(challenge.expires_at) + 1);
    await expect(service.verifyFace(image(), [image(), image()], challenge.nonce, challenge.actions.join(','), USER))
      .rejects.toThrow('hết hạn');
    jest.restoreAllMocks();
  });

  it('rejects frames that do not match the challenged actions', async () => {
    const { service, challenge } = await withChallenge();
    const other = LIVENESS_ACTIONS.find(a => !challenge.actions.includes(a))!;
    await expect(service.verifyFace(image(), [image(), image()], challenge.nonce, `${challenge.actions[0]},${other}`, USER))
      .rejects.toThrow('Khung hình không khớp');
  });

  it('marks face_done when the AI service confirms liveness and match', async () => {
    const { service, challenge, http, current } = await withChallenge();
    const res = await service.verifyFace(image(), [image(), image()], challenge.nonce, challenge.actions.join(','), USER);
    expect(http.post).toHaveBeenCalledWith(expect.stringMatching(/\/api\/face\/verify$/), expect.anything(), expect.anything());
    expect(res).toMatchObject({ success: true, match_score: 0.61, decision: 'MATCH', warning: null });
    expect(current()).toMatchObject({ kycStep: 'face_done', faceChallengeJson: null });
  });

  it('keeps the verified selfie, cropped and encrypted, as the temporary card photo', async () => {
    const portrait = Buffer.from('FACEJPEG').toString('base64');
    const { service, challenge, current } = await withChallenge({ ...aiOk, portrait_jpeg_b64: portrait });
    await service.verifyFace(image(), [image(), image()], challenge.nonce, challenge.actions.join(','), USER);
    const name = current()!.facePhotoFilename;
    const file = path.join(process.cwd(), 'src', 'uploads', 'photos', name);
    try {
      expect(name).toMatch(/\.enc$/);
      expect(fs.readFileSync(file, 'utf8')).not.toContain(portrait);
      expect((await service.getCardPhoto(USER))!.toString()).toBe('FACEJPEG');
    } finally {
      fs.unlinkSync(file);
    }
  });

  it('surfaces the AI rejection reason', async () => {
    const { service, challenge, current } = await withChallenge({ ...aiOk, success: false, error: 'Khuôn mặt không khớp với ảnh CCCD' });
    await expect(service.verifyFace(image(), [image(), image()], challenge.nonce, challenge.actions.join(','), USER))
      .rejects.toThrow('Khuôn mặt không khớp với ảnh CCCD');
    expect(current()!.kycStep).toBe('cccd_done');
  });

  it('never fakes success when the AI service is down', async () => {
    const { service, challenge, current } = await withChallenge(new Error('ECONNREFUSED'));
    await expect(service.verifyFace(image(), [image(), image()], challenge.nonce, challenge.actions.join(','), USER))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(current()!.kycStep).toBe('cccd_done');
  });
});

describe('KycService card photo', () => {
  const completed = { id: 'id-1', userId: USER, kycStep: 'completed', cccdFrontFilename: REF_NAME, cardPhotoFilename: null, cardPhotoPendingFilename: null };
  const portraitOk = { success: true, error: null, decision: 'MATCH', similarity: 0.6, portrait_jpeg_b64: Buffer.from('JPEGDATA').toString('base64') };
  const created: string[] = [];
  const photoPath = (f: string) => path.join(process.cwd(), 'src', 'uploads', 'photos', f);
  afterAll(() => created.forEach(f => fs.existsSync(photoPath(f)) && fs.unlinkSync(photoPath(f))));

  it('is only available after KYC is completed', async () => {
    const { service, http } = setup({ ...cccdDone });
    await expect(service.uploadCardPhoto(USER, image())).rejects.toBeInstanceOf(BadRequestException);
    expect(http.post).not.toHaveBeenCalled();
  });

  it('rejects a photo the AI service does not accept and stores nothing', async () => {
    const { service, current } = setup({ ...completed }, { ...portraitOk, success: false, portrait_jpeg_b64: null, error: 'Ảnh này không khớp với khuôn mặt trên CCCD của bạn.' });
    await expect(service.uploadCardPhoto(USER, image())).rejects.toThrow('không khớp');
    expect(current()!.cardPhotoPendingFilename).toBeNull();
  });

  it('keeps an accepted photo encrypted and pending until the user confirms it', async () => {
    const { service, current } = setup({ ...completed }, portraitOk);
    const res = await service.uploadCardPhoto(USER, image());
    expect(res.preview).toBe(`data:image/jpeg;base64,${portraitOk.portrait_jpeg_b64}`);

    const pending = current()!.cardPhotoPendingFilename;
    created.push(pending);
    expect(fs.readFileSync(photoPath(pending), 'utf8')).not.toContain(portraitOk.portrait_jpeg_b64);
    expect(await service.getCardPhoto(USER)).toBeNull();

    await service.confirmCardPhoto(USER);
    expect(current()).toMatchObject({ cardPhotoFilename: pending, cardPhotoPendingFilename: null });
    expect((await service.getCardPhoto(USER))!.toString()).toBe('JPEGDATA');
  });

  it('allows one card photo change per year, counted from the last change', async () => {
    const monthsAgo = (m: number) => { const d = new Date(); d.setMonth(d.getMonth() - m); return d; };
    const recent = setup({ ...completed, cardPhotoFilename: 'a.enc', cardPhotoUpdatedAt: monthsAgo(2) }, portraitOk);
    await expect(recent.service.uploadCardPhoto(USER, image())).rejects.toThrow('1 lần mỗi năm');
    await expect(recent.service.confirmCardPhoto(USER)).rejects.toThrow('1 lần mỗi năm');
    expect(recent.http.post).not.toHaveBeenCalled();
    expect((await recent.service.getProfile(USER)).card_photo_next_change_at).toBeInstanceOf(Date);

    const old = setup({ ...completed, cardPhotoFilename: 'a.enc', cardPhotoUpdatedAt: monthsAgo(13) }, portraitOk);
    await old.service.uploadCardPhoto(USER, image());
    created.push(old.current()!.cardPhotoPendingFilename);
    expect(nextCardPhotoChange({ cardPhotoFilename: 'a.enc', cardPhotoUpdatedAt: monthsAgo(13) })).toBeNull();
  });

  it('the first card photo (replacing the temporary face photo) is not limited', async () => {
    const { service, current } = setup({ ...completed, facePhotoFilename: 'face.enc' }, portraitOk);
    await service.uploadCardPhoto(USER, image());
    created.push(current()!.cardPhotoPendingFilename);
    await service.confirmCardPhoto(USER);
    // Ảnh chân dung lúc quét khuôn mặt được giữ: các ảnh thẻ sau sẽ so với nó.
    expect(current()).toMatchObject({ facePhotoFilename: 'face.enc' });
    expect((await service.getProfile(USER)).card_photo_source).toBe('card');
  });

  it('compares the card photo with the verified face when the account has one', async () => {
    const { CryptoUtil } = require('../../common/crypto.util');
    const face = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.enc';
    fs.mkdirSync(photoPath(''), { recursive: true });
    fs.writeFileSync(photoPath(face), CryptoUtil.encrypt(Buffer.from('LIVEFACE').toString('base64'), 'fallback_key_32_chars_minimum!!!'));
    created.push(face);
    const { service, http, current } = setup({ ...completed, facePhotoFilename: face },
      { ...portraitOk, match: { cccd: { similarity: 0.2, decision: 'REVIEW', percent: 64 }, live: { similarity: 0.5, decision: 'MATCH', percent: 94 } } });
    const res = await service.uploadCardPhoto(USER, image());
    created.push(current()!.cardPhotoPendingFilename);
    const form = (http.post as jest.Mock).mock.calls[0][1];
    // Header và các phần trong bộ nhớ của body multipart (bản thân file CCCD là một stream).
    const body = (form as any)._streams
      .filter((x: unknown) => typeof x === 'string' || Buffer.isBuffer(x))
      .map((x: string | Buffer) => x.toString())
      .join('');
    expect(body).toContain('name="live"');
    expect(body).toContain('LIVEFACE');
    expect(body).toMatch(/name="purpose"\s+card/);
    expect(res.match).toEqual({ cccd: { percent: 64, decision: 'REVIEW' }, face: { percent: 94, decision: 'MATCH' } });
  });

  it('cannot confirm without a checked photo', async () => {
    const { service } = setup({ ...completed });
    await expect(service.confirmCardPhoto(USER)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('KycService completeKYC', () => {
  const faceDone = {
    userId: USER, kycStep: 'face_done',
    cccdDataJson: { cccd_number: '999090000001', full_name: 'A', dob: '01/01/1990', gender: 'Nam', hometown: 'H', address: 'X', expiry: '01/01/2040' },
    faceResultJson: { matchScore: 0.6, livenessScore: 0.9, isMatch: true, decision: 'MATCH' },
  };

  it('refuses when another account completed the same CCCD after this scan', async () => {
    const { service } = setup({ ...faceDone }, undefined, true);
    await expect(service.completeKYC(USER)).rejects.toThrow('đã được đăng ký');
  });

  it('anchors keyed (HMAC) hashes, not a plain SHA-256 of the CCCD number', async () => {
    const { service, current, integrity } = setup({ ...faceDone });
    (service as any).blockchain = { generateDID: () => 'did:vnchain:0x1', registerIdentity: jest.fn(async () => null) };
    await service.completeKYC(USER);
    const plain = require('crypto').createHash('sha256').update('999090000001').digest('hex');
    expect(current()).toMatchObject({ kycStep: 'completed', hashVersion: 3 });
    // v3 bao gồm toàn bộ hồ sơ: đổi nơi thường trú làm đổi dấu vân tay.
    const { AnchorHasher } = require('../../common/anchor-hash');
    const h = AnchorHasher.fromConfig(undefined, 'fallback_key_32_chars_minimum!!!');
    const p = { full_name: 'A', dob: '01/01/1990', gender: 'Nam', nationality: 'Việt Nam', hometown: 'H', address: 'X', cccd_number: '999090000001', cccd_expiry: '01/01/2040' };
    expect(current()!.dataHash).toBe(h.profileHash(p));
    expect(h.profileHash({ ...p, address: 'Y' })).not.toBe(current()!.dataHash);
    expect(current()!.cccdHash).not.toBe(plain);
    expect(current()!.cccdHash).toHaveLength(64);
    expect(integrity.recordVersion).toHaveBeenCalledWith(expect.anything(), 'kyc_completed', `user:${USER}`, null);
  });
});

describe('KycService face attempt limit (enforced on the server)', () => {
  const fail = { ...aiOk, success: false, is_match: false, error: 'Khuôn mặt không khớp với ảnh CCCD' };

  async function failOnce(ctx: ReturnType<typeof setup>) {
    const c = await ctx.service.createFaceChallenge(USER);
    return ctx.service.verifyFace(image(), [image(), image()], c.nonce, c.actions.join(','), USER).catch(e => e);
  }

  it('logs every attempt and tells how many tries are left', async () => {
    const ctx = setup(cccdDone, fail);
    const first = await ctx.service.createFaceChallenge(USER);
    expect(first).toMatchObject({ attempts_left: FACE_MAX_FAILURES, max_attempts: FACE_MAX_FAILURES });
    const err = await ctx.service.verifyFace(image(), [image(), image()], first.nonce, first.actions.join(','), USER).catch(e => e);
    expect(err.message).toContain('Còn 2 lần thử');
    expect(ctx.attemptRows).toEqual([expect.objectContaining({ outcome: 'failed', reason: fail.error, matchScore: aiOk.match_score })]);
    expect(err.message).toBe('Khuôn mặt không khớp với ảnh CCCD. Còn 2 lần thử.');
  });

  it('locks face verification for 30 minutes after 3 failures in a row, even if the page is reloaded', async () => {
    const ctx = setup(cccdDone, fail);
    await failOnce(ctx);
    await failOnce(ctx);
    const third = await failOnce(ctx);
    expect(third.message).toContain('với ảnh CCCD. Bạn đã thất bại 3 lần liên tiếp nên tạm khoá');
    // Trang tải lại hay gọi thẳng API: không lấy được thử thách mới, cũng không gửi được ảnh.
    const blocked = await ctx.service.createFaceChallenge(USER).catch(e => e);
    expect(blocked).toBeInstanceOf(HttpException);
    expect(blocked.getStatus()).toBe(429);
    expect(ctx.http.post).toHaveBeenCalledTimes(3);

    // Hết 30 phút thì được thử lại.
    const later = Date.now() + FACE_LOCK_MS + 1000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    await expect(ctx.service.createFaceChallenge(USER)).resolves.toMatchObject({ attempts_left: FACE_MAX_FAILURES });
    jest.restoreAllMocks();
  });

  it('does not count an AI outage against the user', async () => {
    const ctx = setup(cccdDone, new Error('ECONNREFUSED'));
    for (let i = 0; i < FACE_MAX_FAILURES; i++) await failOnce(ctx);
    await expect(ctx.service.createFaceChallenge(USER)).resolves.toMatchObject({ attempts_left: FACE_MAX_FAILURES });
    expect(ctx.attemptRows.every(a => a.outcome === 'error')).toBe(true);
  });

  it('needs the face-data consent before issuing a challenge', async () => {
    const ctx = setup(cccdDone);
    ctx.consents.require.mockRejectedValueOnce(new ForbiddenException('Bạn cần đồng ý'));
    await expect(ctx.service.createFaceChallenge(USER)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('KycService CCCD images (encrypted, limited retention)', () => {
  const cccdPath = (f: string) => path.join(process.cwd(), 'src', 'uploads', 'cccd', f);
  const scanOk = {
    success: true, warning: null, error: null,
    data: { cccd_number: '999090000001', full_name: 'MẪU THỬ', dob: '01/02/1990', gender: 'Nữ', hometown: 'Huế', address: 'Đà Nẵng', expiry: '01/02/2040', ocr_confidence: 0.9 },
  };
  const front = () => ({ buffer: Buffer.from('FRONTJPEG'), originalname: 'f.jpg', mimetype: 'image/jpeg' }) as Express.Multer.File;

  it('stores the front image encrypted, never in clear', async () => {
    const ctx = setup(null, scanOk);
    await ctx.service.scanCCCD(front(), USER);
    const name = ctx.current()!.cccdFrontFilename;
    try {
      expect(name).toMatch(/\.enc$/);
      expect(fs.readFileSync(cccdPath(name)).includes(Buffer.from('FRONTJPEG'))).toBe(false);
      expect((await ctx.service.readCccdImage(name))!.toString()).toBe('FRONTJPEG');
    } finally {
      fs.unlinkSync(cccdPath(name));
    }
  });

  it('refuses the upload without the CCCD-image consent', async () => {
    const ctx = setup(null, scanOk);
    ctx.consents.require.mockRejectedValueOnce(new ForbiddenException('Bạn cần đồng ý'));
    await expect(ctx.service.scanCCCD(front(), USER)).rejects.toBeInstanceOf(ForbiddenException);
    expect(ctx.http.post).not.toHaveBeenCalled();
  });

  it('deletes the images of completed profiles after the retention period, not those waiting for review', async () => {
    const name = `${'a'.repeat(8)}-0000-0000-0000-${process.pid.toString().padStart(12, '0')}.enc`;
    fs.writeFileSync(cccdPath(name), CryptoUtil.encryptBuffer(Buffer.from('x'), 'k'));
    const ctx = setup(null);
    const old = { id: 'id-9', cccdFrontFilename: name, cccdBackFilename: null };
    ctx.identityRepo.find.mockResolvedValueOnce([old] as any);
    expect(await ctx.service.purgeExpiredCccdImages()).toBe(1);
    expect(fs.existsSync(cccdPath(name))).toBe(false);
    expect(ctx.identityRepo.update).toHaveBeenCalledWith('id-9', { cccdFrontFilename: null, cccdBackFilename: null });
    // Điều kiện lọc: đã hoàn tất, quá hạn, không chờ duyệt.
    const where = (ctx.identityRepo.find.mock.calls[0] as any)[0].where[0];
    expect(where.kycStep).toBe('completed');
    expect(String(where.reviewStatus.value)).toBe('pending');
  });

  it('withdrawing the consent deletes the images and resets an unfinished KYC', async () => {
    const name = `${'b'.repeat(8)}-0000-0000-0000-${process.pid.toString().padStart(12, '0')}.enc`;
    fs.writeFileSync(cccdPath(name), 'enc');
    const ctx = setup({ id: 'id-2', userId: USER, kycStep: 'face_done', cccdFrontFilename: name, cccdDataJson: { cccd_number: '999' } });
    await ctx.service.withdrawBiometricConsent(USER);
    expect(ctx.consents.withdrawBiometric).toHaveBeenCalledWith(USER);
    expect(fs.existsSync(cccdPath(name))).toBe(false);
    expect(ctx.current()).toMatchObject({ kycStep: 'not_started', cccdFrontFilename: null, cccdDataJson: null });
  });
});

describe('CryptoUtil file encryption', () => {
  it('round-trips and detects tampering', () => {
    const enc = CryptoUtil.encryptBuffer(Buffer.from('ẢNH CCCD'), 'secret-key');
    expect(CryptoUtil.decryptBuffer(enc, 'secret-key').toString()).toBe('ẢNH CCCD');
    enc[enc.length - 1] ^= 1;
    expect(() => CryptoUtil.decryptBuffer(enc, 'secret-key')).toThrow();
    expect(() => CryptoUtil.decryptBuffer(CryptoUtil.encryptBuffer(Buffer.from('x'), 'a'), 'b')).toThrow();
  });
});

describe('KycService AI status (báo trước khi dịch vụ AI tắt)', () => {
  function withHealth(reply: () => any) {
    const ctx = setup(null);
    (ctx.http as any).get = jest.fn(reply);
    return ctx;
  }

  it('ok khi /health trả status ok', async () => {
    const { service } = withHealth(() => of({ data: { status: 'ok' } }));
    await expect(service.aiStatus(0)).resolves.toEqual({ available: true, state: 'ok' });
  });

  it('loading khi dịch vụ đang nạp mô hình', async () => {
    const { service } = withHealth(() => of({ data: { status: 'loading' } }));
    await expect(service.aiStatus(0)).resolves.toEqual({ available: false, state: 'loading' });
  });

  it('down khi không kết nối được, và lưu kết quả 15 giây', async () => {
    const { service, http } = withHealth(() => throwError(() => new Error('ECONNREFUSED')));
    await expect(service.aiStatus(0)).resolves.toEqual({ available: false, state: 'down' });
    await service.aiStatus(10_000);
    expect((http as any).get).toHaveBeenCalledTimes(1);
    await service.aiStatus(16_000);
    expect((http as any).get).toHaveBeenCalledTimes(2);
  });

  it('một lần gọi AI thất bại đánh dấu dịch vụ đang tắt ngay', async () => {
    const { service, http } = withHealth(() => of({ data: { status: 'ok' } }));
    (http.post as jest.Mock).mockImplementation(() => throwError(() => new Error('ECONNREFUSED')));
    await expect((service as any).callAi('/api/x', { getHeaders: () => ({}) }, 1000)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.aiStatus()).resolves.toEqual({ available: false, state: 'down' });
    expect((http as any).get).not.toHaveBeenCalled();
  });
});
