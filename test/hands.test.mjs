import test from "node:test";
import assert from "node:assert/strict";
import { handShapes, coverMap, handsCreate } from "../public/hands.js";
import { fakeHand, handsContent } from "./mock-gateway.mjs";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("the hands session asks HaMeR for hand pose on the frames socket", () => {
  assert.deepEqual(handsCreate(), { type: "session.create", version: "v1alpha", model: "geopavlakos/hamer", method: "pose" });
});

test("handShapes turns one hand into 20 bones and 5 fingertips", () => {
  const content = handsContent("three");
  const [hand] = handShapes(content);
  assert.equal(hand.lines.length, 20);
  assert.equal(hand.tips.length, 5);
  const xy = content.items[0].kpts_xy;
  const at = (name) => xy[content.kpts_labels.indexOf(name)];
  assert.deepEqual(hand.lines[0], [at("wrist"), at("thumb_mcp")]);
  assert.deepEqual(hand.lines[7], [at("index_dip"), at("index_tip")]);
  assert.deepEqual(hand.tips[4], at("pinky_tip"));
});

test("handShapes draws every confident hand and skips weak or broken ones", () => {
  const labels = handsContent("one").kpts_labels;
  const shapes = handShapes({ items: [fakeHand(2), fakeHand(5, { score: 0.2 }), fakeHand(1, { y: 0.6 }), { score: 0.9, kpts_xy: [[0.1, 0.1]] }], kpts_labels: labels });
  assert.equal(shapes.length, 2);
  assert.deepEqual(handShapes({ object: "img.pose.hands3d", items: [] }), []);
  assert.deepEqual(handShapes(null), []);
});

test("coverMap places frame points on a box the way object-fit: cover does", () => {
  const wide = coverMap(640, 480, 400, 300);
  assert.deepEqual(wide([0.5, 0.5]), [200, 150]);
  assert.deepEqual(wide([0, 0]), [0, 0]);
  const tall = coverMap(640, 480, 300, 300);
  const [x, y] = tall([0, 1]);
  near(x, -50);
  near(y, 300);
  near(tall([0.5, 0.5])[0], 150);
});
