import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { startMock } from "./mock-gateway.mjs";
import { BANK } from "../lib/bank.js";
import { LABELS } from "../public/fingers.js";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const PORT = 8788;
const SITE = `http://127.0.0.1:${PORT}`;
const OUT = new URL("./out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, msg) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${msg}`);
  if (!ok) process.exitCode = 1;
};

const mock = await startMock();
writeFileSync(".dev.vars", `VLMRUN_API_KEY=vlm_test_key\nVLMRUN_MINT_URL=${mock.http}/v1/ws/client_secrets\nGATEWAY_WS=${mock.ws}\n`);
const dev = spawn("npx", ["wrangler", "pages", "dev", "public", "--port", String(PORT), "--ip", "127.0.0.1"], { env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
let devLog = "";
dev.stdout.on("data", (d) => (devLog += d));
dev.stderr.on("data", (d) => (devLog += d));
for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(SITE)).ok) break;
  } catch {}
  await wait(500);
}
const grabbed = (page) =>
  page.evaluate(() => {
    const c = document.getElementById("grab");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
    return h;
  });
const mockState = async () => (await fetch(`${mock.http}/mock/state`)).json();
const inkBox = (page, id) =>
  page.evaluate((id) => {
    const c = document.getElementById(id);
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++)
        if (d[(y * c.width + x) * 4 + 3] > 40) {
          x0 = Math.min(x0, x / c.width);
          x1 = Math.max(x1, (x + 1) / c.width);
          y0 = Math.min(y0, y / c.height);
          y1 = Math.max(y1, (y + 1) / c.height);
        }
    return [x0, y0, x1, y1];
  }, id);
const inked = (page, id) =>
  page.evaluate((id) => {
    const c = document.getElementById(id);
    if (!c.width || !c.height) return 0;
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  }, id);
const drawn = (page, id) => page.waitForFunction((id) => {
  const c = document.getElementById(id);
  if (!c.width || !c.height) return false;
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
  return false;
}, id, { timeout: 8000 }).then(() => true, () => false);
const setLabel = (l) => fetch(`${mock.http}/mock/label/${l}`, { method: "POST" });

let browser;
try {
  const r = await fetch(`${SITE}/api/game/answer`, { method: "POST", body: JSON.stringify({ gameId: "nope_nope_nope", index: 0 }) });
  check(r.status === 404, `unknown game is refused (${r.status})`);
  const early = await (await fetch(`${SITE}/api/game/start`, { method: "POST", body: JSON.stringify({ playerId: "speedrunner01" }) })).json();
  const fast = await fetch(`${SITE}/api/game/answer`, { method: "POST", body: JSON.stringify({ gameId: early.gameId, index: 0, choice: 0, ms: 1 }) });
  check(fast.status === 409, `an answer sent before the timer could end is refused (${fast.status})`);
  check(early.questions.every((q) => q.answer === undefined && q.why === undefined), "start returns questions without answers");

  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ["camera"] });
  await ctx.addInitScript(() => {
    window.__cd = [];
    let last = 1;
    const tick = () => {
      const box = document.getElementById("countdown");
      const num = document.getElementById("cdNum");
      if (box && num && !box.classList.contains("hidden") && /^[0-9]$/.test(num.textContent)) {
        const o = Number(getComputedStyle(num).opacity);
        if (last < 0.6 && o >= 0.6) window.__cd.push(num.textContent);
        last = o;
      } else last = 0;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const secrets = [];
  page.on("response", async (r) => {
    if (!r.url().includes("/api/")) return;
    const text = await r.text().catch(() => "");
    if (text.includes("ek_") || text.includes("vlm_test_key")) secrets.push(r.url());
  });
  page.on("websocket", (ws) => {
    check(/^ws:\/\/127\.0\.0\.1:8788\/api\/(reader|hands)$/.test(ws.url()), `the browser opens its socket to the site only (${ws.url()})`);
    ws.on("framereceived", (f) => typeof f.payload === "string" && (f.payload.includes("ek_") || f.payload.includes("vlm_test_key")) && secrets.push("socket"));
  });
  await page.goto(SITE);
  await page.waitForSelector("#tour:not(.hidden)");
  check((await page.textContent("#topLabel")) === "KNOWLEDGE SPRINT", "top label says KNOWLEDGE SPRINT");
  check((await page.textContent("#tourTitle")) === "Fingers are your answers.", "tour card 1 says Fingers are your answers.");
  await page.screenshot({ path: `${OUT}01_tour.png` });
  await page.click("#tourNext");
  await page.click("#tourNext");
  check((await page.textContent("#tourTitle")) === "Answer explanations.", "tour card 3 says Answer explanations.");
  await page.click("#tourNext");
  await page.waitForSelector("#home:not(.hidden)");
  check((await page.textContent("#home small")) === "Free to play. Your video frames are not stored.", "home says video frames are not stored");
  await page.screenshot({ path: `${OUT}02_home.png` });
  await page.click("#home .btn");
  await page.waitForSelector("#setup:not(.hidden)");
  await setLabel("two");
  await page.waitForFunction(() => !document.getElementById("startBtn").disabled, null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById("setupChip").textContent.includes("2"), null, { timeout: 5000 });
  check(true, "setup shows the live finger count (I see 2)");
  check(await drawn(page, "handsSetup"), "setup highlights the hand over the camera");
  const box = await inkBox(page, "handsSetup");
  const want = [0.4, 0.25, 0.6, 0.65];
  check(box.every((v, i) => Math.abs(v - want[i]) < 0.03), `the highlight covers the hand and leaves out a weak mask (${box.map((v) => v.toFixed(2)).join(", ")})`);
  await fetch(`${mock.http}/mock/stall`, { method: "POST" });
  for (let i = 0; i < 40 && !(await mockState()).hands.stalls; i++) await page.waitForTimeout(50);
  let lit = 0;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100);
    lit += (await inked(page, "handsSetup")) > 0;
  }
  const stalled = (await mockState()).hands;
  check(stalled.stalls === 1 && lit === 20 && stalled.busyDrops === 0, `the highlight stays on while one frame is slow to return (on in ${lit} of 20 samples, ${stalled.busyDrops} busy drops)`);
  await fetch(`${mock.http}/mock/moving/on`, { method: "POST" });
  await page.waitForTimeout(1000);
  const drift = await page.evaluate(async () => {
    const c = document.getElementById("handsSetup");
    const g = c.getContext("2d", { willReadFrequently: true });
    const off = [];
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      const truth = 0.5 + 0.25 * Math.sin((2 * Math.PI * Date.now()) / 2500);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      let n = 0;
      for (let y = 0; y < c.height; y += 4) for (let x = 0; x < c.width; x += 4) if (d[(y * c.width + x) * 4 + 3] > 40) (sum += x), n++;
      if (n) off.push(Math.abs(sum / n / c.width - truth));
      await new Promise((r) => setTimeout(r, 40));
    }
    return { seen: off.length, mean: off.reduce((a, b) => a + b, 0) / (off.length || 1) };
  });
  await fetch(`${mock.http}/mock/moving/off`, { method: "POST" });
  check(drift.seen >= 55 && drift.mean < 0.03, `the highlight stays on a moving hand (${(drift.mean * 100).toFixed(1)}% of the frame width behind on average, ${drift.seen} of 60 samples lit)`);
  await page.waitForTimeout(400);
  await page.fill("#nameInput", "Test Pilot");
  await page.screenshot({ path: `${OUT}03_setup.png` });
  await setLabel("none");
  await page.click("#startBtn");
  await page.waitForSelector("#countdown:not(.hidden)");
  await page.screenshot({ path: `${OUT}04_countdown.png` });

  await page.waitForSelector("#countdown.hidden", { state: "attached", timeout: 15000 });
  const pops = await page.evaluate(() => window.__cd.splice(0).join(""));
  check(pops === "54321", `countdown shows each number once, in order (${pops})`);

  const plan = ["switch", "right", "right", "wrong", "right", "none", "right", "right", "right", "right"];
  let expected = 0;
  for (let i = 0; i < 10; i++) {
    await page.waitForFunction((n) => document.getElementById("qNum").textContent === String(n) && document.getElementById("preview").classList.contains("hidden") && document.getElementById("countdown").classList.contains("hidden") && document.getElementById("qText").textContent.length > 0, i + 1, { timeout: 20000 });
    const text = await page.textContent("#qText");
    const q = BANK.find((b) => b.prompt === text);
    const shown = await page.$$eval("#options .txt", (els) => els.map((e) => e.textContent));
    const rightAt = shown.indexOf(q.options[q.answer]);
    const right = LABELS[rightAt + 1];
    const wrong = LABELS[((rightAt + 1) % q.options.length) + 1];
    const step = plan[i];
    if (i === 1) {
      const first = await grabbed(page);
      await wait(700);
      check(first !== (await grabbed(page)), "frames sent during a question are fresh camera frames");
      check(await drawn(page, "handsPip"), "the hand is highlighted on the small camera view during a question");
    }
    if (step === "switch") {
      await setLabel(wrong);
      await page.waitForSelector("#options .opt.sel");
      await page.screenshot({ path: `${OUT}05_question_selected.png` });
      await wait(1200);
      await setLabel(right);
    } else if (step === "right") await setLabel(right);
    else if (step === "wrong") await setLabel(wrong);
    else await setLabel("none");
    if (step === "switch" || step === "right") expected++;
    await page.waitForSelector("#preview:not(.hidden)", { timeout: 12000 });
    const sel = await page.$$eval("#options .opt", (els) => els.findIndex((e) => e.classList.contains("right")));
    check(sel === rightAt, `Q${i + 1} (${step}): preview marks option ${sel + 1} as right`);
    const title = await page.textContent("#pvTitle");
    const want = step === "none" ? "No answer seen." : step === "wrong" ? "Memory made." : "Sharp thinking!";
    check(title.startsWith(want), `Q${i + 1}: preview says "${title.trim()}"`);
    if (i === 0) await page.screenshot({ path: `${OUT}06_preview_right.png` });
    if (step === "wrong") await page.screenshot({ path: `${OUT}07_preview_wrong.png` });
    await setLabel("none");
  }
  await page.waitForSelector("#results:not(.hidden)", { timeout: 20000 });
  const score = await page.textContent("#rCorrect");
  check(score === String(expected), `results show ${score}/10, expected ${expected}/10`);
  await page.screenshot({ path: `${OUT}08_results.png`, fullPage: true });
  await wait(500);
  const s = await (await fetch(`${mock.http}/mock/state`)).json();
  check(s.maxOpen <= 1, `at most one gateway socket open at a time (max ${s.maxOpen})`);
  check(s.open === 0, `socket closed after the game (open ${s.open})`);
  check(s.inflightViolations === 0, `one frame in flight at a time (violations ${s.inflightViolations})`);
  check(s.creates.length > 0 && s.creates.every((c) => c.model === "google/gemma4-26b-a4b-it" && c.detail === "auto"), "answers are read by Gemma 4 26B at detail auto");
  check(s.hands.creates.length > 0 && s.hands.creates.every((c) => c.model === "facebook/sam3.1" && c.method === "segment" && c.method_params.prompt === "hand"), "hand tracking runs on SAM 3.1 with the prompt hand");
  check(s.hands.maxOpen <= 1 && s.hands.open === 0, `one hand tracking socket per game, closed at the end (max ${s.hands.maxOpen}, open ${s.hands.open})`);
  check(s.hands.rateDrops === 0, `hand tracking frames stay under the session rate (${s.hands.reads} reads, ${s.hands.rateDrops} rate drops)`);
  check((await inked(page, "handsPip")) === 0, "the hand highlight is cleared after the game");
  console.log(`     reads sent during setup and game: ${s.reads}`);
  await page.click("#results a[href='#/leaderboard']");
  await page.waitForSelector("#boardBody tr.you");
  check(await page.isHidden("#pager"), "leaderboard hides Previous and Next when one page holds every score");
  const me = await page.textContent("#meLine");
  check(me.includes(`${expected}/10`), `leaderboard shows your best: "${me}"`);
  await page.screenshot({ path: `${OUT}09_leaderboard.png`, fullPage: true });
  check((await page.getAttribute("#results .btn", "href")) === "#/play", "Play again starts a game directly");
  await page.click("#board a[href='#/progress']");
  await page.waitForSelector("#pBody:not(.hidden)");
  const stats = await page.$$eval("#progress .stats b", (els) => els.map((e) => e.textContent).join(" "));
  check(stats.startsWith(`1 ${expected}/10 ${expected * 10}% 1`), `progress shows sprints, best, accuracy and streak (${stats})`);
  const standing = await page.textContent("#pStanding");
  check(/ranks #\d+ of \d+ results? from \d+ players?\. Top \d+%/.test(standing), `progress shows where you stand: "${standing}"`);
  check((await page.$$("#pList li")).length === 1 && (await page.textContent("#pName")) === "Playing as Test Pilot", "progress lists the sprint under your name");
  await page.screenshot({ path: `${OUT}11_progress.png`, fullPage: true });
  await page.click("#menuBtn");
  await page.click("#menuList a[href='#/leaderboard']");
  await page.waitForSelector("#board:not(.hidden)");
  await page.click("#board a[href='#/']");
  await page.waitForSelector("#home:not(.hidden)");
  await setLabel("none");
  await page.click("#home .btn");
  await page.waitForSelector("#countdown:not(.hidden)", { timeout: 15000 });
  check(await page.isHidden("#setup"), "after the first game, play skips the name and how-to screen");
  await page.waitForFunction(() => document.getElementById("cdNum").textContent === "3", null, { timeout: 15000 });
  await page.screenshot({ path: `${OUT}10_play_again_countdown.png` });
  await page.waitForFunction(() => document.getElementById("countdown").classList.contains("hidden") && document.getElementById("qText").textContent.length > 0, null, { timeout: 15000 });
  const again = await page.evaluate(() => window.__cd.splice(0).join(""));
  check(again === "54321", `second game starts with the same clean countdown (${again})`);
  check((await page.evaluate(() => localStorage.getItem("snaq-live:name"))) === "Test Pilot", "the name is kept for the next game");
  await fetch(`${mock.http}/mock/provisioning/on`, { method: "POST" });
  await setLabel("four");
  await page.click("#menuBtn");
  await page.click("#menuList a[href='#/setup']");
  await page.waitForSelector("#setup:not(.hidden)");
  const ready = await page.waitForFunction(() => !document.getElementById("startBtn").disabled, null, { timeout: 15000 }).then(() => true, () => false);
  check(ready, "opening Your name during a game stops the game and the get-ready screen works");
  const sees = await page.waitForFunction(() => document.getElementById("setupChip").textContent.includes("4"), null, { timeout: 8000 }).then(() => true, () => false);
  check(sees && (await inked(page, "handsSetup")) === 0, "the answer reader works when hand tracking is not available");
  await fetch(`${mock.http}/mock/provisioning/off`, { method: "POST" });
  await page.screenshot({ path: `${OUT}12_setup_no_tracking.png` });
  check(secrets.length === 0, `no key or secret reaches the browser ${secrets.join(" | ")}`);
  check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
} catch (e) {
  check(false, `e2e crashed: ${e.message}`);
  console.log(devLog.slice(-2000));
} finally {
  await browser?.close();
  try {
    process.kill(-dev.pid);
  } catch {}
  await Promise.race([mock.close(), wait(2000)]);
  writeFileSync(".dev.vars", "");
  process.exit(process.exitCode ?? 0);
}
