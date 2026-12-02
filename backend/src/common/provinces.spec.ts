import { PROVINCES, normalizePlace, provinceFromAddress, provinceFromCccd, resolveProvince } from './provinces';

describe('province catalogue', () => {
  it('has the 63 provinces with unique 3-digit CCCD codes and unique names', () => {
    expect(PROVINCES).toHaveLength(63);
    expect(new Set(PROVINCES.map(p => p.code)).size).toBe(63);
    expect(new Set(PROVINCES.map(p => normalizePlace(p.name))).size).toBe(63);
    expect(PROVINCES.every(p => /^\d{3}$/.test(p.code))).toBe(true);
    expect(PROVINCES.filter(p => p.kind === 'Thành phố').map(p => p.name).sort())
      .toEqual(['Cần Thơ', 'Hà Nội', 'Hải Phòng', 'Hồ Chí Minh', 'Đà Nẵng'].sort());
  });
});

describe('provinceFromAddress', () => {
  const cases: [string, string | null][] = [
    ['Tổ 11, Thủy Phương, Hương Thủy, Thừa Thiên Huế', '046'],
    ['Số 139 Đường Mẫu, Đà Nẵng', '048'],
    ['12 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh', '079'],
    ['45 Nguyễn Trãi, Q.5, TP.HCM', '079'],
    ['Thôn 2, Xã Hòa Phú, Huyện Hòa Vang, Thành phố Đà Nẵng', '048'],
    ['Phủ Lý, Hà Nam', '035'],
    ['Cầu Giấy, Hà Nội', '001'],
    ['Hội An, Quảng Nam', '049'],
    ['Hạ Long, Quảng Ninh', '022'],
    ['Phường 7, Vũng Tàu, Bà Rịa - Vũng Tàu', '077'],
    ['Buôn Ma Thuột, Đăk Lăk', '066'],
    ['TT Ea Kar, tỉnh Đắk Lắk', '066'],
    ['Thị xã Gia Nghĩa, Tỉnh Đắk Nông', '067'],
    ['Long Xuyên; An Giang', '089'],
    ['Phường Vĩnh Ninh, Huế', '046'],
    ['Số 5 đường không rõ', null],
    ['', null],
  ];
  it.each(cases)('%s → %s', (address, code) => {
    expect(provinceFromAddress(address)).toBe(code);
  });

  it('prefers the last part of the address (residence), not a street named after a province', () => {
    expect(provinceFromAddress('Số 3 đường Thái Nguyên, Phường 2, Quận 10, Hồ Chí Minh')).toBe('079');
  });
});

describe('resolveProvince', () => {
  it('falls back to the CCCD birth-registration code, and to none for test cards', () => {
    expect(resolveProvince('không rõ', '048090001234')).toEqual({ code: '048', source: 'cccd' });
    expect(resolveProvince('Cầu Giấy, Hà Nội', '048090001234')).toEqual({ code: '001', source: 'address' });
    expect(resolveProvince('không rõ', '999087583705')).toEqual({ code: null, source: 'none' });
    expect(provinceFromCccd('003090001234')).toBeNull();   // 003 is not a province code
  });
});
