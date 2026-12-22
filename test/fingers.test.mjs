import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readCount, readEvent, handCount, hamerCreate, readerId, AnswerTracker, systemoneCreate, LABELS, DEFINITIONS, READERS, DEFAULT_READER } from "../public/fingers.js";
import { fakeHand, handsContent } from "./mock-gateway.mjs";

const SAMPLES = JSON.parse(readFileSync(new URL("./hamer-samples.json", import.meta.url), "utf8"));

const dec = (choice, p = 0.9) => ({ answers: { fingers: { type: "choice", choice, probabilities: { [choice]: p } } } });

test("session.create asks one choice question with a definition per label", () => {
  const c = systemoneCreate("google/gemma4-26b-a4b-it");
  assert.equal(c.model, "google/gemma4-26b-a4b-it");
  assert.equal(c.max_inflight, 1);
  assert.equal(c.detail, "auto");
  assert.deepEqual(Object.keys(c.questions.fingers.criteria), LABELS);
  for (const l of LABELS) assert.ok(DEFINITIONS[l].length > 20);
});

test("readCount maps labels to finger counts", () => {
  assert.deepEqual(readCount(dec("three", 0.8)), { count: 3, p: 0.8 });
  assert.deepEqual(readCount(dec("none", 0.7)), { count: 0, p: 0.7 });
  assert.equal(readCount({}), null);
  const off = { answers: { fingers: { choice: "?", probabilities: { two: 0.6, one: 0.4 } } } };
  assert.deepEqual(readCount(off), { count: 2, p: 0.6 });
});

test("tracker needs two agreeing reads, keeps the latest steady answer", () => {
  const t = new AnswerTracker({ options: 4 });
  t.reset(4, 1000);
  assert.equal(t.push(2, 0.8, 1100), null);
  assert.equal(t.push(2, 0.8, 1400), 2);
  assert.equal(t.elapsedMs, 400);
  assert.equal(t.push(3, 0.8, 1700), 2);
  assert.equal(t.push(3, 0.8, 2000), 3);
  assert.equal(t.choiceIndex, 2);
});

test("tracker ignores no-hand, out-of-range and weak reads", () => {
  const t = new AnswerTracker({ options: 4 });
  t.push(1, 0.9, 1);
  t.push(1, 0.9, 2);
  t.push(0, 0.99, 3);
  t.push(5, 0.99, 4);
  t.push(4, 0.3, 5);
  t.push(4, 0.3, 6);
  assert.equal(t.selected, 1);
});

test("a single very confident read switches at once", () => {
  const t = new AnswerTracker({ options: 5 });
  assert.equal(t.push(5, 0.99, 1), 5);
});

test("a hand passing through 3 on its way from 2 to 4 does not pick 3", () => {
  const t = new AnswerTracker({ options: 4 });
  t.push(2, 0.9, 1);
  t.push(2, 0.9, 2);
  t.push(3, 0.8, 3);
  t.push(4, 0.9, 4);
  t.push(4, 0.9, 5);
  assert.equal(t.selected, 4);
});

const item = (hands) => ({ type: "realtime.delta.v1alpha", frame_id: 0, content: { object: "img.pose.hands3d", items: hands, kpts_labels: handsContent("one").kpts_labels } });

test("handCount counts straight fingers on a hand from 0 to 5", () => {
  for (let n = 0; n <= 5; n++) assert.equal(handCount(item([fakeHand(n)]).content).count, n);
  assert.equal(handCount(item([fakeHand(3, { thumb: true })]).content).count, 3);
  assert.equal(handCount(item([fakeHand(1, { thumb: true })]).content).count, 1);
});

test("handCount reads the hand that is highest in the frame and skips weak detections", () => {
  assert.equal(handCount(item([fakeHand(5, { y: 0.7 }), fakeHand(2, { y: 0.1 })]).content).count, 2);
  assert.equal(handCount(item([fakeHand(5, { y: 0.1, score: 0.2 }), fakeHand(1, { y: 0.6 })]).content).count, 1);
});

test("handCount reads no hand as zero and never locks on one read", () => {
  assert.deepEqual(handCount({ object: "img.pose.hands3d", items: [] }), { count: 0, p: 0.9 });
  assert.equal(handCount({ items: [{ ...fakeHand(2), kpts_xyz: [[0, 0, 0]] }], kpts_labels: ["wrist"] }), null);
  const t = new AnswerTracker({ options: 4 });
  t.confirm = READERS.hamer.confirm;
  const { count, p } = readEvent(item([fakeHand(2)]));
  assert.equal(t.push(count, p, 1), null);
  assert.equal(t.push(count, p, 2), null);
  assert.equal(t.push(count, p, 3), 2);
});

test("handCount reads recorded HaMeR replies for real photos", () => {
  for (const s of SAMPLES) assert.equal(handCount(s.content).count, s.fingers, s.gesture);
});

test("readEvent reads both a decision and a hand item; the reader choice falls back to the default", () => {
  assert.deepEqual(readEvent(dec("four", 0.8)), { count: 4, p: 0.8 });
  assert.deepEqual(readEvent(item([fakeHand(4)])), { count: 4, p: 0.9 });
  assert.equal(readerId("gemma"), "gemma");
  assert.equal(readerId("toString"), DEFAULT_READER);
  assert.equal(readerId(null), DEFAULT_READER);
  assert.deepEqual(hamerCreate("geopavlakos/hamer"), { type: "session.create", version: "v1alpha", model: "geopavlakos/hamer", method: "pose" });
});
