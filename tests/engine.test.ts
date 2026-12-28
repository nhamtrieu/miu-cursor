import assert from "node:assert/strict";
import { test } from "node:test";
import { Brain, type CatEvent } from "../src/engine/brain.ts";
import { CLIPS, clip, type ClipName } from "../src/engine/clips.ts";
import { ANIMALS, COATS } from "../src/engine/coats.ts";
import { emptyInput, type InputState } from "../src/engine/input.ts";
import { REST, blendPose, makePose } from "../src/engine/pose.ts";
import { ShakeDetector } from "../src/engine/shake.ts";
import { Yarn } from "../src/engine/yarn.ts";

const DT = 1 / 60;

function rig(disabled: ClipName[] = []) {
  const brain = new Brain({ scale: 1, sleepAfter: 20, disabled: new Set(disabled) });
  const input: InputState = { ...emptyInput(), x: 500, y: 500 };
  const events: CatEvent[] = [];
  brain.onEvent = (e) => events.push(e);
  const run = (seconds: number, each?: (i: number) => void) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      each?.(i);
      brain.update(input, DT);
    }
  };
  run(0.1);
  return { brain, input, events, run };
}

test("mọi clip chỉ trả về số hữu hạn", () => {
  for (const name of Object.keys(CLIPS) as ClipName[]) {
    for (let t = 0; t < 5; t += 0.05) {
      const pose = clip(name).pose({ t, gait: t * 9, run: 0.5, tumble: t, tuck: t / 5, rollSide: 1, swing: 0.2, tap: 0.5, tapSide: 1 });
      for (const [key, value] of Object.entries(pose)) assert.ok(Number.isFinite(value), `${name}.${key} t=${t}`);
    }
  }
});

test("trộn góc theo cung ngắn nhất", () => {
  const p = blendPose(makePose({ turn: Math.PI * 6 }), makePose(), 1);
  assert.ok(Math.abs(p.turn - Math.PI * 6) < 1e-6);
  assert.equal(blendPose(makePose({ headY: 0 }), makePose({ headY: 10 }), 0.5).headY, 5);
  assert.equal(REST.squash, 1);
});

test("mèo đi theo con trỏ rồi dừng lại bên cạnh", () => {
  const { brain, input, run } = rig();
  input.x = 2000;
  input.y = 900;
  run(0.2);
  assert.equal(brain.clipName, "walk");
  run(2);
  assert.notEqual(brain.clipName, "walk");
  assert.ok(Math.hypot(brain.x - 2030, brain.y - 944) < 8, `đứng ở ${brain.x},${brain.y}`);
});

test("nhích chuột nhẹ thì mèo đứng yên", () => {
  const { brain, input, run } = rig();
  const x = brain.x;
  input.x += 20;
  run(0.5);
  assert.equal(brain.x, x);
});

test("click trái, phải, giữa", () => {
  for (const [button, expected] of [["left", "swatLeft"], ["right", "swatRight"], ["middle", "pounce"]] as const) {
    const { brain, input, run } = rig();
    input[button]++;
    run(0.05);
    assert.equal(brain.clipName, expected);
    run(1);
    assert.equal(brain.clipName, "idle");
  }
});

test("hành động bị tắt thì không chạy", () => {
  const { brain, input, run } = rig(["swatLeft"]);
  input.left++;
  run(0.05);
  assert.equal(brain.clipName, "idle");
});

test("click dồn dập thì mèo kêu", () => {
  const { input, events, run } = rig();
  for (let i = 0; i < 5; i++) {
    input.left++;
    run(0.1);
  }
  assert.ok(events.includes("meow"));
});

test("cuộn: lộn trọn vòng, không giật lùi, rồi đứng dậy", () => {
  for (const dir of [1, -1]) {
    const { brain, input, run } = rig();
    input.scroll += dir;
    let turned = 0, last = 0, yaw = 0;
    run(1.6, () => {
      if (brain.clipName !== "roll") return;
      const step = brain.pose.tumble - last;
      last = brain.pose.tumble;
      assert.ok(step >= 0, "không được giật lùi");
      turned += step;
      yaw = brain.yaw;
    });
    assert.ok(turned > 5.7 && turned < 6.4, `một nấc cuộn = một vòng, được ${turned}`);
    assert.equal(Math.sign(yaw), -dir, "cuộn xuống lộn sang trái, cuộn lên lộn sang phải");
    assert.equal(brain.clipName, "idle");
    assert.ok(Math.abs(Math.sin(brain.pose.tumble / 2)) < 0.02);
  }
  const { brain, input, run } = rig();
  run(3, () => { input.scroll++; });
  assert.equal(brain.clipName, "roll");
});

test("giữ chuột và kéo thì bám vào con trỏ, thả ra thì thôi", () => {
  const { brain, input, run } = rig();
  input.buttons = 1;
  input.left++;
  run(0.5, () => { input.x += 5; });
  assert.equal(brain.clipName, "hold");
  input.buttons = 0;
  run(0.6);
  assert.notEqual(brain.clipName, "hold");
});

test("phản ứng theo hình con trỏ và gõ phím", () => {
  for (const [kind, expected] of [["link", "stalk"], ["busy", "load"], ["no", "refuse"]] as const) {
    const { brain, input, run } = rig();
    input.kind = kind;
    run(0.2);
    assert.equal(brain.clipName, expected);
  }
  const { brain, input, run } = rig();
  input.keys++;
  run(0.1);
  assert.equal(brain.clipName, "type");
});

test("để yên thì ngồi, ngáp, ngủ; động vào thì dậy", () => {
  const { brain, input, events, run } = rig();
  run(3);
  assert.equal(brain.clipName, "sit");
  run(24);
  assert.ok(brain.asleep);
  assert.ok(brain.pause > 0);
  assert.ok(events.includes("yawn"));
  input.x += 5;
  run(0.05);
  assert.equal(brain.clipName, "stretch");
  assert.equal(brain.pause, 0);
  assert.ok(events.includes("wake"));
});

const shakeFor = (amplitude: number, hz: number) => {
  const d = new ShakeDetector();
  const seen = new Set<string>();
  for (let t = 0; t < 1.2; t += DT) {
    const hit = d.update(500 + amplitude * Math.sin(t * hz * Math.PI * 2), 300, t);
    if (hit) seen.add(hit);
  }
  return [...seen];
};

test("phân biệt lắc nhẹ, lắc mạnh và di chuột thường", () => {
  assert.deepEqual(shakeFor(60, 5), ["gentle"]);
  assert.deepEqual(shakeFor(260, 6), ["hard"]);
  assert.deepEqual(shakeFor(400, 1), []);
  assert.deepEqual(shakeFor(5, 8), []);
});

test("cuộn len: ném, nảy trong màn hình, không lọt vào góc chết", () => {
  // Hai màn hình lệch nhau như laptop + màn ngoài
  const screens = [{ x: 0, y: 240, w: 1920, h: 1200 }, { x: 1920, y: 0, w: 2560, h: 1440 }];
  const yarn = new Yarn(1000, 700, 24);
  yarn.grab(1000, 700);
  let x = 1000;
  for (let i = 0; i < 20; i++) yarn.update(DT, { x: (x += 25), y: 700 }, screens);
  yarn.release();
  assert.ok(yarn.vx > 800, `vx=${yarn.vx}`);
  for (let i = 0; i < 600; i++) {
    yarn.update(DT, { x: 0, y: 0 }, screens);
    assert.ok(screens.some((s) => yarn.x >= s.x && yarn.x <= s.x + s.w && yarn.y >= s.y && yarn.y <= s.y + s.h));
  }
  assert.equal(yarn.speed, 0);
  assert.ok(yarn.x > 1920, "lăn qua được chỗ nối hai màn hình");
  yarn.x = 100;
  yarn.y = 50;
  yarn.rescue(screens);
  assert.ok(yarn.y >= 240 + 24);
});

test("mọi bộ lông hợp lệ: đúng loài, màu dạng #rrggbb, tên không trùng", () => {
  const names = new Set<string>();
  for (const [id, coat] of Object.entries(COATS)) {
    assert.ok(coat.animal in ANIMALS, id);
    names.add(coat.name.vi).add(`en ${coat.name.en}`);
    for (const [key, value] of Object.entries(coat)) {
      if (["animal", "name", "pattern"].includes(key)) continue;
      assert.match(value, /^#[0-9a-f]{6}$/, `${id}.${key}`);
    }
  }
  assert.equal(names.size, 2 * Object.keys(COATS).length);
  const used = new Set(Object.values(COATS).map((coat) => coat.animal));
  assert.equal(used.size, Object.keys(ANIMALS).length, "loài nào cũng có ít nhất một bộ lông");
});
