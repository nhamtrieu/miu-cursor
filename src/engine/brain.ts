import { clip, type ClipName } from "./clips.ts";
import type { InputState } from "./input.ts";
import { TAU, blendPose, clamp, damp, makePose, smooth, wrapAngle, type Pose } from "./pose.ts";
import { ShakeDetector } from "./shake.ts";
import { Yarn, type Rect } from "./yarn.ts";

export type CatEvent = "swat" | "pounce" | "meow" | "purr" | "dizzy" | "thud" | "kick" | "tap" | "yawn" | "wake";

export interface BrainOptions {
  scale: number;
  sleepAfter: number; // giây
  /** Các hành động người dùng đã tắt. */
  disabled: ReadonlySet<ClipName>;
}

const FOLLOW_START = 58;
const FOLLOW_STOP = 5;
const MAX_SPEED = 5200;
const DRAG_START = 14;
const ROLL_SPEED = TAU / 0.62; // rad/s
const SCROLL_GAP = 0.25; // giây không cuộn thì coi như đã ngừng
const REST_YAW = -0.5;

/**
 * Quyết định mèo đứng đâu và đang làm gì. Không biết gì về DOM hay Tauri: mỗi khung hình nhận
 * InputState, trả ra vị trí + tư thế, nên chạy được cả trên desktop, trang thử và trong test.
 */
export class Brain {
  x = 0;
  y = 0;
  yaw = REST_YAW;
  pose: Pose = makePose();
  clipName: ClipName = "idle";
  options: BrainOptions;
  yarn: Yarn | null = null;
  screens: readonly Rect[] = [];
  onEvent: (event: CatEvent) => void = () => {};

  private time = 0;
  private clipAt = 0;
  private prev: InputState | null = null;
  private shake = new ShakeDetector();
  private walking = false;
  private speed = 0;
  private gait = 0;
  private tumble = 0;
  private tuck = 0;
  /** Lộn về bên nào: 1 = trái (cuộn xuống), -1 = phải (cuộn lên), 0 = không lộn. */
  private rollDir: 1 | -1 | 0 = 0;
  private rollSide: 1 | -1 = 1;
  private lastScroll = -9;
  private lastKey = -9;
  private lastActive = 0;
  private stillSince = 0;
  private tap = 0;
  private tapSide: 1 | -1 = 1;
  private swing = 0;
  private pressAt: { x: number; y: number } | null = null;
  private dragging = false;
  private clicks: number[] = [];
  private blinkAt = 2;
  private nextGroom = 9;
  private thudded = false;
  private kickedAt = -9;

  constructor(options: BrainOptions) {
    this.options = options;
  }

  get asleep() {
    return this.clipName === "sleep";
  }

  /** Số mili giây nên chờ tới khung hình sau: 0 = vẽ hết tốc độ, càng ít chuyển động càng chờ lâu. */
  get pause() {
    const still = !(this.yarn && (this.yarn.held || this.yarn.speed > 0)) && this.time - this.lastActive > 1;
    if (!still || this.clipTime < 2) return 0;
    if (this.asleep) return 90;
    return this.clipName === "sit" || this.clipName === "stalk" ? 33 : 0;
  }

  /** Cho chạy một hành động ngay, dùng cho trang thử. */
  play(name: ClipName) {
    this.lastActive = this.time;
    this.start(name, true);
  }

  update(input: InputState, dt: number) {
    dt = clamp(dt, 0.001, 0.1);
    this.time += dt;
    const prev = this.prev ?? { ...input };
    if (!this.prev) {
      const home = this.home(input);
      this.x = home.x;
      this.y = home.y;
      this.lastActive = this.time;
    }
    this.prev = { ...input };

    const dx = input.x - prev.x, dy = input.y - prev.y;
    const moved = dx !== 0 || dy !== 0;
    const left = input.left - prev.left, middle = input.middle - prev.middle, right = input.right - prev.right;
    const scroll = input.scroll - prev.scroll, keys = input.keys - prev.keys;

    if (moved || left || middle || right || scroll || keys || input.buttons) this.wake();
    if (moved) this.stillSince = this.time;

    this.updateYarn(input, prev, dt);
    this.updateDrag(input, dx, dt);
    if (left || middle || right) this.click(left > 0, middle > 0);
    if (scroll) {
      this.lastScroll = this.time;
      if (this.allowed("roll")) this.rollDir = this.rollSide = scroll > 0 ? 1 : -1;
    }
    if (keys) {
      this.lastKey = this.time;
      this.tap = 1;
      this.tapSide = this.tapSide > 0 ? -1 : 1;
      if (this.clipName === "type") this.onEvent("tap");
    }
    this.tap *= 1 - damp(14, dt);

    const shaken = this.shake.update(input.x, input.y, this.time);
    if (shaken && this.clipName !== "dizzy") {
      const name = shaken === "hard" ? "dizzy" : "purr";
      if (this.allowed(name)) {
        this.start(name, true);
        this.onEvent(name);
      }
    }

    this.updateRoll(dt);
    this.follow(input, dt);
    this.choose(input);
    this.animate(input, dt);
  }

  private allowed(name: ClipName) {
    return !this.options.disabled.has(name);
  }

  private start(name: ClipName, restart = false) {
    if (this.clipName === name && !restart) return;
    this.clipName = name;
    this.clipAt = this.time;
    this.thudded = false;
  }

  private get clipTime() {
    return this.time - this.clipAt;
  }

  /** Hành động chạy-một-lần còn đang dở? */
  private get busy() {
    const { duration } = clip(this.clipName);
    return duration !== undefined && this.clipTime < duration;
  }

  private wake() {
    if (this.asleep && this.clipTime > 1.5) {
      this.start("stretch", true);
      this.onEvent("wake");
    }
    this.lastActive = this.time;
  }

  private click(left: boolean, middle: boolean) {
    if (this.clipName === "dizzy" && this.busy) return;
    this.clicks = [...this.clicks.filter((at) => this.time - at < 1.1), this.time];
    if (this.clicks.length >= 5 && this.allowed("meow")) {
      this.clicks = [];
      this.start("meow", true);
      this.onEvent("meow");
      return;
    }
    const name = middle ? "pounce" : left ? "swatLeft" : "swatRight";
    if (!this.allowed(name)) return;
    this.start(name, true);
    this.onEvent(middle ? "pounce" : "swat");
  }

  private updateDrag(input: InputState, dx: number, dt: number) {
    if (!input.buttons) {
      this.pressAt = null;
      this.dragging = false;
    } else {
      this.pressAt ??= { x: input.x, y: input.y };
      if (Math.hypot(input.x - this.pressAt.x, input.y - this.pressAt.y) > DRAG_START) this.dragging = true;
    }
    this.swing += (clamp((-dx / dt) * 0.0007, -0.8, 0.8) - this.swing) * damp(9, dt);
  }

  /** Lộn nhào khi đang cuộn. Ngừng cuộn thì lăn nốt cho trọn vòng rồi bật dậy. */
  private updateRoll(dt: number) {
    if (!this.rollDir) return;
    const stopping = this.time - this.lastScroll > SCROLL_GAP;
    // Lấy đà xong mới lộn; qua ba phần tư vòng cuối thì bắt đầu duỗi người ra
    const opening = stopping && this.tumble > TAU * 0.75;
    this.tuck = clamp(this.tuck + (opening ? -dt / 0.2 : dt / 0.16), opening ? 0.25 : 0, 1);
    // Chậm lúc chân chạm đất, nhanh lúc lộn qua đầu: có sức nặng hơn là quay đều
    this.tumble += ROLL_SPEED * (1 - 0.4 * Math.cos(this.tumble)) * smooth(this.tuck * 1.6) * dt;
    if (this.tumble < TAU) return;
    if (!stopping) this.tumble -= TAU;
    else {
      this.tumble = this.tuck = 0;
      this.rollDir = 0;
    }
  }

  private updateYarn(input: InputState, prev: InputState, dt: number) {
    const { yarn } = this;
    if (!yarn) return;
    if (input.left > prev.left && yarn.hit(input.x, input.y)) yarn.grab(input.x, input.y);
    if (!(input.buttons & 1)) yarn.release();
    yarn.update(dt, input, this.screens);
    if (!yarn.held) yarn.rescue(this.screens);
    const gapX = yarn.x - this.x, gapY = yarn.y - (this.y - 8 * this.options.scale);
    const reach = yarn.radius + 13 * this.options.scale;
    if (!yarn.held && this.speed > 60 && Math.hypot(gapX, gapY) < reach && this.time - this.kickedAt > 0.35) {
      this.kickedAt = this.time;
      yarn.kick(gapX, gapY, clamp(this.speed * 0.9, 260, 1500));
      this.onEvent("kick");
    }
  }

  /** Chỗ mèo muốn đứng: chếch dưới bên phải để không che thứ đang được trỏ vào. */
  private home(input: InputState) {
    const s = this.options.scale;
    return this.holding ? { x: input.x + 1 * s, y: input.y + 47 * s } : { x: input.x + 30 * s, y: input.y + 44 * s };
  }

  private get holding() {
    return this.dragging && this.allowed("hold") && !(this.clipName === "dizzy" && this.busy);
  }

  private follow(input: InputState, dt: number) {
    const s = this.options.scale;
    const home = this.home(input);
    const dx = home.x - this.x, dy = home.y - this.y, dist = Math.hypot(dx, dy);

    if (this.holding) {
      const k = damp(22, dt);
      this.x += dx * k;
      this.y += dy * k;
      this.speed = 0;
      this.walking = false;
      return;
    }
    const stuck = (this.clipName === "dizzy" || this.clipName === "stretch") && this.busy;
    if (stuck || (!this.walking && dist < FOLLOW_START * s)) {
      this.speed = 0;
      this.walking = false;
      return;
    }
    this.walking = true;
    const want = clamp(dist * 8, 70 * s, MAX_SPEED);
    this.speed += (want - this.speed) * damp(16, dt);
    const step = Math.min(this.speed * dt, dist);
    if (dist > 0.01) {
      this.x += (dx / dist) * step;
      this.y += (dy / dist) * step;
    }
    if (dist - step < FOLLOW_STOP * s) {
      this.walking = false;
      this.speed = 0;
      return;
    }
    // Chân nhanh dần theo tốc độ nhưng có trần, để không bị nhoè
    this.gait = (this.gait + clamp((step * Math.PI) / (15 * s), 0, 24 * dt)) % (TAU * 2);
    if (dist > 8 * s) this.yaw += wrapAngle(Math.atan2(dx, dy * 1.3) - this.yaw) * damp(15, dt);
  }

  private choose(input: InputState) {
    if (this.clipName === "dizzy" && this.busy) {
      if (!this.thudded && this.clipTime > 1.2) {
        this.thudded = true;
        this.onEvent("thud");
      }
      return;
    }
    if (this.holding) return this.start("hold");
    if (this.rollDir) return this.start("roll");
    if (this.walking) {
      // Đang chạy mà click thì vẫn cho vung chân xong
      const swatting = this.busy && ["swatLeft", "swatRight", "pounce"].includes(this.clipName);
      return swatting ? undefined : this.start("walk");
    }
    if (this.busy) return;

    if (input.kind === "busy" && this.allowed("load")) return this.start("load");
    if (this.time - this.lastKey < 1.4 && this.allowed("type")) return this.start("type");
    if (input.kind === "no" && this.allowed("refuse")) return this.start("refuse");
    if (input.kind === "link" && this.time - this.stillSince < 7 && this.allowed("stalk")) return this.start("stalk");

    const calm = this.time - this.lastActive;
    if (this.allowed("sleep") && calm > this.options.sleepAfter) {
      if (this.asleep || this.clipName === "yawn") return this.start("sleep");
      this.onEvent("yawn");
      return this.start("yawn");
    }
    if (calm > this.nextGroom && this.allowed("groom")) {
      this.nextGroom = calm + 9 + Math.random() * 8;
      return this.start("groom");
    }
    if (calm < 1) this.nextGroom = 7 + Math.random() * 6;
    this.start(this.time - this.stillSince > 2.5 ? "sit" : "idle");
  }

  private animate(input: InputState, dt: number) {
    const s = this.options.scale;
    const current = clip(this.clipName);
    const target = makePose(current.pose({
      t: this.clipTime, gait: this.gait, run: clamp((this.speed / s - 220) / 700, 0, 1), tumble: this.tumble, tuck: this.tuck, rollSide: this.rollSide,
      swing: this.swing, tap: this.tap, tapSide: this.tapSide,
    }));

    // Quay ngang hông để thấy trọn động tác
    if (this.clipName === "roll") this.yaw += wrapAngle(-1.35 * this.rollDir - this.yaw) * damp(20, dt);
    else if (this.clipName === "hold") this.yaw += wrapAngle(0.15 - this.yaw) * damp(10, dt);
    else if (!this.walking) {
      const facing = this.clipName.startsWith("swat") || this.clipName === "pounce" ? -0.85 : REST_YAW;
      this.yaw += wrapAngle(facing - this.yaw) * damp(9, dt);
    }

    if (!current.ownsHead) {
      // Nhìn theo con trỏ, hoặc cuộn len nếu nó đang lăn gần đó
      const toy = this.yarn && this.yarn.speed > 40 && Math.hypot(this.yarn.x - this.x, this.yarn.y - this.y) < 420 * s;
      const at = toy ? this.yarn! : input;
      const gx = at.x - this.x, gy = at.y - (this.y - 38 * s);
      const near = Math.hypot(gx, gy);
      const aim = Math.atan2(gx, 45 * s + Math.max(0, gy));
      const calm = this.walking ? 0.35 : 1;
      target.headYaw += clamp(wrapAngle(aim - this.yaw), -0.75, 0.75) * calm;
      target.headPitch += clamp(-gy / (near + 60 * s), -0.3, 0.4) * calm;
      target.lookX = clamp(gx / (40 * s), -1, 1);
      target.lookY = clamp(gy / (40 * s), -1, 1);

      if (this.time > this.blinkAt) this.blinkAt = this.time + 2.2 + Math.random() * 3.5;
      if (this.blinkAt - this.time < 0.13) target.eyeOpen = Math.min(target.eyeOpen, 0.05);
    }
    this.pose = blendPose(this.pose, target, damp(current.blend ?? 12, dt));
    // Các trường này đã tự mượt trong clip: trộn thêm chỉ làm trễ
    if (this.clipName === "roll") {
      this.pose.tumble = target.tumble;
      this.pose.lift = target.lift;
    }
    if (this.clipName === "dizzy") this.pose.turn = target.turn;
  }
}

