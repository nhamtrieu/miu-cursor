import { CLIPS, clip, type ClipInput } from "../engine/clips.ts";
import { ANIMALS, COATS, type AnimalId, type CoatId } from "../engine/coats.ts";
import { makePose } from "../engine/pose.ts";
import { drawCat } from "../engine/render.ts";
import { DEFAULTS, OPTIONAL_CLIPS, load, onChange, save, type Settings } from "./settings-store.ts";

let settings = load();
/** Mỗi ô điều khiển đăng ký một hàm để tự cập nhật khi cài đặt đổi từ nơi khác (khay hệ thống). */
const refreshers: (() => void)[] = [];
const refresh = () => refreshers.forEach((run) => run());

function set(patch: Partial<Settings>) {
  settings = { ...settings, ...patch };
  save(settings);
  refresh();
}

type KeysOf<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings];

function row(parent: string, title: string, hint = "") {
  const label = document.createElement("label");
  label.className = "row";
  const text = document.createElement("span");
  text.textContent = title;
  if (hint) {
    const small = document.createElement("small");
    small.textContent = hint;
    text.append(small);
  }
  label.append(text);
  document.querySelector(parent)!.append(label);
  return label;
}

function field(label: HTMLElement, type: string) {
  const input = document.createElement("input");
  input.type = type;
  label.append(input);
  return input;
}

function toggle(parent: string, title: string, get: () => boolean, put: (on: boolean) => void, hint = "") {
  const input = field(row(parent, title, hint), "checkbox");
  input.onchange = () => put(input.checked);
  refreshers.push(() => { input.checked = get(); });
}
const flag = (parent: string, title: string, key: KeysOf<boolean>, hint = "") =>
  toggle(parent, title, () => settings[key], (on) => set({ [key]: on }), hint);

function slider(
  parent: string, title: string, key: KeysOf<number>, [min, max, step]: [number, number, number],
  show: (value: number) => string,
) {
  const label = row(parent, title);
  const input = field(label, "range");
  Object.assign(input, { min: String(min), max: String(max), step: String(step) });
  const output = document.createElement("output");
  label.append(output);
  input.oninput = () => set({ [key]: Number(input.value) });
  refreshers.push(() => {
    input.value = String(settings[key]);
    output.textContent = show(settings[key]);
  });
}

const STILL: ClipInput = { t: 0, gait: 0, run: 0, tumble: 0, tuck: 0, rollSide: 1, swing: 0, tap: 0, tapSide: 1 };
const percent = (value: number) => `${Math.round(value * 100)}%`;

const shelves = new Map<AnimalId, HTMLElement>();
function shelf(animal: AnimalId) {
  let grid = shelves.get(animal);
  if (!grid) {
    const title = document.createElement("h2");
    title.textContent = ANIMALS[animal].name;
    grid = document.createElement("div");
    grid.className = "coats";
    grid.role = "group";
    grid.ariaLabel = `Màu lông ${ANIMALS[animal].name}`;
    shelves.set(animal, grid);
    document.querySelector("#animals")!.append(title, grid);
  }
  return grid;
}

for (const [id, coat] of Object.entries(COATS)) {
  const button = document.createElement("button");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 220;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(108, 186);
  // Chừa chỗ cho đôi tai dài
  const zoom = coat.animal === "rabbit" ? 2 : 2.6;
  ctx.scale(zoom, zoom);
  drawCat(ctx, makePose(clip("sit").pose(STILL)), { coat, yaw: -0.5, time: 0 });
  button.append(canvas, coat.name);
  button.onclick = () => set({ coat: id as CoatId });
  refreshers.push(() => button.setAttribute("aria-pressed", String(settings.coat === id)));
  shelf(coat.animal).append(button);
}
slider("#cat", "Kích thước", "scale", [0.6, 2, 0.05], percent);
slider("#cat", "Ngủ sau khi để yên", "sleepAfter", [5, 180, 5], (v) => `${v} giây`);
flag("#cat", "Viền trắng", "outline", "Giúp nhìn rõ trên nền tối");
flag("#cat", "Bóng đổ", "shadow");
flag("#cat", "Cuộn len", "yarn", "Cầm ném được, con vật chạy ngang thì đá");
flag("#cat", "Ẩn khi có cửa sổ toàn màn hình", "hideOnFullscreen", "Phim, game, trình chiếu");

flag("#pointer", "Thay con trỏ bằng dấu chân", "replacePointer",
  "Chấm trắng ở giữa là điểm click. Khi sửa chữ hoặc co giãn cửa sổ, con trỏ thật tự hiện lại.");
slider("#pointer", "Cỡ dấu chân", "pawSize", [14, 44, 1], (v) => `${v} px`);
{
  const input = field(row("#pointer", "Màu dấu chân"), "color");
  input.oninput = () => set({ pawColor: input.value });
  refreshers.push(() => { input.value = settings.pawColor; });
}

flag("#sound", "Bật âm thanh", "sound");
slider("#sound", "Âm lượng", "volume", [0, 1, 0.05], percent);

for (const name of OPTIONAL_CLIPS) {
  toggle("#clips", CLIPS[name].label, () => !settings.disabled.includes(name), (on) =>
    set({ disabled: on ? settings.disabled.filter((other) => other !== name) : [...settings.disabled, name] }));
}

document.querySelector<HTMLButtonElement>("#reset")!.onclick = () => set({ ...DEFAULTS });
refresh();
void onChange((next) => {
  settings = next;
  refresh();
});
if (navigator.userAgent.includes("Macintosh")) {
  document.querySelector("#hotkey")!.textContent = "⌃⌥M: bật / tạm dừng";
}
