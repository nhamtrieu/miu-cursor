import type { Text } from "./text.ts";

export type EarShape = "pointy" | "fox" | "shiba" | "floppy" | "long" | "round";
export type TailShape = "long" | "bushy" | "curl" | "puff";
export type Voice = "meow" | "bark" | "squeak" | "yip" | "bleat";

/** Hình dáng chung của một loài. Màu sắc nằm ở `Coat`. */
export interface Animal {
  name: Text;
  ears: EarShape;
  tail: TailShape;
  whiskers: boolean;
  /** Đồng tử luôn tròn to, không co thành khe như mèo. */
  roundEyes: boolean;
  /** Mõm nhô: miếng sáng quanh mũi và mũi đều to hơn. */
  snout: number;
  /** Thân mập hơn mèo bao nhiêu lần. */
  plump: number;
  teeth: boolean;
  voice: Voice;
  /** Chữ trong bong bóng thoại. */
  says: Text;
}

export const ANIMALS = {
  cat: {
    name: { vi: "Mèo", en: "Cat" }, ears: "pointy", tail: "long", whiskers: true, roundEyes: false, snout: 1, plump: 1, teeth: false,
    voice: "meow", says: { vi: "Meo!", en: "Meow!" },
  },
  dog: {
    name: { vi: "Chó", en: "Dog" }, ears: "floppy", tail: "long", whiskers: false, roundEyes: true, snout: 1.3, plump: 1.03, teeth: false,
    voice: "bark", says: { vi: "Gâu!", en: "Woof!" },
  },
  shiba: {
    name: { vi: "Shiba", en: "Shiba" }, ears: "shiba", tail: "curl", whiskers: false, roundEyes: true, snout: 1.25, plump: 1.05,
    teeth: false, voice: "bark", says: { vi: "Gâu!", en: "Woof!" },
  },
  fox: {
    name: { vi: "Cáo", en: "Fox" }, ears: "fox", tail: "bushy", whiskers: true, roundEyes: false, snout: 1.1, plump: 0.95, teeth: false,
    voice: "yip", says: { vi: "Áu!", en: "Yip!" },
  },
  rabbit: {
    name: { vi: "Thỏ", en: "Rabbit" }, ears: "long", tail: "puff", whiskers: true, roundEyes: true, snout: 0.9, plump: 1.04, teeth: true,
    voice: "squeak", says: { vi: "Khịt!", en: "Sniff!" },
  },
  panda: {
    name: { vi: "Gấu", en: "Bear" }, ears: "round", tail: "puff", whiskers: false, roundEyes: true, snout: 1.15, plump: 1.15,
    teeth: false, voice: "bleat", says: { vi: "Éc!", en: "Bleat!" },
  },
  hamster: {
    name: { vi: "Hamster", en: "Hamster" }, ears: "round", tail: "puff", whiskers: true, roundEyes: true, snout: 1, plump: 1.18, teeth: true,
    voice: "squeak", says: { vi: "Chít!", en: "Squeak!" },
  },
} as const satisfies Record<string, Animal>;

export type AnimalId = keyof typeof ANIMALS;

export interface Coat {
  animal: AnimalId;
  name: Text;
  base: string;
  /** Mõm, ngực, tất chân. */
  light: string;
  line: string;
  eye: string;
  collar: string;
  /** Lòng tai. */
  ear: string;
  /** Vằn hoặc mảng loang chính, và mảng loang thứ hai. */
  pattern?: "calico" | "tabby" | "spots";
  patch?: string;
  patch2?: string;
  /** Các bộ phận khác màu thân; bỏ trống = theo `base` / `light`. */
  earColor?: string;
  sock?: string;
  tail?: string;
  tip?: string;
  /** Mặt nạ sẫm quanh mũi (mèo Xiêm). */
  mask?: string;
  /** Hai má sáng (cáo, shiba). */
  cheeks?: string;
  /** Quầng quanh mắt (gấu trúc). */
  eyePatch?: string;
  /** Sọc sáng giữa trán. */
  blaze?: string;
  nose?: string;
  /** Nét mắt nhắm / mắt cười khi `line` chìm vào màu lông. */
  faceInk?: string;
  /** Nét miệng khi mõm quá tối. */
  mouthInk?: string;
}

const CREAM = "#fbf4e8", COCOA = "#54434a", PINK = "#f3b3a8", DARK_NOSE = "#33292c";

export const COATS = {
  // ── Mèo ──
  tamthe: {
    animal: "cat", name: { vi: "Tam thể", en: "Calico" }, base: CREAM, light: "#ffffff", line: COCOA, eye: "#7fb069", collar: "#d64550",
    ear: PINK, pattern: "calico", patch: "#e8924a", patch2: "#4a4048", tip: "#e8924a",
  },
  muop: {
    animal: "cat", name: { vi: "Mướp", en: "Tabby" }, base: "#a79c8e", light: "#efe8dc", line: "#3b3430", eye: "#e2b93b",
    collar: "#2f7f86", ear: "#e0a79a", pattern: "tabby", patch: "#5f564e", tip: "#5f564e",
  },
  muopvang: {
    animal: "cat", name: { vi: "Mướp vàng", en: "Orange tabby" }, base: "#f0a653", light: "#fff3df", line: "#6b3f22", eye: "#6fae7c",
    collar: "#3d7fc1", ear: "#f7c3a6", pattern: "tabby", patch: "#d57f2e", tip: "#d57f2e",
  },
  xam: {
    animal: "cat", name: { vi: "Xám khói", en: "Smoky gray" }, base: "#8794a6", light: "#a6b1c0", line: "#333c4a", eye: "#f0a63c",
    collar: "#e9c84a", ear: "#d3a4ab",
  },
  bosua: {
    animal: "cat", name: { vi: "Bò sữa", en: "Tuxedo" }, base: "#3c3a44", light: "#ffffff", line: "#1d1b22", eye: "#8fd0c1",
    collar: "#d64550", ear: "#c98d95", blaze: "#ffffff", tip: "#ffffff", faceInk: "#f3eef0",
  },
  mun: {
    animal: "cat", name: { vi: "Mun", en: "Black" }, base: "#2b2930", light: "#3a3741", line: "#131217", eye: "#9ad05c",
    collar: "#8a5bd1", ear: "#7d5a66", faceInk: "#d9d3e0", mouthInk: "#d9d3e0", nose: "#8d6470",
  },
  trang: {
    animal: "cat", name: { vi: "Trắng tuyết", en: "Snow white" }, base: "#ffffff", light: "#ffffff", line: "#6d6673", eye: "#69b3e7",
    collar: "#f08bab", ear: "#fbc6cc",
  },
  xiem: {
    animal: "cat", name: { vi: "Xiêm", en: "Siamese" }, base: "#f3e6d3", light: "#f8efe1", line: "#4d3a34", eye: "#5aa9e6",
    collar: "#c0476a", ear: "#9b7568", mask: "#6e5046", earColor: "#5f443b", sock: "#5f443b", tail: "#5f443b",
    nose: "#3a2a26", mouthInk: "#2b1d1a",
  },
  socola: {
    animal: "cat", name: { vi: "Sô-cô-la", en: "Chocolate" }, base: "#7a5342", light: "#a57c66", line: "#3a241b", eye: "#e8c24a",
    collar: "#f2e3c6", ear: "#c08d80",
  },
  dao: {
    animal: "cat", name: { vi: "Hồng đào", en: "Peach pink" }, base: "#f7b8c4", light: "#fff0f2", line: "#7d4557", eye: "#8a6fd1",
    collar: "#ffffff", ear: "#fbd9df", pattern: "tabby", patch: "#ea93a6", tip: "#ea93a6",
  },
  bacha: {
    animal: "cat", name: { vi: "Bạc hà", en: "Mint" }, base: "#a9dcc6", light: "#f0fbf5", line: "#356354", eye: "#f08a5d",
    collar: "#f6c945", ear: "#f6c6c0", pattern: "tabby", patch: "#79c0a3", tip: "#79c0a3",
  },
  oaihuong: {
    animal: "cat", name: { vi: "Oải hương", en: "Lavender" }, base: "#bfaee3", light: "#f3eefc", line: "#4f3f77", eye: "#f2c14e",
    collar: "#6fc3b2", ear: "#efc0d6", blaze: "#f3eefc", tip: "#f3eefc",
  },
  // ── Chó ──
  vang: {
    animal: "dog", name: { vi: "Chó vàng", en: "Golden dog" }, base: "#e9b872", light: "#fdf0da", line: "#6a4526", eye: "#6b4a34",
    collar: "#d64550", ear: "#c98f4c", earColor: "#c98f4c", nose: DARK_NOSE,
  },
  dom: {
    animal: "dog", name: { vi: "Đốm", en: "Spotted" }, base: "#fbfaf7", light: "#ffffff", line: "#3f3a40", eye: "#5b4030",
    collar: "#3d7fc1", ear: "#4a434a", earColor: "#4a434a", pattern: "spots", patch: "#4a434a", nose: DARK_NOSE,
  },
  beagle: {
    animal: "dog", name: { vi: "Beagle", en: "Beagle" }, base: "#c9834a", light: "#fffaf0", line: "#4c2f1e", eye: "#5b3b26",
    collar: "#f0b429", ear: "#8d5429", earColor: "#8d5429", blaze: "#fffaf0", tip: "#fffaf0", nose: DARK_NOSE,
  },
  shiba: {
    animal: "shiba", name: { vi: "Shiba vàng", en: "Golden shiba" }, base: "#e59a52", light: "#fff4e3", line: "#64391d", eye: "#4b3225",
    collar: "#3a9d8f", ear: "#fbe3c8", cheeks: "#fff4e3", tip: "#fff4e3", nose: DARK_NOSE,
  },
  shibaden: {
    animal: "shiba", name: { vi: "Shiba đen", en: "Black shiba" }, base: "#45404a", light: "#fff4e3", line: "#1f1c23", eye: "#7a5236",
    collar: "#d64550", ear: "#d9a27a", cheeks: "#e9b183", tip: "#fff4e3", nose: "#1c181d", faceInk: "#f3e6d8",
  },
  // ── Cáo ──
  cao: {
    animal: "fox", name: { vi: "Cáo lửa", en: "Red fox" }, base: "#ea7b3c", light: "#fff6ec", line: "#5c2d18", eye: "#e0b03a",
    collar: "#3b6ea8", ear: "#4a2b22", cheeks: "#fff6ec", sock: "#4a2b22", tip: "#fff6ec", nose: DARK_NOSE,
  },
  caotuyet: {
    animal: "fox", name: { vi: "Cáo tuyết", en: "Arctic fox" }, base: "#eef3f8", light: "#ffffff", line: "#5b6a7c", eye: "#58a4d6",
    collar: "#c0476a", ear: "#c9d6e4", cheeks: "#ffffff", tip: "#cddae7", nose: "#3a4350",
  },
  // ── Thỏ ──
  tho: {
    animal: "rabbit", name: { vi: "Thỏ trắng", en: "White rabbit" }, base: "#ffffff", light: "#ffffff", line: "#74646e", eye: "#c9566b",
    collar: "#f6a5b8", ear: "#fbc3cb",
  },
  thonau: {
    animal: "rabbit", name: { vi: "Thỏ nâu", en: "Brown rabbit" }, base: "#c49a76", light: "#fbeedd", line: "#5a3f2d", eye: "#5a3c2b",
    collar: "#6fae7c", ear: "#eebfae",
  },
  // ── Gấu trúc, hamster ──
  gautruc: {
    animal: "panda", name: { vi: "Gấu trúc", en: "Panda" }, base: "#fdfcf9", light: "#ffffff", line: "#332f36", eye: "#6b4a34",
    collar: "#5aa35a", ear: "#57505c", earColor: "#3a363e", sock: "#3a363e", eyePatch: "#3a363e", nose: DARK_NOSE,
  },
  gaudo: {
    animal: "panda", name: { vi: "Gấu nâu", en: "Brown bear" }, base: "#a87449", light: "#ecd3b0", line: "#4a2f1c", eye: "#4a3020",
    collar: "#d64550", ear: "#d9a987", nose: DARK_NOSE,
  },
  hamster: {
    animal: "hamster", name: { vi: "Hamster kem", en: "Cream hamster" }, base: "#f3c98b", light: "#fff9ee", line: "#74502e", eye: "#3f2c22",
    collar: "#7bb6d9", ear: "#f6b7a8", cheeks: "#fff9ee", blaze: "#fff9ee",
  },
  hamsterxam: {
    animal: "hamster", name: { vi: "Hamster xám", en: "Gray hamster" }, base: "#a9a7b3", light: "#ffffff", line: "#494552", eye: "#322c38",
    collar: "#f0a63c", ear: "#eab6b6", cheeks: "#ffffff",
  },
} as const satisfies Record<string, Coat>;

export type CoatId = keyof typeof COATS;
