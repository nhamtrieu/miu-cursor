import { ANIMALS, type Animal, type Coat } from "./coats.ts";
import type { Lang } from "./text.ts";
import { TAU, clamp, type Pose } from "./pose.ts";

/**
 * Vẽ mèo 2.5D: khớp xương nằm trong không gian 3D, chiếu song song từ góc nhìn chếch xuống,
 * mỗi bộ phận là một hình 2D xếp theo độ sâu. Gốc toạ độ của ctx = điểm mèo đứng trên đất.
 */
type V3 = readonly [number, number, number];
/** x, y trên màn hình (y xuống) và độ sâu về phía người xem. */
interface View { x: number; y: number; d: number }

const ELEVATION = (24 * Math.PI) / 180;
const SIN_E = Math.sin(ELEVATION);
const COS_E = Math.cos(ELEVATION);
const PIVOT = 18;
const HEAD_R = 16;
const FACE_UP = 0.24;
const HALO = 2.6;
const LINE = 1.1;

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const rotX = ([x, y, z]: V3, a: number): V3 => {
  const c = Math.cos(a), s = Math.sin(a);
  return [x, y * c - z * s, y * s + z * c];
};
const rotY = ([x, y, z]: V3, a: number): V3 => {
  const c = Math.cos(a), s = Math.sin(a);
  return [x * c + z * s, y, z * c - x * s];
};
const rotZ = ([x, y, z]: V3, a: number): V3 => {
  const c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c, z];
};
/** Hướng trên mặt cầu: az sang ngang, el lên trên, (0,0) là chính diện. */
const onSphere = (az: number, el: number): V3 => [
  Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el),
];

/** Viên nang thuôn; luôn cùng chiều quay để ghép nhiều viên vào một Path2D không bị thủng. */
function capsule(path: Path2D, a: View, ra: number, b: View, rb: number) {
  const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
  if (dist <= Math.abs(ra - rb) + 0.01) {
    const [c, r] = ra > rb ? [a, ra] : [b, rb];
    path.moveTo(c.x + r, c.y);
    path.arc(c.x, c.y, r, 0, TAU);
    path.closePath();
    return;
  }
  const dir = Math.atan2(dy, dx), beta = Math.acos((ra - rb) / dist);
  path.moveTo(a.x + ra * Math.cos(dir + beta), a.y + ra * Math.sin(dir + beta));
  path.arc(a.x, a.y, ra, dir + beta, dir - beta + TAU);
  path.arc(b.x, b.y, rb, dir - beta, dir + beta);
  path.closePath();
}

type Ctx = CanvasRenderingContext2D;
interface Part {
  depth: number;
  path: Path2D;
  fill: string;
  decorate?: (ctx: Ctx) => void;
}

export interface DrawOptions {
  coat: Coat;
  yaw: number;
  time: number;
  /** Ngôn ngữ của bong bóng thoại. */
  lang?: Lang;
  outline?: boolean;
  shadow?: boolean;
}

export function drawCat(ctx: Ctx, p: Pose, opt: DrawOptions) {
  const { time } = opt;
  const coat: Coat = opt.coat;
  const animal: Animal = ANIMALS[coat.animal];
  const patch = coat.patch ?? coat.base, patch2 = coat.patch2 ?? patch;
  const wide = 1 / Math.sqrt(p.squash);

  const project = (v: V3): View => {
    let q: V3 = [v[0] * wide, v[1] * p.squash - PIVOT, v[2] * wide];
    q = rotZ(rotX(q, p.tumble), p.roll);
    q = rotY([q[0], q[1] + PIVOT + p.lift, q[2]], opt.yaw + p.turn);
    return { x: q[0], y: -q[1] * COS_E + q[2] * SIN_E, d: q[2] * COS_E + q[1] * SIN_E };
  };

  const headCenter: V3 = [p.headX, p.headY, p.headZ];
  // Ngẩng sẵn một chút để bù góc nhìn từ trên xuống, nếu không mặt sẽ tụt xuống cằm
  const headDir = (v: V3) => rotY(rotX(rotZ(v, p.headTilt), -p.headPitch - FACE_UP), p.headYaw);
  const headPoint = (az: number, el: number, r = 1): V3 => {
    const d = onSphere(az, el);
    return add(headCenter, headDir([d[0] * HEAD_R * r * 1.06, d[1] * HEAD_R * r * 0.94, d[2] * HEAD_R * r]));
  };

  /** Vẽ một miếng dán phẳng lên mặt cầu; tự méo theo phối cảnh và biến mất khi quay ra sau. */
  const decal = (
    at: (az: number, el: number) => V3, center: V3, az: number, el: number, draw: (ctx: Ctx) => void,
  ) => {
    const e = 0.02;
    const o = project(at(az, el));
    if (o.d - project(center).d < 0.8) return;
    const u = project(at(az + e / Math.max(0.3, Math.cos(el)), el));
    const v = project(at(az, el + e));
    const k = 1 / (e * HEAD_R);
    ctx.save();
    ctx.transform((u.x - o.x) * k, (u.y - o.y) * k, (o.x - v.x) * k, (o.y - v.y) * k, o.x, o.y);
    draw(ctx);
    ctx.restore();
  };
  const face = (az: number, el: number, draw: (ctx: Ctx) => void) => decal(headPoint, headCenter, az, el, draw);

  const blob = (color: string, rx: number, ry: number, rot = 0) => (c: Ctx) => {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(0, 0, rx, ry, rot, 0, TAU);
    c.fill();
  };
  const stripe = (w: number, h: number) => blob(patch, w, h);

  const parts: Part[] = [];

  // ── Thân ──
  const hip: V3 = [0, p.hipY, p.hipZ], chest: V3 = [0, p.chestY, p.chestZ];
  const vHip = project(hip), vChest = project(chest);
  const body = new Path2D();
  capsule(body, vHip, 11.6 * animal.plump, vChest, 10.6 * animal.plump);
  const bodyAt = (origin: V3) => (az: number, el: number) => {
    const d = onSphere(az, el);
    const r = 11.4 * animal.plump;
    return add(origin, [d[0] * r, d[1] * r, d[2] * r]);
  };
  const onBody = (c: V3, az: number, el: number, draw: (ctx: Ctx) => void) => decal(bodyAt(c), c, az, el, draw);
  const mid: V3 = [0, (p.hipY + p.chestY) / 2, (p.hipZ + p.chestZ) / 2];
  parts.push({
    depth: (vHip.d + vChest.d) / 2,
    path: body,
    fill: coat.base,
    decorate: (c) => {
      if (coat.pattern === "calico") {
        onBody(hip, 1.5, 0.5, blob(patch, 9, 8, 0.4));
        onBody(hip, -1.9, 0.6, blob(patch2, 8, 7));
        onBody(chest, -1.3, 0.5, blob(patch, 7, 6));
      } else if (coat.pattern === "tabby") {
        for (const side of [-1, 1]) {
          onBody(hip, side * 1.5, 0.35, stripe(1.5, 7));
          onBody(mid, side * 1.55, 0.4, stripe(1.5, 7));
          onBody(chest, side * 1.6, 0.4, stripe(1.5, 6));
        }
      } else if (coat.pattern === "spots") {
        for (const [at, az, el, size] of [
          [hip, 1.4, 0.7, 4], [hip, 2.2, -0.1, 3], [mid, 1.5, 0, 2.6], [chest, 1.7, 0.8, 3.2],
          [hip, -1.5, 0.4, 3.6], [mid, -1.4, 0.9, 3], [chest, -1.6, 0, 2.8], [hip, 0, 1.4, 3],
        ] as const) onBody(at, az, el, blob(patch, size, size * 0.85));
      }
      onBody(chest, 0, -0.35, blob(coat.light, 7.5, 10));
      const g = c.createLinearGradient(0, Math.min(vHip.y, vChest.y) - 10, 0, Math.max(vHip.y, vChest.y) + 11);
      g.addColorStop(0.5, "rgba(40,20,50,0)");
      g.addColorStop(1, "rgba(40,20,50,.17)");
      c.fillStyle = g;
      c.fill(body);
    },
  });

  // ── Chân ──
  const leg = (x: number, y: number, z: number, joint: V3, foot: V3, sock: string) => {
    const vJoint = project(joint);
    const f = add(foot, [x, y + 4, z]);
    const vFoot = project(f), vToe = project(add(f, [0, -0.6, 2.6]));
    const path = new Path2D();
    capsule(path, vJoint, 5, vFoot, 4.4);
    capsule(path, vFoot, 4.4, vToe, 4.2);
    parts.push({
      depth: vFoot.d - 1,
      path,
      fill: coat.base,
      decorate: (c) => {
        c.fillStyle = sock;
        c.beginPath();
        c.arc(vToe.x, vToe.y, 6.2, 0, TAU);
        c.fill();
      },
    });
  };
  const lightSock = coat.sock ?? coat.light, darkSock = coat.pattern === "calico" ? patch : lightSock;
  leg(p.flX, p.flY, p.flZ, [5.5, p.chestY - 4, p.chestZ + 1], [6, 0, 10], lightSock);
  leg(p.frX, p.frY, p.frZ, [-5.5, p.chestY - 4, p.chestZ + 1], [-6, 0, 10], darkSock);
  leg(p.blX, p.blY, p.blZ, [6, p.hipY - 4, p.hipZ - 1], [6.8, 0, -11], darkSock);
  leg(p.brX, p.brY, p.brZ, [-6, p.hipY - 4, p.hipZ - 1], [-6.8, 0, -11], lightSock);

  // ── Đuôi ──
  const rump: V3 = [0, p.hipY + 3, p.hipZ - 8 * animal.plump];
  if (animal.tail === "puff") {
    const v = project(add(rump, [0, 0, -4]));
    const path = new Path2D();
    path.arc(v.x, v.y, animal.ears === "long" ? 5.6 : 4, 0, TAU);
    parts.push({ depth: v.d, path, fill: coat.tail ?? (animal.ears === "long" ? coat.light : coat.base) });
  } else {
    const segments = 9;
    const joints: View[] = [];
    let at = rump;
    for (let i = 0; i <= segments; i++) {
      joints.push(project(at));
      const f = i / segments;
      // Đuôi shiba cuộn hẳn thành vòng trên lưng, các loài khác cong nhẹ về chóp
      const up = animal.tail === "curl" ? p.tailLift * 0.4 + 0.8 + f * 4.2 : p.tailLift + p.tailCurl * f * 1.3;
      const side = p.tailSway * (animal.tail === "curl" ? 0.4 : 0.25 + f * 1.7);
      const step = animal.tail === "curl" ? 2.9 : 3.9;
      at = add(at, [Math.sin(side) * step, Math.sin(up) * step, -Math.cos(up) * Math.cos(side) * step]);
    }
    const radius = (i: number) => {
      const f = i / segments;
      if (animal.tail === "bushy") return 3.2 + Math.sin(Math.min(1, f * 1.15) * Math.PI * 0.86) * 4;
      return (animal.tail === "curl" ? 4.2 : 3.7) - f * 0.9;
    };
    const span = (from: number, to: number) => {
      const path = new Path2D();
      for (let i = from; i < to; i++) capsule(path, joints[i]!, radius(i), joints[i + 1]!, radius(i + 1));
      return path;
    };
    parts.push({
      depth: (joints[2]!.d + joints[segments]!.d) / 2,
      path: span(0, segments),
      fill: coat.tail ?? coat.base,
      decorate: (c) => {
        if (coat.tip) {
          c.fillStyle = coat.tip;
          c.fill(span(segments - 3, segments));
        }
        if (coat.pattern === "tabby") {
          c.fillStyle = patch;
          c.fill(span(1, 2));
          c.fill(span(4, 5));
        }
      },
    });
  }

  // ── Vòng cổ + chuông ──
  const neck: V3 = [
    (chest[0] + headCenter[0]) / 2, p.chestY * 0.55 + p.headY * 0.45 - 1.5, p.chestZ * 0.5 + p.headZ * 0.5,
  ];
  const vHead = project(headCenter);
  // Nằm lăn hay lộn người thì vòng cổ lọt vào khe giữa đầu và thân, vẽ ra chỉ thành một vệt
  const upright = Math.cos(p.tumble) > 0.95 && Math.cos(p.roll) > 0.8;
  if (upright) {
    const path = new Path2D();
    capsule(path, project(add(neck, [-6.5, 0, 1])), 3.4, project(add(neck, [6.5, 0, 1])), 3.4);
    capsule(path, project(add(neck, [0, 0, -4])), 4.5, project(add(neck, [0, 0, 4])), 5);
    parts.push({ depth: (vHead.d + vChest.d) / 2, path, fill: coat.collar });
    const vBell = project(add(neck, [0, -3, 10]));
    if (vBell.d > project(neck).d + 2) {
      const bell = new Path2D();
      bell.arc(vBell.x, vBell.y, 2.9, 0, TAU);
      parts.push({
        depth: vHead.d - 0.5,
        path: bell,
        fill: "#f4c542",
        decorate: (c) => {
          c.fillStyle = "#8a6414";
          c.fillRect(vBell.x - 2, vBell.y + 0.3, 4, 0.9);
        },
      });
    }
  }

  // ── Tai: gốc tai nằm dưới lớp đầu nên được che gọn, riêng tai cụp rủ ra ngoài ──
  const faceForward = project(add(headCenter, headDir([0, 0, HEAD_R]))).d > vHead.d - 1;
  const innerEar = (path: Path2D, cx: number, cy: number, k: number) => (c: Ctx) => {
    if (!faceForward) return;
    c.translate(cx, cy);
    c.scale(k, k);
    c.translate(-cx, -cy);
    c.fillStyle = coat.ear;
    c.fill(path);
  };
  const ear = (side: 1 | -1, flat: number, color: string) => {
    const path = new Path2D();
    const push = (extra: Pick<Part, "decorate">, depth = -0.2) =>
      parts.push({ depth: vHead.d + depth, path, fill: color, ...extra });

    if (animal.ears === "round") {
      const v = project(headPoint(side * (0.86 + flat * 0.12), 0.72 - flat * 0.12, 1.1 - flat * 0.08));
      const r = coat.animal === "hamster" ? 4.6 : 5.6;
      path.arc(v.x, v.y, r, 0, TAU);
      return push({ decorate: innerEar(path, v.x, v.y + 0.6, 0.55) });
    }
    if (animal.ears === "long") {
      // Vểnh lên khi bình thường, ngả ra sau lưng khi chạy hoặc cụp tai
      const root = headPoint(side * 0.42, 1.0, 0.92);
      const joint = (length: number, lean: number) => project(add(root, headDir([
        side * length * (0.16 + flat * 0.3), length * Math.cos(lean), -length * Math.sin(lean),
      ])));
      const a = project(root), b = joint(13, 0.1 + flat * 0.8), c = joint(25, 0.2 + flat * 1.25);
      capsule(path, a, 3.4, b, 4.7);
      capsule(path, b, 4.7, c, 3);
      return push({
        decorate: (ctx2) => {
          if (!faceForward) return;
          const inner = new Path2D();
          capsule(inner, a, 1.4, b, 2.5);
          capsule(inner, b, 2.5, c, 1.2);
          ctx2.fillStyle = coat.ear;
          ctx2.fill(inner);
        },
      });
    }
    if (animal.ears === "floppy") {
      const swing = flat * 0.5;
      const a = project(headPoint(side * 0.72, 0.8, 0.96));
      const b = project(headPoint(side * (1.2 + swing * 0.3), 0.42 + swing * 0.5, 1.2));
      const c = project(headPoint(side * (1.32 + swing * 0.4), -0.14 + swing, 1.24));
      capsule(path, a, 3, b, 4.6);
      capsule(path, b, 4.6, c, 5);
      return push({}, c.d > vHead.d - 6 ? 0.2 : -0.2);
    }

    const [reach, spread] = { pointy: [1.62, 0], fox: [1.86, 0.1], shiba: [1.46, 0.02] }[animal.ears] as [number, number];
    const inner3 = headPoint(side * 0.12, 1.02), outer3 = headPoint(side * (1.2 + spread), 0.42);
    const inner = project(inner3), outer = project(outer3);
    const tip = project(headPoint(side * (0.72 + spread + flat * 0.75), 0.86 - flat * 0.42, reach - flat * 0.1));
    path.moveTo(inner.x, inner.y);
    path.quadraticCurveTo((inner.x + tip.x) / 2, (inner.y + tip.y) / 2 - 0.8, tip.x, tip.y);
    path.quadraticCurveTo((outer.x + tip.x) / 2 + side * 0.8, (outer.y + tip.y) / 2, outer.x, outer.y);
    path.closePath();
    // Tai là hình nón chứ không phải tấm bìa: thêm mặt cắt trước-sau để nhìn ngang vẫn có bề dày
    const middle: V3 = [(inner3[0] + outer3[0]) / 2, (inner3[1] + outer3[1]) / 2, (inner3[2] + outer3[2]) / 2];
    const fore = project(add(middle, headDir([0, 0, 5]))), aft = project(add(middle, headDir([0, 0, -5])));
    // Cùng chiều quay với phần trên thì hai mảng mới gộp làm một thay vì khoét lỗ
    const turn = (a: View, b: View, c: View) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const [first, last] = turn(inner, tip, outer) * turn(fore, tip, aft) > 0 ? [fore, aft] : [aft, fore];
    path.moveTo(first.x, first.y);
    path.lineTo(tip.x, tip.y);
    path.lineTo(last.x, last.y);
    path.closePath();
    push({ decorate: innerEar(path, (inner.x + outer.x + tip.x) / 3, (inner.y + outer.y + tip.y) / 3, 0.58) });
  };
  const calico = coat.pattern === "calico";
  const earColor = coat.earColor ?? coat.base;
  ear(1, p.earL, calico ? patch : earColor);
  ear(-1, p.earR, calico ? patch2 : earColor);

  const head = new Path2D();
  head.ellipse(vHead.x, vHead.y, HEAD_R * 1.06, HEAD_R * 0.97, 0, 0, TAU);
  parts.push({
    depth: vHead.d,
    path: head,
    fill: coat.base,
    decorate: (c) => {
      if (calico) {
        face(0.95, 0.75, blob(patch, 9.5, 9, 0.3));
        face(-1.05, 0.72, blob(patch2, 9, 8.5, -0.3));
        face(2.7, 0.3, blob(patch, 9, 8));
      } else if (coat.pattern === "tabby") {
        for (const az of [-0.34, 0, 0.34]) face(az, 0.95, stripe(1.2, 4.2));
        for (const side of [-1, 1]) {
          face(side * 1.25, -0.05, stripe(3.6, 1));
          face(side * 1.2, -0.32, stripe(3.2, 0.9));
          face(side * 2.6, 0.5, stripe(1.3, 5));
        }
      }
      if (coat.pattern === "spots") {
        face(-0.62, 0.6, blob(patch, 4.6, 4));
        face(2.4, 0.4, blob(patch, 4, 3.4));
      }
      if (coat.mask) {
        const g = c.createRadialGradient(0, 0, 1, 0, 0, 10);
        g.addColorStop(0.35, coat.mask);
        g.addColorStop(1, `${coat.mask}00`);
        face(0, -0.18, (d) => {
          d.fillStyle = g;
          d.fillRect(-11, -11, 22, 22);
        });
      }
      if (coat.cheeks) for (const side of [-1, 1]) face(side * 0.72, -0.42, blob(coat.cheeks, 7, 6, side * -0.5));
      if (coat.blaze) face(0, 0.12, blob(coat.blaze, 2.4, 9));
      if (coat.eyePatch) for (const side of [-1, 1]) face(side * 0.46, 0, blob(coat.eyePatch, 5, 6, side * 0.5));
      if (!coat.mask) face(0, -0.42, blob(coat.light, 7.6 * animal.snout, 5.4 * animal.snout));
      const g = c.createRadialGradient(vHead.x - 4, vHead.y - 6, 8, vHead.x, vHead.y, HEAD_R * 1.1);
      g.addColorStop(0.55, "rgba(40,20,50,0)");
      g.addColorStop(1, "rgba(40,20,50,.13)");
      c.fillStyle = g;
      c.fill(head);
      for (const side of [-1, 1]) face(side * 0.82, -0.26, blob("rgba(240,120,120,.38)", 2.6, 1.6));
      for (const side of [-1, 1] as const) drawEye(face, p, coat, animal, side, time);
      drawMuzzle(face, p, coat, animal);
    },
  });

  // ── Dựng hình ──
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (opt.shadow !== false) {
    const k = clamp(1 - p.lift / 70, 0.35, 1);
    const long = Math.abs(Math.sin(opt.yaw + p.turn));
    ctx.fillStyle = `rgba(20,12,30,${0.2 * k})`;
    ctx.beginPath();
    ctx.ellipse(0, 1, (17 + 6 * long) * k, 8.5 * k, 0, 0, TAU);
    ctx.fill();
  }
  if (opt.outline !== false) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2 * (HALO + LINE);
    for (const part of parts) ctx.stroke(part.path);
  }
  parts.sort((a, b) => a.depth - b.depth);
  for (const part of parts) {
    ctx.strokeStyle = coat.line;
    ctx.lineWidth = 2 * LINE;
    ctx.stroke(part.path);
    ctx.fillStyle = part.fill;
    ctx.fill(part.path);
    if (part.decorate) {
      ctx.save();
      ctx.clip(part.path);
      part.decorate(ctx);
      ctx.restore();
    }
  }

  // Ria mép vươn ra ngoài đầu nên vẽ sau cùng, không bị cắt
  ctx.strokeStyle = coat.line;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 0.7;
  for (const side of animal.whiskers ? [-1, 1] : []) {
    for (const row of [0, 1]) {
      const from = project(headPoint(side * 0.75, -0.3 - row * 0.17));
      if (from.d < vHead.d + 3) continue;
      const to = project(headPoint(side * 1.15, -0.2 - row * 0.26, 1.42));
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  drawEffects(ctx, p, vHead, time, animal.says[opt.lang ?? "vi"]);
}

type FaceDecal = (az: number, el: number, draw: (ctx: Ctx) => void) => void;

function drawEye(face: FaceDecal, p: Pose, coat: Coat, animal: Animal, side: 1 | -1, time: number) {
  face(side * 0.42, 0.04, (c) => {
    c.lineCap = "round";
    c.strokeStyle = coat.faceInk ?? (coat.eyePatch ? "#fff" : coat.line);
    if (p.dizzyEyes > 0.5) {
      c.lineWidth = 0.9;
      c.beginPath();
      for (let i = 0; i <= 26; i++) {
        const a = i * 0.5 + time * 7 * side, r = (i / 26) * 3.7;
        c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      c.stroke();
      return;
    }
    if (p.happy > 0.5 || p.eyeOpen < 0.18) {
      const bend = p.happy > 0.5 ? -2.6 : 2;
      c.lineWidth = 1.3;
      c.beginPath();
      c.moveTo(-3.2, 0.6);
      c.quadraticCurveTo(0, 0.6 + bend * 1.5, 3.2, 0.6);
      c.stroke();
      return;
    }
    const open = clamp(p.eyeOpen, 0, 1.15);
    c.beginPath();
    c.ellipse(0, 0, 3.5, 4.1 * open, 0, 0, TAU);
    c.fillStyle = coat.eye;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = coat.line;
    c.stroke();
    c.save();
    c.clip();
    const x = clamp(p.lookX, -1, 1) * 1.1, y = clamp(p.lookY, -1, 1) * 1.2;
    c.fillStyle = "#1c1620";
    c.beginPath();
    c.ellipse(x, y, 0.9 + (animal.roundEyes ? 0.8 + p.pupil * 0.2 : p.pupil) * 1.9, 3.3, 0, 0, TAU);
    c.fill();
    c.fillStyle = "#fff";
    c.beginPath();
    c.arc(x - 0.9, y - 1.4, 1, 0, TAU);
    c.arc(x + 0.9, y + 1.2, 0.45, 0, TAU);
    c.fill();
    c.restore();
  });
}

function drawMuzzle(face: FaceDecal, p: Pose, coat: Coat, animal: Animal) {
  const ink = coat.mouthInk ?? (coat.faceInk ? "#4a3d45" : coat.line);
  face(0, -0.3, (c) => {
    c.lineCap = "round";
    if (p.mouth > 0.08) {
      c.fillStyle = "#8f3346";
      c.beginPath();
      c.ellipse(0, 2.4 + p.mouth * 1.3, 2.4, 0.6 + p.mouth * 2.4, 0, 0, TAU);
      c.fill();
      c.fillStyle = "#f08a98";
      c.beginPath();
      c.ellipse(0, 3 + p.mouth * 2.4, 1.5, p.mouth * 1.1, 0, 0, TAU);
      c.fill();
    }
    c.strokeStyle = ink;
    c.lineWidth = 0.85;
    c.beginPath();
    c.moveTo(-2.9, 1.5);
    c.quadraticCurveTo(-1.5, 3.2, 0, 1.3);
    c.quadraticCurveTo(1.5, 3.2, 2.9, 1.5);
    c.stroke();
    if (animal.teeth && p.mouth < 0.3) {
      c.fillStyle = "#fff";
      c.lineWidth = 0.5;
      c.beginPath();
      c.rect(-1.1, 2, 2.2, 1.9);
      c.fill();
      c.stroke();
    }
    c.scale(animal.snout ** 2, animal.snout ** 2);
    c.fillStyle = coat.nose ?? "#e58291";
    c.beginPath();
    c.moveTo(-1.5, -0.6);
    c.quadraticCurveTo(0, -1.1, 1.5, -0.6);
    c.quadraticCurveTo(0.9, 0.9, 0, 1.1);
    c.quadraticCurveTo(-0.9, 0.9, -1.5, -0.6);
    c.fill();
  });
}

const FONT = '"Baloo 2", "Comic Neue", "Ubuntu", system-ui, sans-serif';

function outlined(ctx: Ctx, text: string, x: number, y: number, size: number, color: string) {
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  ctx.lineWidth = size * 0.32;
  ctx.strokeStyle = "#fff";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawEffects(ctx: Ctx, p: Pose, head: View, time: number, says: string) {
  const { x, y } = head;
  if (p.fxZzz > 0.02) {
    for (let i = 0; i < 3; i++) {
      const f = (time * 0.38 + i / 3) % 1;
      ctx.globalAlpha = p.fxZzz * Math.sin(f * Math.PI);
      outlined(ctx, "z", x + 12 + f * 14 + Math.sin(f * 6) * 2, y - 14 - f * 24, 7 + f * 7, "#5b6b8c");
    }
  }
  if (p.fxHearts > 0.02) {
    for (let i = 0; i < 3; i++) {
      const f = (time * 0.7 + i / 3) % 1, s = 2.4 + f * 1.8;
      const hx = x + [-17, 4, 19][i]! + Math.sin(f * 5 + i) * 2, hy = y - 13 - f * 22;
      ctx.globalAlpha = p.fxHearts * Math.sin(f * Math.PI);
      ctx.beginPath();
      ctx.moveTo(hx, hy + s);
      ctx.bezierCurveTo(hx - s * 2, hy - s * 0.4, hx - s, hy - s * 1.8, hx, hy - s * 0.6);
      ctx.bezierCurveTo(hx + s, hy - s * 1.8, hx + s * 2, hy - s * 0.4, hx, hy + s);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#e8596b";
      ctx.fill();
    }
  }
  if (p.fxStars > 0.02) {
    for (let i = 0; i < 4; i++) {
      const a = time * 4 + (i * TAU) / 4;
      const sx = x + Math.cos(a) * 19, sy = y - 15 + Math.sin(a) * 6;
      ctx.globalAlpha = p.fxStars * (0.65 + 0.35 * Math.sin(a));
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const r = k % 2 ? 1.6 : 3.7, b = (k * Math.PI) / 5 - Math.PI / 2;
        ctx.lineTo(sx + Math.cos(b) * r, sy + Math.sin(b) * r);
      }
      ctx.closePath();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#f4b62f";
      ctx.fill();
    }
  }
  if (p.fxSpinner > 0.02) {
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8;
      const glow = 1 - ((((time * 1.1 - i / 8) % 1) + 1) % 1);
      ctx.globalAlpha = p.fxSpinner * (0.25 + 0.75 * (1 - glow));
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * 6.5, y - 33 + Math.sin(a) * 6.5, 1.7, 0, TAU);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = "#4a4048";
      ctx.fill();
    }
  }
  if (p.fxMeow > 0.02) {
    ctx.globalAlpha = clamp(p.fxMeow, 0, 1);
    ctx.save();
    ctx.translate(x + 25, y - 25);
    ctx.rotate(0.09);
    ctx.scale(0.7 + 0.3 * p.fxMeow, 0.7 + 0.3 * p.fxMeow);
    ctx.beginPath();
    ctx.ellipse(0, 0, 17, 9.5, 0, 0, TAU);
    ctx.moveTo(-13, 5);
    ctx.lineTo(-17, 14);
    ctx.lineTo(-6, 8);
    ctx.closePath();
    ctx.strokeStyle = "#54434a";
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.font = `700 10px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillStyle = "#54434a";
    ctx.fillText(says, 0, 3.5);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
