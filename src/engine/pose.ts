/**
 * Tư thế của mèo: một bản ghi phẳng toàn số, nên trộn hai tư thế chỉ là nội suy từng số.
 * Đơn vị dài = px ở cỡ 1. Trục: x sang ngang, y lên trên, z về phía trước mặt mèo.
 */
export interface Pose {
  // Cả thân
  lift: number; // nhấc khỏi mặt đất
  tumble: number; // lộn nhào quanh trục ngang (rad)
  roll: number; // nghiêng / nằm lăn sang bên (rad)
  turn: number; // xoay thêm so với hướng đang đi (rad)
  squash: number; // <1 bẹp xuống, >1 vươn dài
  // Thân
  hipY: number;
  hipZ: number;
  chestY: number;
  chestZ: number;
  // Đầu
  headX: number;
  headY: number;
  headZ: number;
  headYaw: number;
  headPitch: number; // dương = ngẩng lên
  headTilt: number;
  // Độ lệch từng bàn chân so với chỗ đứng (f/b trước/sau, l/r trái/phải)
  flX: number; flY: number; flZ: number;
  frX: number; frY: number; frZ: number;
  blX: number; blY: number; blZ: number;
  brX: number; brY: number; brZ: number;
  // Tai: 0 dựng, 1 cụp
  earL: number;
  earR: number;
  // Đuôi
  tailLift: number; // góc ở gốc đuôi, 0 = duỗi ngang ra sau
  tailCurl: number; // cong thêm dần về phía chóp
  tailSway: number;
  // Mặt
  eyeOpen: number;
  happy: number;
  dizzyEyes: number;
  pupil: number; // 0 khe hẹp, 1 tròn xoe
  lookX: number;
  lookY: number;
  mouth: number;
  // Hiệu ứng (0..1)
  fxZzz: number;
  fxHearts: number;
  fxStars: number;
  fxMeow: number;
  fxSpinner: number;
}

export const REST: Readonly<Pose> = {
  lift: 0, tumble: 0, roll: 0, turn: 0, squash: 1,
  hipY: 18, hipZ: -10, chestY: 19, chestZ: 8,
  headX: 0, headY: 37, headZ: 13, headYaw: 0, headPitch: 0, headTilt: 0,
  flX: 0, flY: 0, flZ: 0, frX: 0, frY: 0, frZ: 0,
  blX: 0, blY: 0, blZ: 0, brX: 0, brY: 0, brZ: 0,
  earL: 0, earR: 0,
  tailLift: 0.75, tailCurl: 1.1, tailSway: 0,
  eyeOpen: 1, happy: 0, dizzyEyes: 0, pupil: 0.55, lookX: 0, lookY: 0, mouth: 0,
  fxZzz: 0, fxHearts: 0, fxStars: 0, fxMeow: 0, fxSpinner: 0,
};

export type PosePatch = Partial<Pose>;

const KEYS = Object.keys(REST) as (keyof Pose)[];
/** Góc quay trọn vòng: trộn theo cung ngắn nhất để không bị "tua ngược". */
const ANGLES = new Set<keyof Pose>(["tumble", "roll", "turn"]);

export const TAU = Math.PI * 2;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const smooth = (v: number) => {
  const k = clamp(v, 0, 1);
  return k * k * (3 - 2 * k);
};
/** Hệ số làm mượt không phụ thuộc tốc độ khung hình. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export const makePose = (patch: PosePatch = {}): Pose => ({ ...REST, ...patch });

export function blendPose(from: Pose, to: Pose, k: number): Pose {
  const out = { ...from };
  for (const key of KEYS) {
    const delta = to[key] - from[key];
    out[key] = from[key] + (ANGLES.has(key) ? wrapAngle(delta) : delta) * k;
  }
  return out;
}
