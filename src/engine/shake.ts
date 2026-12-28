export type Shake = "gentle" | "hard";

const WINDOW = 0.75; // giây
const MIN_LEG = 24; // px mỗi nhát lắc, nhỏ hơn coi như run tay
const TURNS = 5;
const HARD_SPEED = 2600; // px/s

/**
 * Nhận ra lắc chuột: đảo chiều nhiều lần trong thời gian ngắn.
 * Tốc độ trung bình của các nhát lắc quyết định nhẹ hay mạnh.
 */
export class ShakeDetector {
  private axes = [new Axis(), new Axis()];
  private quietUntil = 0;

  update(x: number, y: number, time: number): Shake | null {
    let best: { turns: number; speed: number } | null = null;
    for (const [i, value] of [x, y].entries()) {
      const r = this.axes[i]!.update(value, time);
      if (!best || r.turns > best.turns) best = r;
    }
    if (time < this.quietUntil || !best || best.turns < TURNS) return null;
    this.quietUntil = time + 1.5;
    for (const axis of this.axes) axis.reset();
    return best.speed >= HARD_SPEED ? "hard" : "gentle";
  }
}

class Axis {
  private last: number | null = null;
  private dir = 0;
  private extreme = 0;
  private extremeAt = 0;
  private legs: { at: number; size: number; took: number }[] = [];

  reset() {
    this.legs = [];
  }

  update(value: number, time: number) {
    if (this.last === null) {
      this.last = this.extreme = value;
      this.extremeAt = time;
    }
    const delta = value - this.last;
    this.last = value;
    if (delta !== 0) {
      const dir = Math.sign(delta);
      if (dir !== this.dir) {
        const turnedAt = value - delta;
        const size = Math.abs(turnedAt - this.extreme);
        if (this.dir !== 0 && size >= MIN_LEG) {
          this.legs.push({ at: time, size, took: Math.max(time - this.extremeAt, 0.008) });
        }
        this.dir = dir;
        this.extreme = turnedAt;
        this.extremeAt = time;
      }
    }
    this.legs = this.legs.filter((leg) => time - leg.at < WINDOW);
    const size = this.legs.reduce((s, l) => s + l.size, 0);
    const took = this.legs.reduce((s, l) => s + l.took, 0);
    return { turns: this.legs.length, speed: took ? size / took : 0 };
  }
}
