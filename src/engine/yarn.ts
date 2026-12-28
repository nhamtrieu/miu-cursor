import { TAU } from "./pose.ts";

export interface Rect { x: number; y: number; w: number; h: number }

const FRICTION = 1.5;
const BOUNCE = 0.62;

/** Cuộn len lăn trên màn hình: người dùng cầm ném được, mèo chạm vào thì đá. */
export class Yarn {
  x: number;
  y: number;
  radius: number;
  vx = 0;
  vy = 0;
  angle = 0;
  held = false;
  private grabX = 0;
  private grabY = 0;

  constructor(x: number, y: number, radius: number) {
    this.x = x;
    this.y = y;
    this.radius = radius;
  }

  get speed() {
    return Math.hypot(this.vx, this.vy);
  }

  hit(x: number, y: number) {
    return Math.hypot(x - this.x, y - this.y) <= this.radius;
  }

  grab(x: number, y: number) {
    this.held = true;
    this.grabX = this.x - x;
    this.grabY = this.y - y;
  }

  release() {
    this.held = false;
  }

  kick(dx: number, dy: number, power: number) {
    const d = Math.hypot(dx, dy) || 1;
    this.vx = (dx / d) * power;
    this.vy = (dy / d) * power;
  }

  update(dt: number, pointer: { x: number; y: number }, screens: readonly Rect[]) {
    const fromX = this.x;
    if (this.held) {
      const nx = pointer.x + this.grabX, ny = pointer.y + this.grabY;
      const k = Math.min(1, dt * 18);
      this.vx += ((nx - this.x) / dt - this.vx) * k;
      this.vy += ((ny - this.y) / dt - this.vy) * k;
      this.x = nx;
      this.y = ny;
    } else {
      const fade = Math.exp(-FRICTION * dt);
      this.vx *= fade;
      this.vy *= fade;
      if (this.speed < 6) this.vx = this.vy = 0;
      this.slide(this.vx * dt, 0, screens);
      this.slide(0, this.vy * dt, screens);
    }
    this.angle = (this.angle + (this.x - fromX) / this.radius) % TAU;
  }

  /** Kéo về màn hình gần nhất nếu đang nằm ngoài (rút màn hình, thả ở góc chết). */
  rescue(screens: readonly Rect[]) {
    if (!screens.length || this.inside(this.x, this.y, screens)) return;
    const r = this.radius;
    let best: { x: number; y: number; d: number } | null = null;
    for (const s of screens) {
      const x = Math.min(s.x + s.w - r, Math.max(s.x + r, this.x));
      const y = Math.min(s.y + s.h - r, Math.max(s.y + r, this.y));
      const d = Math.hypot(x - this.x, y - this.y);
      if (!best || d < best.d) best = { x, y, d };
    }
    this.x = best!.x;
    this.y = best!.y;
  }

  private slide(dx: number, dy: number, screens: readonly Rect[]) {
    if (this.inside(this.x + dx, this.y + dy, screens)) {
      this.x += dx;
      this.y += dy;
    } else {
      if (dx) this.vx *= -BOUNCE;
      if (dy) this.vy *= -BOUNCE;
    }
  }

  /** Bốn mép quả bóng đều phải nằm trên một màn hình nào đó (nên lăn qua được chỗ nối). */
  private inside(x: number, y: number, screens: readonly Rect[]) {
    const r = this.radius - 1;
    return [[x - r, y], [x + r, y], [x, y - r], [x, y + r]].every(([px, py]) =>
      screens.some((s) => px! >= s.x && px! < s.x + s.w && py! >= s.y && py! < s.y + s.h));
  }
}
