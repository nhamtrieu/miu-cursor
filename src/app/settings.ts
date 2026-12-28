import { CLIPS, clip, type ClipInput } from "../engine/clips.ts";
import { ANIMALS, COATS, type AnimalId, type CoatId } from "../engine/coats.ts";
import { makePose } from "../engine/pose.ts";
import { drawCat } from "../engine/render.ts";
import { DEFAULTS, LANGUAGES, OPTIONAL_CLIPS, langOf, load, onChange, save, type Settings } from "./settings-store.ts";

let settings = load();
const lang = langOf(settings);
const tr = (vi: string, en: string) => (lang === "vi" ? vi : en);
document.documentElement.lang = lang;
if (lang === "en") {
  for (const el of document.querySelectorAll<HTMLElement>("[data-en]")) el.textContent = el.dataset["en"]!;
}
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
    title.textContent = ANIMALS[animal].name[lang];
    grid = document.createElement("div");
    grid.className = "coats";
    grid.role = "group";
    grid.ariaLabel = `${tr("Màu lông", "Coats")}: ${ANIMALS[animal].name[lang]}`;
    shelves.set(animal, grid);
    document.querySelector("#animals")!.append(title, grid);
  }
  return grid;
}

{
  const select = document.createElement("select");
  const names = { auto: tr("Theo máy", "System default"), vi: "Tiếng Việt", en: "English" };
  for (const id of LANGUAGES) select.add(new Option(names[id], id));
  select.value = settings.language;
  select.onchange = () => {
    set({ language: select.value as Settings["language"] });
    if (langOf(settings) !== lang) location.reload();
  };
  row("#language", tr("Ngôn ngữ", "Language")).append(select);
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
  button.append(canvas, coat.name[lang]);
  button.onclick = () => set({ coat: id as CoatId });
  refreshers.push(() => button.setAttribute("aria-pressed", String(settings.coat === id)));
  shelf(coat.animal).append(button);
}
slider("#cat", tr("Kích thước", "Size"), "scale", [0.6, 2, 0.05], percent);
slider("#cat", tr("Ngủ sau khi để yên", "Falls asleep after"), "sleepAfter", [5, 180, 5], (v) => `${v} ${tr("giây", "s")}`);
flag("#cat", tr("Viền trắng", "White outline"), "outline",
  tr("Giúp nhìn rõ trên nền tối", "Easier to see on dark backgrounds"));
flag("#cat", tr("Bóng đổ", "Shadow"), "shadow");
flag("#cat", tr("Cuộn len", "Ball of yarn"), "yarn",
  tr("Cầm ném được, con vật chạy ngang thì đá", "Pick it up and throw it; your pet kicks it when running past"));
flag("#cat", tr("Ẩn khi có cửa sổ toàn màn hình", "Hide when a window is full screen"), "hideOnFullscreen",
  tr("Phim, game, trình chiếu", "Movies, games, presentations"));

flag("#pointer", tr("Thay con trỏ bằng dấu chân", "Replace the pointer with a paw"), "replacePointer", tr(
  "Chấm trắng ở giữa là điểm click. Khi sửa chữ hoặc co giãn cửa sổ, con trỏ thật tự hiện lại.",
  "The white dot in the middle is where you click. The real pointer returns over text and when resizing windows.",
));
slider("#pointer", tr("Cỡ dấu chân", "Paw size"), "pawSize", [14, 44, 1], (v) => `${v} px`);
{
  const input = field(row("#pointer", tr("Màu dấu chân", "Paw color")), "color");
  input.oninput = () => set({ pawColor: input.value });
  refreshers.push(() => { input.value = settings.pawColor; });
}

flag("#sound", tr("Bật âm thanh", "Play sounds"), "sound");
slider("#sound", tr("Âm lượng", "Volume"), "volume", [0, 1, 0.05], percent);

for (const name of OPTIONAL_CLIPS) {
  toggle("#clips", CLIPS[name].label[lang], () => !settings.disabled.includes(name), (on) =>
    set({ disabled: on ? settings.disabled.filter((other) => other !== name) : [...settings.disabled, name] }));
}

document.querySelector<HTMLButtonElement>("#reset")!.onclick = () => set({ ...DEFAULTS, language: settings.language });
refresh();
void onChange((next) => {
  settings = next;
  refresh();
});
if (navigator.userAgent.includes("Macintosh")) {
  document.querySelector("#hotkey")!.textContent = tr("⌃⌥M: bật / tạm dừng", "⌃⌥M: show / pause");
}
