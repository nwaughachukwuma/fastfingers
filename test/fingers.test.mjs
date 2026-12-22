import test from "node:test";
import assert from "node:assert/strict";
import { readCount, AnswerTracker, systemoneCreate, LABELS, DEFINITIONS } from "../public/fingers.js";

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
