import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { handsCreate, handIds, handBoxes, handMotion, leadBox, tintMask, coverRect, HAND_TINT } from "../public/hands.js";
import { handsContent, labelMapPng } from "./mock-gateway.mjs";

test("the hands session asks SAM 3.1 to segment hands on the frames socket", () => {
  assert.deepEqual(handsCreate(), { type: "session.create", version: "v1alpha", model: "facebook/sam3.1", method: "segment", method_params: { prompt: "hand" }, max_inflight: 3 });
});

test("handIds keeps confident hands and drops weak or missing ones", () => {
  assert.deepEqual([...handIds(handsContent("two"))], [1]);
  assert.equal(handIds(handsContent("nohand")).size, 0);
  assert.equal(handIds(null).size, 0);
});

test("tintMask colours the pixels of kept hands and clears the rest", () => {
  const rgba = new Uint8ClampedArray([0, 0, 0, 255, 1, 1, 1, 255, 2, 2, 2, 255, 1, 1, 1, 255]);
  assert.equal(tintMask(rgba, new Set([1])), 2);
  assert.deepEqual([...rgba.slice(0, 4)], [0, 0, 0, 0]);
  assert.deepEqual([...rgba.slice(4, 8)], HAND_TINT);
  assert.equal(rgba[11], 0);
  assert.deepEqual([...rgba.slice(12, 16)], HAND_TINT);
  assert.equal(tintMask(new Uint8ClampedArray([3, 3, 3, 255]), new Set([1])), 0);
});

test("coverRect places the mask on a box the way object-fit: cover does", () => {
  assert.deepEqual(coverRect(640, 480, 400, 300), [0, 0, 400, 300]);
  assert.deepEqual(coverRect(640, 480, 300, 300), [-50, 0, 400, 300]);
  assert.deepEqual(coverRect(480, 640, 400, 300), [0, -116.66666666666669, 400, 533.3333333333334]);
});

test("the mock label map is a valid 8-bit greyscale PNG with instance ids as pixel values", () => {
  const png = labelMapPng(4, 2, (x, y) => (y === 1 && x < 2 ? 1 : 0));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 4);
  assert.equal(png.readUInt32BE(20), 2);
  assert.equal(png[24], 8);
  assert.equal(png[25], 0);
  const idat = png.subarray(41, 41 + png.readUInt32BE(33));
  assert.deepEqual([...inflateSync(idat)], [0, 0, 0, 0, 0, 0, 1, 1, 0, 0]);
});

test("handBoxes keeps the boxes of confident hands, at rest", () => {
  assert.deepEqual(handBoxes(handsContent("two")), [{ x: 0.4, y: 0.25, w: 0.2, h: 0.4, vx: 0, vy: 0 }]);
  assert.deepEqual(handBoxes(null), []);
});

test("handMotion gives each hand the speed of its nearest earlier box", () => {
  const before = [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, vx: 0, vy: 0 }, { x: 0.7, y: 0.5, w: 0.2, h: 0.2, vx: 0, vy: 0 }];
  const after = [{ x: 0.72, y: 0.5, w: 0.2, h: 0.2, vx: 0, vy: 0 }, { x: 0.15, y: 0.18, w: 0.2, h: 0.2, vx: 0, vy: 0 }];
  const moved = handMotion(before, after, 0.1);
  assert.ok(Math.abs(moved[0].vx - 0.2) < 1e-9 && Math.abs(moved[0].vy) < 1e-9);
  assert.ok(Math.abs(moved[1].vx - 0.5) < 1e-9 && Math.abs(moved[1].vy + 0.2) < 1e-9);
});

test("handMotion leaves a new, far or still hand at rest", () => {
  const before = [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, vx: 0, vy: 0 }];
  assert.equal(handMotion([], before, 0.1)[0].vx, 0);
  assert.equal(handMotion(before, [{ x: 0.6, y: 0.2, w: 0.2, h: 0.2, vx: 0, vy: 0 }], 0.1)[0].vx, 0);
  assert.equal(handMotion(before, [{ x: 0.102, y: 0.2, w: 0.2, h: 0.2, vx: 0, vy: 0 }], 0.1)[0].vx, 0);
  assert.equal(handMotion(before, [{ x: 0.3, y: 0.2, w: 0.2, h: 0.2, vx: 0, vy: 0 }], 0)[0].vx, 0);
});

test("leadBox moves a box 70% of the way along its speed, for at most 300 ms", () => {
  const b = { x: 0.4, y: 0.3, w: 0.2, h: 0.2, vx: 0.5, vy: -0.2 };
  assert.deepEqual(leadBox(b, 0), [0.4, 0.3, 0.2, 0.2]);
  assert.deepEqual(leadBox(b, 200).map((v) => +v.toFixed(4)), [0.47, 0.272, 0.2, 0.2]);
  assert.deepEqual(leadBox(b, 2000).map((v) => +v.toFixed(4)), [0.505, 0.258, 0.2, 0.2]);
  assert.deepEqual(leadBox(b, -50), [0.4, 0.3, 0.2, 0.2]);
});
