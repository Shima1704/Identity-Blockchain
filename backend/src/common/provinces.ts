/**
 * The 63 provinces / centrally-run cities of Viet Nam, keyed by the 3-digit code printed at the start
 * of every 12-digit CCCD number (place of birth registration, Circular 07/2016/TT-BCA).
 *
 * Since 1 July 2025 the country has 34 provincial units; addresses on older cards (and most data)
 * still use these 63 names, which is what managers are assigned by. Keep this list as the single
 * source of truth: the API serves it to the frontend.
 */
export interface Province {
  code: string;
  name: string;
  /** "Thành phố" (centrally-run city) or "Tỉnh". */
  kind: 'Thành phố' | 'Tỉnh';
  /** Extra spellings found in addresses, already without diacritics. */
  aliases?: string[];
}

export const PROVINCES: readonly Province[] = [
  { code: '001', name: 'Hà Nội', kind: 'Thành phố', aliases: ['hn', 'tp ha noi'] },
  { code: '002', name: 'Hà Giang', kind: 'Tỉnh' },
  { code: '004', name: 'Cao Bằng', kind: 'Tỉnh' },
  { code: '006', name: 'Bắc Kạn', kind: 'Tỉnh', aliases: ['bac can'] },
  { code: '008', name: 'Tuyên Quang', kind: 'Tỉnh' },
  { code: '010', name: 'Lào Cai', kind: 'Tỉnh' },
  { code: '011', name: 'Điện Biên', kind: 'Tỉnh' },
  { code: '012', name: 'Lai Châu', kind: 'Tỉnh' },
  { code: '014', name: 'Sơn La', kind: 'Tỉnh' },
  { code: '015', name: 'Yên Bái', kind: 'Tỉnh' },
  { code: '017', name: 'Hòa Bình', kind: 'Tỉnh' },
  { code: '019', name: 'Thái Nguyên', kind: 'Tỉnh' },
  { code: '020', name: 'Lạng Sơn', kind: 'Tỉnh' },
  { code: '022', name: 'Quảng Ninh', kind: 'Tỉnh' },
  { code: '024', name: 'Bắc Giang', kind: 'Tỉnh' },
  { code: '025', name: 'Phú Thọ', kind: 'Tỉnh' },
  { code: '026', name: 'Vĩnh Phúc', kind: 'Tỉnh' },
  { code: '027', name: 'Bắc Ninh', kind: 'Tỉnh' },
  { code: '030', name: 'Hải Dương', kind: 'Tỉnh' },
  { code: '031', name: 'Hải Phòng', kind: 'Thành phố', aliases: ['hp'] },
  { code: '033', name: 'Hưng Yên', kind: 'Tỉnh' },
  { code: '034', name: 'Thái Bình', kind: 'Tỉnh' },
  { code: '035', name: 'Hà Nam', kind: 'Tỉnh' },
  { code: '036', name: 'Nam Định', kind: 'Tỉnh' },
  { code: '037', name: 'Ninh Bình', kind: 'Tỉnh' },
  { code: '038', name: 'Thanh Hóa', kind: 'Tỉnh' },
  { code: '040', name: 'Nghệ An', kind: 'Tỉnh' },
  { code: '042', name: 'Hà Tĩnh', kind: 'Tỉnh' },
  { code: '044', name: 'Quảng Bình', kind: 'Tỉnh' },
  { code: '045', name: 'Quảng Trị', kind: 'Tỉnh' },
  { code: '046', name: 'Thừa Thiên Huế', kind: 'Tỉnh', aliases: ['hue', 'tt hue', 'thua thien - hue', 'tp hue'] },
  { code: '048', name: 'Đà Nẵng', kind: 'Thành phố', aliases: ['dn', 'tp da nang'] },
  { code: '049', name: 'Quảng Nam', kind: 'Tỉnh' },
  { code: '051', name: 'Quảng Ngãi', kind: 'Tỉnh' },
  { code: '052', name: 'Bình Định', kind: 'Tỉnh' },
  { code: '054', name: 'Phú Yên', kind: 'Tỉnh' },
  { code: '056', name: 'Khánh Hòa', kind: 'Tỉnh' },
  { code: '058', name: 'Ninh Thuận', kind: 'Tỉnh' },
  { code: '060', name: 'Bình Thuận', kind: 'Tỉnh' },
  { code: '062', name: 'Kon Tum', kind: 'Tỉnh' },
  { code: '064', name: 'Gia Lai', kind: 'Tỉnh' },
  { code: '066', name: 'Đắk Lắk', kind: 'Tỉnh', aliases: ['dak lak', 'daklak', 'dac lac', 'dak lac'] },
  { code: '067', name: 'Đắk Nông', kind: 'Tỉnh', aliases: ['daknong', 'dac nong'] },
  { code: '068', name: 'Lâm Đồng', kind: 'Tỉnh' },
  { code: '070', name: 'Bình Phước', kind: 'Tỉnh' },
  { code: '072', name: 'Tây Ninh', kind: 'Tỉnh' },
  { code: '074', name: 'Bình Dương', kind: 'Tỉnh' },
  { code: '075', name: 'Đồng Nai', kind: 'Tỉnh' },
  { code: '077', name: 'Bà Rịa - Vũng Tàu', kind: 'Tỉnh', aliases: ['ba ria vung tau', 'brvt', 'br vt', 'vung tau'] },
  { code: '079', name: 'Hồ Chí Minh', kind: 'Thành phố', aliases: ['hcm', 'tp hcm', 'tphcm', 'sai gon', 'saigon'] },
  { code: '080', name: 'Long An', kind: 'Tỉnh' },
  { code: '082', name: 'Tiền Giang', kind: 'Tỉnh' },
  { code: '083', name: 'Bến Tre', kind: 'Tỉnh' },
  { code: '084', name: 'Trà Vinh', kind: 'Tỉnh' },
  { code: '086', name: 'Vĩnh Long', kind: 'Tỉnh' },
  { code: '087', name: 'Đồng Tháp', kind: 'Tỉnh' },
  { code: '089', name: 'An Giang', kind: 'Tỉnh' },
  { code: '091', name: 'Kiên Giang', kind: 'Tỉnh' },
  { code: '092', name: 'Cần Thơ', kind: 'Thành phố', aliases: ['tp can tho'] },
  { code: '093', name: 'Hậu Giang', kind: 'Tỉnh' },
  { code: '094', name: 'Sóc Trăng', kind: 'Tỉnh' },
  { code: '095', name: 'Bạc Liêu', kind: 'Tỉnh' },
  { code: '096', name: 'Cà Mau', kind: 'Tỉnh' },
];

export const PROVINCE_BY_CODE: ReadonlyMap<string, Province> = new Map(PROVINCES.map(p => [p.code, p]));

export function isProvinceCode(code: string): boolean {
  return PROVINCE_BY_CODE.has(code);
}

/** "Đắk Lắk" → "dak lak": lower case, no diacritics, punctuation turned into single spaces. */
export function normalizePlace(text: string): string {
  return text
    .replace(/[Đđ]/g, 'd')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Administrative prefixes in front of a province name in an address segment. */
const PREFIX = /^(tinh|thanh pho|tp)\s+/;

const LOOKUP: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const p of PROVINCES) {
    for (const key of [p.name, ...(p.aliases ?? [])]) m.set(normalizePlace(key), p.code);
  }
  return m;
})();

/** Longest names first, so "thua thien hue" wins over "hue" and "ba ria vung tau" over "vung tau". */
const NAMES_BY_LENGTH = [...LOOKUP.keys()].filter(k => k.length > 3).sort((a, b) => b.length - a.length);

/**
 * Province of a Vietnamese address: the last comma-separated part that is a province name
 * ("…, Hương Thủy, Thừa Thiên Huế"), otherwise a province name found as whole words anywhere.
 */
export function provinceFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address.split(/[,;\n]/).map(normalizePlace).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const segment = parts[i].replace(PREFIX, '');
    const code = LOOKUP.get(segment) ?? LOOKUP.get(parts[i]);
    if (code) return code;
  }
  const whole = ` ${parts.join(' ')} `;
  for (const name of NAMES_BY_LENGTH) {
    if (whole.includes(` ${name} `)) return LOOKUP.get(name)!;
  }
  return null;
}

/** Province of birth registration from the first 3 digits of a CCCD number. */
export function provinceFromCccd(cccdNumber: string | null | undefined): string | null {
  const code = /^\d{12}$/.test(cccdNumber ?? '') ? cccdNumber!.slice(0, 3) : null;
  return code && isProvinceCode(code) ? code : null;
}

export type ProvinceSource = 'address' | 'cccd' | 'none';

/** Residence first; the birth-registration code on the CCCD when the address cannot be read. */
export function resolveProvince(address: string | null | undefined, cccdNumber: string | null | undefined):
  { code: string | null; source: ProvinceSource } {
  const fromAddress = provinceFromAddress(address);
  if (fromAddress) return { code: fromAddress, source: 'address' };
  const fromCccd = provinceFromCccd(cccdNumber);
  return fromCccd ? { code: fromCccd, source: 'cccd' } : { code: null, source: 'none' };
}
