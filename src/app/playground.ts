/** Trang thử trong trình duyệt: cùng engine với bản desktop, chỉ khác nguồn đầu vào. */
import { Brain } from "../engine/brain.ts";
import { CLIPS, clip, type ClipName } from "../engine/clips.ts";
import { COATS, type CoatId } from "../engine/coats.ts";
import { emptyInput, type CursorKind } from "../engine/input.ts";
import { makePose } from "../engine/pose.ts";
import { drawYarn } from "../engine/props.ts";
import { drawCat } from "../engine/render.ts";
import { Sounds } from "../engine/sounds.ts";
import { Yarn } from "../engine/yarn.ts";

const SCALE = 1.2;
const query = new URLSearchParams(location.search);
const stage = document.querySelector<HTMLCanvasElement>("#stage")!;
const sheet = document.querySelector<HTMLElement>("#sheet")!;
const coatPicker = document.querySelector<HTMLSelectElement>("#coat")!;
for (const [id, coat] of Object.entries(COATS)) coatPicker.add(new Option(coat.name.vi, id));
coatPicker.value = query.get("coat") ?? "tamthe";
const coat = () => COATS[coatPicker.value as CoatId];

const input = { ...emptyInput(), x: innerWidth / 2, y: innerHeight * 0.7 };
const kindOf = (el: Element | null): CursorKind => {
  const forced = el?.closest<HTMLElement>("[data-kind]")?.dataset["kind"];
  if (forced) return forced as CursorKind;
  if (el?.closest("input")) return "text";
  return el?.closest("a,button,select") ? "link" : "default";
};
addEventListener("pointermove", (e) => {
  input.x = e.clientX;
  input.y = e.clientY;
  input.kind = kindOf(e.target as Element);
});
const buttons = (e: PointerEvent) => { input.buttons = (e.buttons & 1) | (e.buttons & 2 ? 4 : 0) | (e.buttons & 4 ? 2 : 0); };
addEventListener("mousedown", (e) => { input[(["left", "middle", "right"] as const)[e.button] ?? "left"]++; });
addEventListener("pointerdown", buttons);
addEventListener("pointerup", buttons);
addEventListener("contextmenu", (e) => e.preventDefault());
addEventListener("wheel", (e) => { input.scroll += Math.sign(e.deltaY); }, { passive: true });
addEventListener("keydown", () => { input.keys++; });

const sounds = new Sounds();
const brain = new Brain({ scale: SCALE, sleepAfter: 25, disabled: new Set() });
brain.yarn = new Yarn(innerWidth * 0.8, innerHeight * 0.75, 24);
brain.onEvent = (event) => sounds.play(event);

const cells = (Object.keys(CLIPS) as ClipName[]).map((name) => {
  const figure = document.createElement("figure");
  const canvas = document.createElement("canvas");
  canvas.width = 300;
  canvas.height = 280;
  const caption = document.createElement("figcaption");
  caption.textContent = clip(name).label.vi;
  figure.append(canvas, caption);
  figure.onclick = () => brain.play(name);
  sheet.append(figure);
  return { name, ctx: canvas.getContext("2d")! };
});

/** ?yaw=… khoá hướng, ?t=… dừng hình: để soi từng tư thế. */
const fixedYaw = query.has("yaw") ? Number(query.get("yaw")) : null;
const fixedTime = query.has("t") ? Number(query.get("t")) : null;

const ctx = stage.getContext("2d")!;
let last = performance.now();
function frame(now: number) {
  const dt = (now - last) / 1000;
  last = now;
  const time = fixedTime ?? now / 1000;
  for (const cell of cells) {
    const { duration } = clip(cell.name);
    const pose = makePose(clip(cell.name).pose({
      t: duration ? time % (duration + 0.5) : time, gait: time * 10, run: Math.sin(time * 0.5) > 0 ? 1 : 0,
      tumble: time * 9.7, tuck: 1, rollSide: 1, swing: Math.sin(time * 3) * 0.5, tap: 1 - ((time * 5) % 1), tapSide: (time * 5) % 2 < 1 ? 1 : -1,
    }));
    cell.ctx.setTransform(1, 0, 0, 1, 0, 0);
    cell.ctx.clearRect(0, 0, 300, 280);
    cell.ctx.setTransform(2.6, 0, 0, 2.6, 150, 220);
    drawCat(cell.ctx, pose, { coat: coat(), yaw: fixedYaw ?? (cell.name === "walk" ? time * 0.8 : cell.name === "roll" ? -1.35 : -0.5), time });
  }

  const dpr = devicePixelRatio;
  if (stage.width !== innerWidth * dpr || stage.height !== innerHeight * dpr) {
    stage.width = innerWidth * dpr;
    stage.height = innerHeight * dpr;
  }
  brain.screens = [{ x: 0, y: 0, w: innerWidth, h: innerHeight }];
  brain.update(input, dt);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  const yarn = brain.yarn!;
  ctx.save();
  ctx.translate(yarn.x, yarn.y);
  drawYarn(ctx, yarn.radius, yarn.angle);
  ctx.restore();
  ctx.translate(brain.x, brain.y);
  ctx.scale(SCALE, SCALE);
  drawCat(ctx, brain.pose, { coat: coat(), yaw: brain.yaw, time: now / 1000 });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
