import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { startMock } from "./mock-gateway.mjs";
import { BANK } from "../lib/bank.js";
import { GatewaySession } from "../public/gateway.js";
import { readCount, AnswerTracker, LABELS } from "../public/fingers.js";
import { handIds } from "../public/hands.js";

const PORT = 8789;
const SITE = `http://127.0.0.1:${PORT}`;
const FRAME = readFileSync(new URL("./frame.jpg", import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, msg) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${msg}`);
  if (!ok) process.exitCode = 1;
};
const post = async (path, body) => {
  const r = await fetch(SITE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

const mock = await startMock();
writeFileSync(".dev.vars", `VLMRUN_API_KEY=vlm_test_key\nVLMRUN_MINT_URL=${mock.http}/v1/ws/client_secrets\nGATEWAY_WS=${mock.ws}\nSESSIONS_PER_IP_HOUR=3\n`);
const dev = spawn("npx", ["wrangler", "pages", "dev", "public", "--port", String(PORT), "--ip", "127.0.0.1"], { env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: "ignore", detached: true });
for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(SITE)).ok) break;
  } catch {}
  await wait(500);
}
const READER = `ws://127.0.0.1:${PORT}/api/reader`;
async function probe(url = READER) {
  const events = [];
  let decide;
  const s = new GatewaySession({
    url,
    maxRetries: 0,
    onEvent: (ev) => {
      events.push(JSON.stringify(ev));
      if (ev.type === "decision" || ev.type === "realtime.delta.v1alpha") decide?.(ev);
    },
  });
  await s.open();
  for (let i = 0; i < 40 && !s.ready && s.wanted; i++) await wait(100);
  const live = s.ready;
  let read = null;
  if (live) {
    const got = new Promise((r) => {
      decide = r;
      setTimeout(() => r(null), 3000);
    });
    s.sendFrame(FRAME);
    const ev = await got;
    read = ev?.type === "decision" ? readCount(ev) : ev;
  }
  s.close();
  await wait(300);
  return { live, read, events };
}
const setLabel = (l) => fetch(`${mock.http}/mock/label/${l}`, { method: "POST" });

try {
  const html = await (await fetch(SITE)).text();
  check(html.includes("Answer with your") && html.includes("app.js"), "the page and app script are served");
  const gone = await post("/api/session", {});
  check(!gone.body.secret && !JSON.stringify(gone.body).includes("ek_"), `no route hands a secret to the browser (${gone.status})`);
  const plain = await fetch(`${SITE}/api/reader`);
  check(plain.status === 426, `the reader takes sockets only (${plain.status})`);

  const playerId = "player_e2e_0001";
  const start = await post("/api/game/start", { playerId, name: "<b>Ada</b> L." });
  check(start.status === 200 && start.body.questions.length === 10, "start returns 10 questions");
  check(!/[<>]/.test(start.body.name), `name is cleaned: "${start.body.name}"`);

  let frameNo = 0;
  const waiters = new Map();
  const tracker = new AnswerTracker();
  let live = true;
  let sending = false;
  let tag = 0;
  const seen = [];
  const session = new GatewaySession({
    url: `${READER}`,
    onStatus: (s) => {
      if (s === "live") frameNo = 0;
    },
    onEvent: (ev) => {
      seen.push(JSON.stringify(ev));
      if (ev.type === "decision" || ev.type === "frame.dropped") {
        waiters.get(ev.frame)?.(ev.type === "decision" ? ev : null);
        waiters.delete(ev.frame);
      }
    },
  });
  await session.open();
  for (let i = 0; i < 50 && !session.ready; i++) await wait(100);
  check(session.ready, "the reader is live through the site, with no secret in the browser");
  (async () => {
    while (live) {
      if (!sending || !session.ready) {
        await wait(30);
        continue;
      }
      const t = tag;
      const at = performance.now();
      session.sendFrame(FRAME);
      const f = ++frameNo;
      const ev = await new Promise((r) => {
        waiters.set(f, r);
        setTimeout(() => r(null), 3000);
      });
      if (ev && t === tag) {
        const c = readCount(ev);
        if (c) tracker.push(c.count, c.p, at);
      }
    }
  })();

  await wait(start.body.timing.startCountdownMs);
  const plan = ["switch", "right", "right", "wrong", "right", "none", "right", "right", "right", "right"];
  let expected = 0;
  let moved = 0;
  for (let i = 0; i < 10; i++) {
    const q = BANK.find((b) => b.id === start.body.questions[i].id);
    const shown = start.body.questions[i].options;
    const rightAt = shown.indexOf(q.options[q.answer]);
    if (shown.join("|") !== q.options.join("|")) moved++;
    const right = LABELS[rightAt + 1];
    const wrongCount = ((rightAt + 1) % q.options.length) + 1;
    const wrong = LABELS[wrongCount];
    tag++;
    tracker.reset(q.options.length, performance.now());
    sending = true;
    const step = plan[i];
    if (step === "switch") {
      await setLabel(wrong);
      await wait(1500);
      check(tracker.selected === wrongCount, `Q1 first follows the wrong pick (${tracker.selected})`);
      await setLabel(right);
      await wait(3500);
    } else {
      await setLabel(step === "right" ? right : step === "wrong" ? wrong : "none");
      await wait(5000);
    }
    sending = false;
    tag++;
    if (step === "switch" || step === "right") expected++;
    const ans = await post("/api/game/answer", { gameId: start.body.gameId, index: i, choice: tracker.choiceIndex, ms: tracker.elapsedMs });
    const ok = step === "none" ? ans.body.choice === null && !ans.body.correct : (step === "wrong") !== ans.body.correct;
    check(ans.status === 200 && ok && ans.body.answer === rightAt && ans.body.why === q.why, `Q${i + 1} ${step}: showed ${tracker.selected ?? "nothing"}, correct=${ans.body.correct}`);
    if (i === 0) {
      const again = await post("/api/game/answer", { gameId: start.body.gameId, index: 0, choice: rightAt, ms: 1 });
      check(again.status === 409, "the same question cannot be answered twice");
    }
    await setLabel("none");
    await wait(start.body.timing.previewMs);
  }
  live = false;
  session.close();
  const fin = await post("/api/game/finish", { gameId: start.body.gameId });
  check(fin.body.correct === expected && fin.body.rank === 1, `finish scores ${fin.body.correct}/10 (expected ${expected}), rank ${fin.body.rank}, avg ${fin.body.avgMs} ms`);
  const late = await post("/api/game/answer", { gameId: start.body.gameId, index: 9, choice: 0, ms: 1 });
  check(late.status === 409, "a finished game takes no more answers");
  const board = await (await fetch(`${SITE}/api/leaderboard?playerId=${playerId}`)).json();
  check(board.top[0]?.you && board.me?.rank === 1 && board.me.games === 1, `leaderboard lists the game as yours: ${JSON.stringify(board.top[0])}`);
  check(moved >= 3, `options are shuffled for this game (${moved} of 10 questions reordered)`);
  check(start.body.questions.filter((q) => q.options.length > 2).length === 5, "the game mixes 5 multiple-choice and 5 true/false questions");
  const empty = await (await fetch(`${SITE}/api/progress?playerId=nobody_here_0001`)).json();
  check(empty.sprints === 0 && empty.rank === null && empty.entries.length === 0, "progress is empty for a new player");
  const prog = await (await fetch(`${SITE}/api/progress?playerId=${playerId}`)).json();
  check(prog.sprints === 1 && prog.best.correct === expected && prog.accuracy === expected * 10 && prog.streak === 1 && prog.rank === 1 && prog.results === 1 && prog.players === 1 && prog.topPct === 100 && prog.entries.length === 1 && prog.name === "Ada L.", `progress tracks the sprint: ${JSON.stringify({ ...prog, entries: prog.entries.length })}`);
  await wait(300);
  check(mock.state.open === 0 && mock.state.maxOpen === 1, `one socket per game, closed at the end (max ${mock.state.maxOpen}, open ${mock.state.open})`);
  check(mock.state.inflightViolations === 0, `one frame in flight at a time (${mock.state.reads} reads in ${10} questions)`);
  check(mock.state.creates.every((c) => c.model === "google/gemma4-26b-a4b-it" && c.detail === "auto" && c.max_inflight === 1), "the server writes the session: Gemma 4 26B, detail auto, one frame in flight");
  check(!seen.some((e) => e.includes("ek_") || e.includes("vlm_test_key")), `no key or secret in ${seen.length} reader events`);

  await fetch(`${mock.http}/mock/redirect/on`, { method: "POST" });
  const hop = await probe();
  await fetch(`${mock.http}/mock/redirect/off`, { method: "POST" });
  check(hop.live && hop.read?.count === 0 && mock.state.redirects === 1 && !hop.events.some((e) => e.includes("redirect") || e.includes("ek_")), "an edge redirect is followed on the server and hidden from the browser");
  const HANDS = `ws://127.0.0.1:${PORT}/api/hands`;
  check((await fetch(`${SITE}/api/hands`)).status === 426, "hand tracking takes sockets only");
  await setLabel("three");
  const hands = await probe(HANDS);
  const made = mock.state.hands.creates.at(-1);
  check(hands.live && handIds(hands.read?.content).size === 1 && hands.read.content.mask.data.startsWith("data:image/png;base64,") && made?.model === "facebook/sam3.1" && made.method === "segment" && made.method_params.prompt === "hand" && made.version === "v1alpha", "hand tracking opens SAM 3.1 on the Realtime socket and returns a hand mask");
  check(!hands.events.some((e) => e.includes("ek_") || e.includes("vlm_test_key")), "no key or secret in hand tracking events");
  await fetch(`${mock.http}/mock/provisioning/on`, { method: "POST" });
  const cold = await probe(HANDS);
  await fetch(`${mock.http}/mock/provisioning/off`, { method: "POST" });
  check(!cold.live && cold.events.some((e) => e.includes("model_provisioning_error")), "a SAM 3.1 cold start closes hand tracking only");
  const handsThird = await probe(HANDS);
  const handsLimited = await probe(HANDS);
  check(handsThird.live && !handsLimited.live && handsLimited.events.some((e) => e.includes("reader.refused")), "hand tracking has its own per-IP limit");
  await setLabel("none");
  const third = await probe();
  check(third.live, "a third reader inside the limit opens, so hand tracking does not use up reader plays");
  const limited = await probe();
  check(!limited.live && limited.events.some((e) => e.includes("reader.refused") && e.includes("this hour")), "per-IP reader limit holds and says why");
} catch (e) {
  check(false, `crashed: ${e.stack}`);
} finally {
  try {
    process.kill(-dev.pid);
  } catch {}
  await Promise.race([mock.close(), wait(2000)]);
  writeFileSync(".dev.vars", "");
  process.exit(process.exitCode ?? 0);
}
