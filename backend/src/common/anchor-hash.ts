import { createHash, createHmac } from 'crypto';

/**
 * Hashes written to the public blockchain (and used for duplicate-CCCD lookups).
 *
 * v1 (legacy): plain SHA-256 of "name|dob|cccd". A CCCD number has only ~10^10 possible values,
 *              so anyone reading the chain could brute-force it back.
 * v2:          HMAC-SHA256 (ANCHOR_HASH_KEY) of "name|dob|cccd". Without the key the hash reveals nothing.
 * v3:          HMAC-SHA256 of the WHOLE profile (all eight CCCD fields), so changing any field in the
 *              database — residence, place of origin, gender, expiry… — no longer matches the chain.
 *
 * Records keep the version they were written with (identities.hash_version) and are verified with it;
 * older ones are upgraded to v3 by IntegrityService once their data is confirmed untouched.
 */
export const CURRENT_HASH_VERSION = 3;

/** The identity fields covered by a v3 hash, in a fixed order. */
export interface ProfileFields {
  full_name: string;
  dob: string;
  gender: string;
  nationality: string;
  hometown: string;
  address: string;
  cccd_number: string;
  cccd_expiry: string;
}

export const PROFILE_FIELDS: readonly (keyof ProfileFields)[] = [
  'full_name', 'dob', 'gender', 'nationality', 'hometown', 'address', 'cccd_number', 'cccd_expiry',
];

/** Same text for the same values, whatever the spacing or Unicode normalisation of the input. */
function canonical(value: string | null | undefined): string {
  return (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
}

export class AnchorHasher {
  constructor(private readonly key: string) {
    if (!key) throw new Error('Anchor hash key is empty');
  }

  /** Development fallback: a key derived from the AES key, so no extra setting is needed locally. */
  static fromConfig(anchorKey: string | undefined, aesKey: string): AnchorHasher {
    return new AnchorHasher(anchorKey || createHmac('sha256', aesKey).update('vnchain-anchor-hash-v2').digest('hex'));
  }

  hash(value: string, version = CURRENT_HASH_VERSION): string {
    return version === 1
      ? createHash('sha256').update(value).digest('hex')
      : createHmac('sha256', this.key).update(value).digest('hex');
  }

  /** Keyed MAC of arbitrary text (activity-log chain). */
  mac(value: string): string {
    return createHmac('sha256', this.key).update(value).digest('hex');
  }

  cccdHash(cccdNumber: string, version = CURRENT_HASH_VERSION): string {
    return this.hash(cccdNumber.trim(), version);
  }

  /** v1/v2 fingerprint: name, date of birth, CCCD number only. */
  dataHash(fullName: string, dob: string, cccdNumber: string, version = 2): string {
    return this.hash(`${fullName}|${dob}|${cccdNumber}`, version);
  }

  /** v3 fingerprint of the whole profile. The unit separator cannot appear in the fields. */
  profileHash(p: ProfileFields): string {
    return this.mac(['vnchain-profile-v3', ...PROFILE_FIELDS.map(f => canonical(p[f]))].join('\u001f'));
  }

  /** The fingerprint of a profile under the scheme a record was written with. */
  hashFor(version: number, p: ProfileFields): string {
    return version >= 3 ? this.profileHash(p) : this.dataHash(p.full_name, p.dob, p.cccd_number, version);
  }
}
