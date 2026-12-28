import { emit, listen } from "@tauri-apps/api/event";
import { CLIPS, type ClipName } from "../engine/clips.ts";
import { COATS, type CoatId } from "../engine/coats.ts";
import { clamp } from "../engine/pose.ts";
import type { Lang } from "../engine/text.ts";

export const LANGUAGES = ["auto", "vi", "en"] as const;

export interface Settings {
  /** "auto" = theo ngôn ngữ của máy. */
  language: (typeof LANGUAGES)[number];
  paused: boolean;
  coat: CoatId;
  scale: number;
  outline: boolean;
  shadow: boolean;
  replacePointer: boolean;
  pawColor: string;
  pawSize: number;
  yarn: boolean;
  sound: boolean;
  volume: number;
  sleepAfter: number;
  hideOnFullscreen: boolean;
  disabled: ClipName[];
}

export const DEFAULTS: Settings = {
  language: "auto",
  paused: false, coat: "tamthe", scale: 1, outline: true, shadow: true, replacePointer: true,
  pawColor: "#d64550", pawSize: 22, yarn: true, sound: true, volume: 0.35, sleepAfter: 30,
  hideOnFullscreen: true, disabled: [],
};

/** Hành động người dùng tắt được; đi, đứng, ngồi là nền nên luôn có. */
export const OPTIONAL_CLIPS = [
  "swatLeft", "swatRight", "pounce", "roll", "hold", "stalk", "type", "load", "refuse", "purr", "dizzy", "meow",
  "groom", "sleep",
] as const satisfies readonly ClipName[];

const KEY = "settings";

/** Dữ liệu lưu có thể cũ hoặc hỏng, nên trường nào sai kiểu thì quay về mặc định. */
export function sanitize(raw: unknown): Settings {
  const out: Settings = { ...DEFAULTS };
  if (typeof raw !== "object" || raw === null) return out;
  const src = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if (typeof src[key] === typeof DEFAULTS[key]) Object.assign(out, { [key]: src[key] });
  }
  // Bản trước 0.3 chỉ có tiếng Việt: ai đang dùng thì giữ nguyên
  if (!("language" in src)) out.language = "vi";
  if (!LANGUAGES.includes(out.language)) out.language = "auto";
  if (!(out.coat in COATS)) out.coat = DEFAULTS.coat;
  if (!/^#[0-9a-f]{6}$/i.test(out.pawColor)) out.pawColor = DEFAULTS.pawColor;
  out.scale = clamp(out.scale || 1, 0.6, 2);
  out.pawSize = clamp(out.pawSize || 22, 14, 44);
  out.volume = clamp(out.volume || 0, 0, 1);
  out.sleepAfter = clamp(out.sleepAfter || 30, 5, 600);
  out.disabled = Array.isArray(out.disabled) ? out.disabled.filter((name) => name in CLIPS) : [];
  return out;
}

export function langOf({ language }: Settings): Lang {
  if (language !== "auto") return language;
  return navigator.language.toLowerCase().startsWith("vi") ? "vi" : "en";
}

export function load(): Settings {
  try {
    return sanitize(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return { ...DEFAULTS };
  }
}

export function save(settings: Settings) {
  localStorage.setItem(KEY, JSON.stringify(settings));
  void emit("settings", settings);
}

export const onChange = (apply: (settings: Settings) => void) =>
  listen<unknown>("settings", (event) => apply(sanitize(event.payload)));
