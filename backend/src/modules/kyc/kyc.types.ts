export interface CCCDData {
  cccd_number:    string;
  full_name:      string;
  dob:            string;
  gender:         string;
  hometown:       string;
  address:        string;
  expiry:         string;
  ocr_confidence: number;
}

export const LIVENESS_ACTIONS = ['smile', 'turn_left', 'turn_right'] as const;
export type LivenessAction = typeof LIVENESS_ACTIONS[number];

export interface FaceChallenge {
  nonce:     string;
  actions:   LivenessAction[];
  expiresAt: number;
}

export interface FaceResult {
  matchScore:    number;
  livenessScore: number;
  isMatch:       boolean;
  decision?:     'MATCH' | 'REVIEW' | 'REJECT';
}

export interface AiFaceVerifyResponse {
  success:        boolean;
  face_detected:  boolean;
  is_match:       boolean;
  match_score:    number;
  decision:       'MATCH' | 'REVIEW' | 'REJECT';
  liveness_score: number;
  liveness:       { passed: boolean; score: number; actions: Record<string, boolean>; reasons: string[] } | null;
  error:          string | null;
}

export interface AiMatchInfo {
  similarity: number;
  decision:   'MATCH' | 'REVIEW' | 'REJECT';
  /** Thang hiển thị: 50 = ngưỡng từ chối, 75 = ngưỡng MATCH, 100 = gần như giống hệt. */
  percent:    number;
}

export interface AiPortraitResponse {
  success:           boolean;
  error:             string | null;
  decision:          'MATCH' | 'REVIEW' | 'REJECT';
  similarity:        number;
  portrait_jpeg_b64: string | null;
  /** cccd: so với ảnh chân dung CCCD; live: so với ảnh chân dung của lần quét khuôn mặt đã xác thực (null khi không có). */
  match?:            { cccd: AiMatchInfo | null; live: AiMatchInfo | null };
}

export interface KycSession {
  cccdData:    CCCDData;
  cccdHash:    string;
  faceResult?: FaceResult;
  step:        'cccd_done' | 'face_done';
  timestamp:   number;
}

export interface KYCProfileResponse {
  kyc_status: string;
  did?: string;
  kyc_score?: number;
  face_match?: number;
  kyc_verified_at?: Date;
  tx_hash?: string;
  profile?: {
    full_name: string;
    dob: string;
    age: number | null;
    gender: string;
    hometown: string;
    address: string;
    nationality: string;
    cccd_number: string;
    cccd_expiry: string;
    cccd_front_url?: string;   // URL hoặc đường dẫn ảnh mặt trước
    cccd_back_url?: string;    // URL hoặc đường dẫn ảnh mặt sau
  };
}
