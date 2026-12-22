import test from "node:test";
import assert from "node:assert/strict";
import { BANK, CHOICES, pickQuestions, publicQuestion, optionOrder, shownAnswer } from "../lib/bank.js";
import { dayStreak } from "../lib/server.js";

test("every question has 2 to 5 options and a valid answer", () => {
  const ids = new Set();
  for (const q of BANK) {
    assert.ok(!ids.has(q.id), q.id);
    ids.add(q.id);
    assert.ok(q.options.length >= 2 && q.options.length <= 5, q.id);
    assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length, q.id);
    assert.ok(q.why.length > 10, q.id);
    assert.equal(new Set(q.options).size, q.options.length, q.id);
  }
});

test("a game gets 10 different questions and no answers leak", () => {
  const qs = pickQuestions(10);
  assert.equal(new Set(qs.map((q) => q.id)).size, 10);
  for (const q of qs.map((q) => publicQuestion(q, "game"))) {
    assert.equal(q.answer, undefined);
    assert.equal(q.why, undefined);
  }
});

test("the bank holds the snaq facts and every game mixes both kinds", () => {
  assert.ok(BANK.length >= 163, String(BANK.length));
  const qs = pickQuestions(10);
  const multi = qs.filter((q) => q.options.length > 2).length;
  assert.equal(multi, 5);
});

test("options are shuffled per game and the answer follows its text", () => {
  const seen = new Map();
  for (const q of BANK) {
    for (let g = 0; g < 40; g++) {
      const seed = `game-${g}`;
      const order = optionOrder(q, seed);
      assert.deepEqual(order.slice().sort(), q.options.map((_, i) => i), q.id);
      assert.deepEqual(order, optionOrder(q, seed), q.id);
      const shown = publicQuestion(q, seed);
      assert.equal(shown.options[shownAnswer(q, seed)], q.options[q.answer], q.id);
      const at = seen.get(q.id) || new Set();
      at.add(shownAnswer(q, seed));
      seen.set(q.id, at);
    }
  }
  for (const q of BANK) assert.equal(seen.get(q.id).size, q.options.length, `${q.id} answer never moves to every slot`);
  const q = CHOICES[0];
  assert.ok(new Set(Array.from({ length: 20 }, (_, g) => optionOrder(q, `g${g}`).join(""))).size > 5);
});

test("day streak counts back from today or yesterday", () => {
  assert.equal(dayStreak([], 100), 0);
  assert.equal(dayStreak([100], 100), 1);
  assert.equal(dayStreak([99, 98, 97, 95], 100), 3);
  assert.equal(dayStreak([100, 99, 97], 100), 2);
  assert.equal(dayStreak([98, 97], 100), 0);
});
