/** Cửa sổ mèo trên desktop: nối engine với phần native. */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Brain } from "../engine/brain.ts";
import { ANIMALS, COATS } from "../engine/coats.ts";
import type { InputState } from "../engine/input.ts";
import { drawPaw, drawYarn } from "../engine/props.ts";
import { drawCat } from "../engine/render.ts";
import { Sounds } from "../engine/sounds.ts";
import type { Lang } from "../engine/text.ts";
import { Yarn, type Rect } from "../engine/yarn.ts";
import { langOf, load, onChange, save, type Settings } from "./settings-store.ts";

/** Kích thước cửa sổ (px CSS) và chỗ con vật đứng trong đó. Khớp với CAT_WINDOW ở main.rs. */
const WINDOW = { w: 440, h: 400, footX: 220, footY: 290 };
const YARN_RADIUS = 23;
const MAC = navigator.userAgent.includes("Macintosh");

// Mở app là để thấy mèo, nên không nhớ trạng thái tạm dừng của lần trước
let settings: Settings = { ...load(), paused: false };
const canvas = document.querySelector<HTMLCanvasElement>("#cat")!;
const ctx = canvas.getContext("2d")!;

/** Số pixel hình trên mỗi px CSS. Đổi khi sang màn hình có tỉ lệ phóng khác. */
let density = 1;
/** Số đơn vị toạ độ chuột trên mỗi px CSS: macOS đo bằng point, nơi khác đo bằng pixel thật. */
let unit = 1;
function fitScreen() {
  density = devicePixelRatio;
  unit = MAC ? 1 : density;
  canvas.width = Math.round(WINDOW.w * density);
  canvas.height = Math.round(WINDOW.h * density);
}

const sounds = new Sounds();
const brain = new Brain({ scale: 1, sleepAfter: 30, disabled: new Set() });
brain.onEvent = (event) => sounds.play(event);
let fullscreen = false;
let screens: Rect[] = [];

type Artist = (ctx: CanvasRenderingContext2D) => void;
/** Vẽ một hình rồi gửi sang cửa sổ native tương ứng. Kích thước tính theo đơn vị toạ độ chuột. */
async function sendPicture(id: string, w: number, h: number, hotX: number, hotY: number, hit: number, draw: Artist) {
  const scale = density / unit;
  const px = (value: number) => Math.round(value * scale);
  const c = new OffscreenCanvas(px(w), px(h)).getContext("2d", { willReadFrequently: true })!;
  c.translate(px(hotX), px(hotY));
  c.scale(scale, scale);
  draw(c as unknown as CanvasRenderingContext2D);
  const { data } = c.getImageData(0, 0, px(w), px(h));
  const picture = JSON.stringify({ w: px(w), h: px(h), hotX: px(hotX), hotY: px(hotY), hit: px(hit), scale });
  await invoke("set_picture", new Uint8Array(data.buffer), { headers: { "x-id": id, "x-picture": picture } });
}

const active = () => !settings.paused && !(fullscreen && settings.hideOnFullscreen);
const syncMode = () => invoke("set_mode", { mode: { active: active(), replace: settings.replacePointer } });

let lang: Lang | null = null;
async function apply(next: Settings) {
  settings = next;
  if (lang !== langOf(settings)) {
    lang = langOf(settings);
    await invoke("set_language", { lang });
  }
  sounds.enabled = settings.sound;
  sounds.volume = settings.volume;
  sounds.voice = ANIMALS[COATS[settings.coat].animal].voice;
  brain.options = { scale: settings.scale * unit, sleepAfter: settings.sleepAfter, disabled: new Set(settings.disabled) };
  if (!settings.yarn) brain.yarn = null;
  else if (!brain.yarn && screens.length) {
    const s = screens[0]!;
    brain.yarn = new Yarn(s.x + s.w * 0.8, s.y + s.h * 0.8, YARN_RADIUS * unit);
  }
  if (brain.yarn) brain.yarn.radius = YARN_RADIUS * unit;
  yarnDrawn = NaN;
  const size = settings.pawSize * unit;
  const box = Math.ceil(size * 1.5), mid = Math.round(box * 0.6);
  for (const pressed of [false, true]) {
    await sendPicture(pressed ? "paw-down" : "paw", box, box, box >> 1, mid, 0, (c) =>
      drawPaw(c, size, settings.pawColor, pressed));
  }
  await syncMode();
}

let yarnDrawn = NaN;
let yarnPlace = "";
async function showYarn() {
  const { yarn } = brain;
  const visible = active() && yarn !== null;
  if (yarn && visible && !(Math.abs(yarn.angle - yarnDrawn) < 0.02)) {
    yarnDrawn = yarn.angle;
    const r = yarn.radius;
    await sendPicture("yarn", r * 4, r * 3, Math.round(r * 1.3), Math.round(r * 1.3), r, (c) =>
      drawYarn(c, r, yarn.angle));
  }
  const x = Math.round(yarn?.x ?? 0), y = Math.round(yarn?.y ?? 0);
  const place = `${x},${y},${visible}`;
  if (place === yarnPlace) return;
  yarnPlace = place;
  await invoke("move_yarn", { x, y, visible });
}

async function lookAround() {
  const now = await invoke<{ screens: Rect[]; fullscreen: boolean }>("surroundings");
  screens = brain.screens = now.screens;
  if (now.fullscreen !== fullscreen) {
    fullscreen = now.fullscreen;
    await syncMode();
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Trình duyệt ngừng vẽ khi tưởng cửa sổ bị che, nên không chờ khung hình quá lâu. */
const nextFrame = () => Promise.race([new Promise((done) => requestAnimationFrame(done)), sleep(100)]);

async function loop() {
  let last = performance.now();
  let origin = { x: -2000, y: -2000 };
  let input: InputState | null = null;
  for (;;) {
    await (!active() ? sleep(400) : brain.pause ? sleep(brain.pause) : nextFrame());
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    if (devicePixelRatio !== density) {
      fitScreen();
      await apply(settings);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (active() && input) {
      brain.update(input, dt);
      // Cửa sổ chỉ nhảy theo px nguyên, phần lẻ bù trong canvas để mèo không bị rung
      origin = {
        x: Math.floor(brain.x) - Math.round(WINDOW.footX * unit),
        y: Math.floor(brain.y) - Math.round(WINDOW.footY * unit),
      };
      ctx.scale(density / unit, density / unit);
      ctx.translate(brain.x - origin.x, brain.y - origin.y);
      ctx.scale(settings.scale * unit, settings.scale * unit);
      drawCat(ctx, brain.pose, {
        coat: COATS[settings.coat], yaw: brain.yaw, time: now / 1000, outline: settings.outline, shadow: settings.shadow,
        lang: langOf(settings),
      });
    }
    await showYarn();
    input = await invoke<InputState>("frame", { x: origin.x, y: origin.y });
  }
}

const actions: Record<string, () => void> = {
  pause: () => save({ ...settings, paused: !settings.paused }),
  mute: () => save({ ...settings, sound: !settings.sound }),
  yarn: () => {
    if (!settings.yarn) save({ ...settings, yarn: true });
    if (brain.yarn) {
      brain.yarn.x = brain.x + 90 * unit;
      brain.yarn.y = brain.y;
    }
  },
};

fitScreen();
await lookAround();
save(settings);
await apply(settings);
await onChange((next) => void apply(next));
await listen<string>("menu", (event) => actions[event.payload]?.());
setInterval(() => void lookAround(), 1500);
void loop();
