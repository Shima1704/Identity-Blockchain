import type { FaceLandmarkerResult, NormalizedLandmark } from "@mediapipe/tasks-vision";

export type LivenessAction = "smile" | "turn_left" | "turn_right";

export const ACTION_TEXT: Record<LivenessAction, { label: string; hint: string }> = {
  smile:      { label: "Mỉm cười",          hint: "Cười rộng, để lộ răng" },
  turn_left:  { label: "Quay đầu sang trái", hint: "Từ từ quay mặt sang bên trái của bạn" },
  turn_right: { label: "Quay đầu sang phải", hint: "Từ từ quay mặt sang bên phải của bạn" },
};

export interface FaceMetrics {
  faceCount: number;
  /** (nose.x - eyeMid.x) / eyeDistance trên ảnh camera gốc; > 0 khi người dùng quay sang TRÁI của họ. */
  yaw: number;
  /** chiều rộng miệng / khoảng cách hai mắt */
  mouth: number;
  smile: number;
  /** 0 = mắt mở, 1 = nhắm (mắt nhắm nhiều hơn) */
  blink: number;
  /** chiều rộng khuôn mặt / chiều rộng khung hình */
  size: number;
  /** độ lệch tâm khuôn mặt so với tâm khung hình, theo tỉ lệ khung hình */
  offsetX: number;
  offsetY: number;
}

// Cùng các đại lượng mà dịch vụ AI đo bằng điểm mốc YuNet, để hai phía thống nhất.
const RIGHT_EYE = [33, 133];
const LEFT_EYE = [362, 263];
const NOSE_TIP = 1;
const MOUTH_RIGHT = 61;
const MOUTH_LEFT = 291;

const TURN_MIN_YAW = 0.25;
const SMILE_MIN_SCORE = 0.5;
const SMILE_MIN_GAIN = 1.1;

export function measureFace(result: FaceLandmarkerResult, width: number, height: number): FaceMetrics | null {
  const faceCount = result.faceLandmarks.length;
  if (faceCount !== 1) return faceCount === 0 ? null : { faceCount, yaw: 0, mouth: 0, smile: 0, blink: 0, size: 0, offsetX: 0, offsetY: 0 };

  const lm = result.faceLandmarks[0];
  const px = (p: NormalizedLandmark) => ({ x: p.x * width, y: p.y * height });
  const avg = (ids: number[]) => {
    const pts = ids.map(i => px(lm[i]));
    return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  };
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

  const re = avg(RIGHT_EYE);
  const le = avg(LEFT_EYE);
  const eyeDist = dist(re, le) || 1;
  const nose = px(lm[NOSE_TIP]);

  const shapes = result.faceBlendshapes?.[0]?.categories ?? [];
  const score = (name: string) => shapes.find(c => c.categoryName === name)?.score ?? 0;

  const xs = lm.map(p => p.x);
  const ys = lm.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);

  return {
    faceCount,
    yaw: (nose.x - (re.x + le.x) / 2) / eyeDist,
    mouth: dist(px(lm[MOUTH_RIGHT]), px(lm[MOUTH_LEFT])) / eyeDist,
    smile: (score("mouthSmileLeft") + score("mouthSmileRight")) / 2,
    blink: Math.max(score("eyeBlinkLeft"), score("eyeBlinkRight")),
    size: maxX - minX,
    offsetX: (minX + maxX) / 2 - 0.5,
    offsetY: (minY + maxY) / 2 - 0.5,
  };
}

/** Lý do khuôn mặt chưa sẵn sàng để chụp tư thế bình thường, hoặc null khi đã sẵn sàng. */
export function positioningIssue(m: FaceMetrics | null): string | null {
  if (!m) return "Đưa khuôn mặt vào khung";
  if (m.faceCount > 1) return "Chỉ một người trong khung hình";
  if (m.size < 0.3) return "Tiến lại gần camera hơn";
  if (m.size > 0.8) return "Lùi ra xa camera một chút";
  if (Math.abs(m.offsetX) > 0.15 || Math.abs(m.offsetY) > 0.2) return "Đưa khuôn mặt vào giữa khung";
  if (Math.abs(m.yaw) > 0.12) return "Nhìn thẳng vào camera";
  if (m.smile > 0.35) return "Giữ nét mặt tự nhiên";
  return null;
}

/**
 * Chặt hơn positioningIssue: khung hình đầu tiên, tư thế bình thường, trở thành ảnh thẻ (tạm) của người dùng,
 * nên phải trông như ảnh thẻ — thẳng, ở giữa, bình thường, mắt mở.
 */
export function portraitIssue(m: FaceMetrics | null): string | null {
  const issue = positioningIssue(m);
  if (issue || !m) return issue;
  if (Math.abs(m.offsetX) > 0.1 || Math.abs(m.offsetY) > 0.14) return "Đưa khuôn mặt vào giữa khung";
  // Yaw: cùng giới hạn với khi căn vị trí (0.12): người dùng nhìn vào màn hình, hơi lệch camera.
  if (m.smile > 0.25) return "Giữ nét mặt tự nhiên, không cười";
  if (m.blink > 0.4) return "Mở mắt, nhìn vào camera";
  return null;
}

/**
 * Khuôn mặt đã dịch khỏi chỗ lúc người dùng bắt đầu giữ yên (vị trí hoặc khoảng cách),
 * vượt quá độ rung của điểm mốc. So với lúc bắt đầu giữ yên để bắt được cả trôi chậm.
 */
export function faceMoved(start: FaceMetrics | null, now: FaceMetrics | null): boolean {
  if (!start || !now) return true;
  return Math.hypot(start.offsetX - now.offsetX, start.offsetY - now.offsetY) > 0.03
    || Math.abs(start.size - now.size) > 0.06 * start.size;
}

export function actionDone(action: LivenessAction, m: FaceMetrics | null, neutral: FaceMetrics): boolean {
  if (!m || m.faceCount !== 1) return false;
  switch (action) {
    case "turn_left":  return m.yaw - neutral.yaw >= TURN_MIN_YAW;
    case "turn_right": return neutral.yaw - m.yaw >= TURN_MIN_YAW;
    case "smile":      return m.smile >= SMILE_MIN_SCORE && m.mouth >= neutral.mouth * SMILE_MIN_GAIN;
  }
}
