import { TAU } from "./pose.ts";

type Ctx = CanvasRenderingContext2D;

/** Cuộn len bán kính `r` tại gốc toạ độ, thêm một đoạn len thò ra bên phải. */
export function drawYarn(ctx: Ctx, r: number, angle: number, color = "#5aa7a0", dark = "#37746f") {
  ctx.lineCap = "round";
  const thread = () => {
    ctx.beginPath();
    ctx.moveTo(r * 0.3, r * 0.88);
    ctx.bezierCurveTo(r * 1.1, r * 1.25, r * 1.2, r * 0.5, r * 1.75, r * 0.85);
  };
  thread();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = r * 0.34;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fillStyle = "#fff";
  ctx.fill();
  thread();
  ctx.strokeStyle = color;
  ctx.lineWidth = r * 0.13;
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.89, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.clip();
  ctx.rotate(angle);
  ctx.strokeStyle = dark;
  ctx.lineWidth = r * 0.075;
  for (const [turn, from] of [[0.3, -0.7], [1.9, -0.2], [3.6, 0.1]] as const) {
    ctx.save();
    ctx.rotate(turn);
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.ellipse(0, r * (1.15 + i * 0.02), r * 0.95, r * (0.45 + i * 0.22 + from * 0.1), 0, Math.PI, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

/** Dấu chân thay con trỏ. Điểm click là chấm trắng ở chính giữa đệm thịt = gốc toạ độ. */
export function drawPaw(ctx: Ctx, size: number, color: string, pressed: boolean) {
  const k = (size / 22) * (pressed ? 0.84 : 1);
  ctx.save();
  ctx.scale(k, k);
  const shape = () => {
    ctx.beginPath();
    ctx.ellipse(0, 0.6, 5.4, 4.6, 0, 0, TAU);
    for (const [x, y, rx, ry, rot] of [
      [-6.4, -4.1, 1.9, 2.5, -0.5], [-2.4, -7.2, 2, 2.7, -0.15], [2.4, -7.2, 2, 2.7, 0.15], [6.4, -4.1, 1.9, 2.5, 0.5],
    ] as const) {
      ctx.moveTo(x + rx, y);
      ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
    }
  };
  ctx.lineJoin = "round";
  shape();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 1.3, 0, TAU);
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.restore();
}
