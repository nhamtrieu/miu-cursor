import { TAU, blendPose, clamp, makePose, smooth, type Pose, type PosePatch } from "./pose.ts";
import type { Text } from "./text.ts";

/** Mọi hành động của mèo. `t` = số giây kể từ lúc bắt đầu. */
export interface ClipInput {
  t: number;
  /** Pha bước chân, tăng theo quãng đường đi. */
  gait: number;
  /** 0 = đi bộ, 1 = chạy hết tốc lực. */
  run: number;
  /** Góc lộn khi cuộn chuột, và mức cuộn người lại (0 = đứng, 1 = tròn hẳn). */
  tumble: number;
  tuck: number;
  /** Lộn sang trái (1) hay phải (-1). */
  rollSide: 1 | -1;
  /** Độ đung đưa khi đang bám con trỏ. */
  swing: number;
  /** Nhịp gõ phím: mỗi phím làm giá trị này nhảy về 1 rồi tắt dần, `tapSide` đổi chân. */
  tap: number;
  tapSide: 1 | -1;
}

export interface Clip {
  label: Text;
  /** Có `duration` = chạy một lần rồi thôi. */
  duration?: number;
  /** Tốc độ trộn từ tư thế trước sang (1/giây). */
  blend?: number;
  /** Mèo tự điều khiển đầu/mắt, không nhìn theo con trỏ. */
  ownsHead?: boolean;
  pose: (i: ClipInput) => PosePatch;
}

const { sin, cos, max, abs, PI } = Math;
/** 0 → 1 → 0 trong khoảng [a, b]. */
const bump = (t: number, a: number, b: number) => (t <= a || t >= b ? 0 : sin(((t - a) / (b - a)) * PI));
/** Lên trong `inn` giây, giữ, rồi xuống trong `out` giây cuối. */
const hold = (t: number, end: number, inn: number, out: number) =>
  smooth(t / inn) * smooth((end - t) / out);
const breathe = (t: number) => sin(t * 2.4) * 0.5;

const SIT: PosePatch = {
  hipY: 11, hipZ: -3, chestY: 22, chestZ: 3, headY: 40, headZ: 8,
  flX: -1.5, frX: 1.5, flZ: 0, frZ: 0, blX: 2.5, brX: -2.5, blZ: 11, brZ: 11,
  tailLift: -0.12, tailCurl: 0.1, tailSway: 1.25,
};

/** Lấy đà: ngực chúi xuống, chổng mông, đuôi dựng. */
const BOW = {
  chestY: 11, chestZ: 9, hipY: 21, hipZ: -9, headY: 19, headZ: 18, headPitch: -0.3, headYaw: 0.5,
  flZ: 5, frZ: 5, tailLift: 1.3, tailCurl: 0.9, happy: 1,
} satisfies PosePatch;

/**
 * Bánh donut: lưng cong, chân ép vào bụng, đuôi quấn quanh. Đầu ngoái sang người xem, vì trục lộn
 * nằm ngang nên mặt chỉ xoay tại chỗ như bánh xe chứ không bao giờ khuất.
 */
const DONUT = {
  hipY: 13, hipZ: -5, chestY: 21, chestZ: -5, headY: 23, headZ: 7, headYaw: 1.1,
  flX: 2, flY: 5, flZ: -4, frX: 5, frY: 7, frZ: 0, blX: 3, blY: 2, blZ: 13, brX: 6, brY: 3, brZ: 10,
  earL: 0.15, earR: 0.15, tailLift: -1.3, tailCurl: -1.9, tailSway: 0.25, happy: 1,
} satisfies PosePatch;

/** Lật gương trái ↔ phải. */
const mirror = (p: Pose): Pose => ({
  ...p, headYaw: -p.headYaw, headTilt: -p.headTilt, tailSway: -p.tailSway, earL: p.earR, earR: p.earL,
  flX: -p.frX, flY: p.frY, flZ: p.frZ, frX: -p.flX, frY: p.flY, frZ: p.flZ,
  blX: -p.brX, blY: p.brY, blZ: p.brZ, brX: -p.blX, brY: p.blY, brZ: p.blZ,
});

/** Độ nâng để điểm thấp nhất của thân và đầu luôn vừa chạm đất khi đang lộn. */
function rollLift(p: Pose, tumble: number) {
  const pivot = 18; // khớp với PIVOT trong render.ts
  const bottom = (y: number, z: number, r: number) => pivot + (y - pivot) * cos(tumble) - z * sin(tumble) - r;
  return -Math.min(bottom(p.hipY, p.hipZ, 11.6), bottom(p.chestY, p.chestZ, 10.6), bottom(p.headY, p.headZ, 15.5));
}

export const CLIPS = {
  idle: {
    label: { vi: "Đứng", en: "Stand" },
    pose: ({ t }) => ({
      headY: 37 + breathe(t), chestY: 19 + breathe(t) * 0.5, tailSway: sin(t * 1.7) * 0.4,
      earL: bump(t % 5.3, 3, 3.18) * 0.5,
    }),
  },
  sit: {
    label: { vi: "Ngồi", en: "Sit" },
    blend: 9,
    pose: ({ t }) => ({
      ...SIT, headY: 40 + breathe(t), tailSway: 1.25 + sin(t * 1.3) * 0.2,
      earR: bump(t % 4.7, 2, 2.2) * 0.6,
    }),
  },
  groom: {
    label: { vi: "Liếm chân", en: "Groom" },
    duration: 3.2,
    blend: 9,
    ownsHead: true,
    pose: ({ t }) => {
      const k = hold(t, 3.2, 0.4, 0.4), lick = sin(t * 13);
      return {
        ...SIT, flX: -5 * k, flY: 23 * k, flZ: 9 * k, headPitch: -0.12 * k + lick * 0.08 * k,
        headYaw: 0.15 * k, headTilt: -0.12 * k, eyeOpen: 1 - k, mouth: k * (0.2 + 0.15 * lick),
      };
    },
  },
  walk: {
    label: { vi: "Đi", en: "Walk" },
    blend: 14,
    pose: ({ gait, run }) => {
      const reach = 6 + run * 6, step = 5 + run * 4;
      // Đi bộ: hai chân chéo nhau cùng nhịp. Chạy: dồn về hai chân trước / hai chân sau.
      const foot = (phase: number) => ({ z: cos(phase) * reach, y: max(0, -sin(phase)) * step });
      const fl = foot(gait), fr = foot(gait + PI * (1 - run * 0.8));
      const bl = foot(gait + PI * (1 + run * 0.1)), br = foot(gait + PI * run * 0.8);
      const bob = abs(sin(gait)) * (1 + run * 2.5);
      const rock = sin(gait) * run;
      return {
        flZ: fl.z, flY: fl.y, frZ: fr.z, frY: fr.y, blZ: bl.z, blY: bl.y, brZ: br.z, brY: br.y,
        lift: bob * run, hipY: 18 + bob * 0.5 - rock * 2, chestY: 19 + bob * 0.4 + rock * 2,
        headY: 36.5 + bob * 0.7 + rock * 1.5, headZ: 14 + run * 3, squash: 1 + rock * 0.05,
        earL: run * 0.55, earR: run * 0.55, tailLift: 0.85 - run * 0.6, tailCurl: 1 - run * 0.7,
        tailSway: sin(gait * 0.5) * 0.35,
      };
    },
  },
  swatLeft: { label: { vi: "Click trái", en: "Left click" }, duration: 0.36, blend: 40, pose: ({ t }) => swat(t, 1) },
  swatRight: { label: { vi: "Click phải", en: "Right click" }, duration: 0.36, blend: 40, pose: ({ t }) => swat(t, -1) },
  pounce: {
    label: { vi: "Click giữa", en: "Middle click" },
    duration: 0.5,
    blend: 34,
    pose: ({ t }) => {
      const up = bump(t, 0, 0.3), hit = bump(t, 0.24, 0.5);
      return {
        lift: up * 13, flY: up * 19, frY: up * 19, flZ: 4 + up * 5, frZ: 4 + up * 5, chestY: 19 + up * 6 - hit * 5,
        headY: 37 + up * 7 - hit * 7, headZ: 13 + hit * 5, squash: 1 + up * 0.1 - hit * 0.14, pupil: 1,
        tailLift: 1.2, mouth: up * 0.4,
      };
    },
  },
  roll: {
    label: { vi: "Cuộn", en: "Scroll" },
    blend: 26,
    ownsHead: true,
    pose: ({ tumble, tuck, rollSide }) => {
      const p = blendPose(blendPose(makePose(), makePose(BOW), bump(tuck, 0, 1)), makePose(DONUT), smooth(tuck * 1.4 - 0.4));
      const hop = (1 - cos(tumble)) * 1.5;
      return { ...(rollSide > 0 ? p : mirror(p)), tumble, lift: rollLift(p, tumble) * smooth(tuck * 2) + hop };
    },
  },
  hold: {
    label: { vi: "Kéo thả", en: "Drag" },
    blend: 16,
    pose: ({ t, swing }) => ({
      hipY: 15, hipZ: -3, chestY: 29, chestZ: 2, headY: 45, headZ: 6, lift: 3,
      flY: 41, frY: 41, flX: -1, frX: 1, flZ: 6, frZ: 6, blZ: 8, brZ: 8,
      blY: 1.5 + sin(t * 9) * 1.5, brY: 1.5 - sin(t * 9) * 1.5, headPitch: 0.25,
      roll: clamp(swing, -0.75, 0.75), pupil: 0.95, tailLift: -0.5, tailCurl: 0.6, tailSway: -swing,
    }),
  },
  stalk: {
    label: { vi: "Rình nút bấm", en: "Stalk buttons" },
    blend: 12,
    pose: ({ t }) => {
      const wiggle = sin(t * 15) * smooth((t % 2.2) - 0.7) * smooth(2.2 - (t % 2.2));
      return {
        chestY: 12.5, chestZ: 10, headY: 25, headZ: 20, hipY: 18.5, hipZ: -9 , turn: wiggle * 0.07,
        flZ: 5, frZ: 5, pupil: 1, earL: 0.12, earR: 0.12, tailLift: 0.35, tailCurl: 0.7,
        tailSway: sin(t * 5) * 0.6, roll: wiggle * 0.05,
      };
    },
  },
  type: {
    label: { vi: "Gõ phím", en: "Typing" },
    blend: 12,
    pose: ({ t, tap, tapSide }) => ({
      ...SIT, headPitch: -0.1, headY: 39 + breathe(t) - tap * 0.8, headTilt: tapSide * tap * 0.05,
      flZ: 3, frZ: 3, flY: (tapSide > 0 ? tap : 0) * 9, frY: (tapSide < 0 ? tap : 0) * 9, pupil: 0.8,
    }),
  },
  load: {
    label: { vi: "Đang tải", en: "Loading" },
    blend: 10,
    ownsHead: true,
    pose: ({ t }) => ({
      ...SIT, fxSpinner: 1, headPitch: 0.34, headYaw: sin(t * 7) * 0.12, headTilt: cos(t * 7) * 0.1,
      lookX: cos(t * 7) * 0.8, lookY: -0.5 + sin(t * 7) * 0.4, pupil: 0.85,
    }),
  },
  purr: {
    label: { vi: "Lắc nhẹ", en: "Gentle shake" },
    duration: 2.6,
    blend: 10,
    ownsHead: true,
    pose: ({ t }) => {
      const k = hold(t, 2.6, 0.2, 0.4);
      return {
        ...SIT, happy: 1, headTilt: sin(t * 5) * 0.14 * k, squash: 1 + sin(t * 60) * 0.012 * k,
        fxHearts: k, tailSway: 1.25 + sin(t * 5) * 0.4,
      };
    },
  },
  dizzy: {
    label: { vi: "Lắc mạnh", en: "Hard shake" },
    duration: 3.6,
    blend: 20,
    ownsHead: true,
    pose: ({ t }) => {
      const spin = TAU * 3 * (1 - (1 - clamp(t / 1.1, 0, 1)) ** 2);
      const fall = smooth((t - 0.95) / 0.28) * smooth((3.6 - t) / 0.45);
      const kick = sin(t * 11) * fall;
      return {
        turn: spin, roll: fall * 1.5, lift: -7 * fall + bump(t, 0.9, 1.25) * 8, dizzyEyes: t < 3.25 ? 1 : 0,
        fxStars: fall, mouth: 0.35 * fall, earL: 0.6, earR: 0.6, headTilt: sin(t * 6) * 0.12,
        flZ: 2 + kick * 2.5, frZ: 2 - kick * 2.5, blZ: -kick * 2.5, brZ: kick * 2.5, tailLift: 0.2, tailCurl: 0.5,
      };
    },
  },
  meow: {
    label: { vi: "Kêu", en: "Make a sound" },
    duration: 1,
    blend: 18,
    ownsHead: true,
    pose: ({ t }) => {
      const k = hold(t, 1, 0.12, 0.25);
      return { ...SIT, headPitch: 0.3 * k, mouth: k, eyeOpen: 1 - 0.95 * k, earL: 0.25 * k, earR: 0.25 * k, fxMeow: k };
    },
  },
  refuse: {
    label: { vi: "Bị cấm", en: "Not allowed" },
    blend: 12,
    ownsHead: true,
    pose: ({ t }) => ({
      ...SIT, headYaw: sin(t * 9) * 0.42, eyeOpen: 0.5, earL: 0.85, earR: 0.85, pupil: 0.3,
    }),
  },
  yawn: {
    label: { vi: "Ngáp", en: "Yawn" },
    duration: 1.8,
    blend: 8,
    ownsHead: true,
    pose: ({ t }) => {
      const k = hold(t, 1.8, 0.6, 0.5);
      return { ...SIT, headPitch: 0.42 * k, mouth: k * 1.2, eyeOpen: 1 - k, earL: 0.5 * k, earR: 0.5 * k };
    },
  },
  sleep: {
    label: { vi: "Ngủ", en: "Sleep" },
    blend: 4,
    ownsHead: true,
    pose: ({ t }) => {
      const b = sin(t * 1.5);
      return {
        hipY: 10.5 + b * 0.5, hipZ: -8, chestY: 9.5 + b * 0.4, chestZ: 5, headY: 14.5 + b * 0.5, headZ: 17,
        headPitch: -0.05, headTilt: 0.12, eyeOpen: 0, flX: 1, frX: -1, flZ: 3, frZ: 3, blZ: 8, brZ: 8, blX: 3, brX: -3,
        earL: 0.3, earR: 0.3, tailLift: -0.12, tailCurl: 0.05, tailSway: 1.7, fxZzz: smooth((t - 1) / 1.5),
      };
    },
  },
  stretch: {
    label: { vi: "Vươn vai", en: "Stretch" },
    duration: 1.1,
    blend: 12,
    ownsHead: true,
    pose: ({ t }) => {
      const k = hold(t, 1.1, 0.35, 0.35);
      return {
        chestY: 19 - 9 * k, chestZ: 8 + 3 * k, headY: 37 - 13 * k, headZ: 13 + 7 * k, hipY: 18 + 4 * k, flZ: 10 * k, frZ: 10 * k,
        headPitch: 0.2 * k, eyeOpen: 1 - k, tailLift: 0.75 + 0.5 * k, mouth: 0.3 * k,
      };
    },
  },
} satisfies Record<string, Clip>;

export type ClipName = keyof typeof CLIPS;
export const clip = (name: ClipName): Clip => CLIPS[name];

function swat(t: number, side: 1 | -1): PosePatch {
  const raise = bump(t, 0, 0.22), strike = bump(t, 0.12, 0.36);
  const y = raise * 25 + strike * 12, z = 2 + strike * 13;
  const paw = side > 0 ? { flY: y, flZ: z, flX: raise * 2 } : { frY: y, frZ: z, frX: -raise * 2 };
  return {
    ...paw, chestY: 20 + raise * 2, headTilt: -side * raise * 0.14, headZ: 13 + strike * 3, roll: side * raise * 0.07,
    pupil: 0.95, earL: 0.2 * raise, earR: 0.2 * raise, tailSway: -side * raise * 0.8,
  };
}

