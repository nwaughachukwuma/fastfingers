import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GatewaySession } from "../public/gateway.js";
import { systemoneCreate, readCount, AnswerTracker } from "../public/fingers.js";

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith("--") ? [a.slice(2), all[i + 1]] : null)).filter(Boolean));
const KEY = process.env.VLMRUN_API_KEY;
const HTTP = (process.env.VLMRUN_GATEWAY || "https://gateway.vlm.run").replace(/\/$/, "");
const DIR = args.dir || "eval-frames";
const MODELS = (args.models || "google/gemma4-26b-a4b-it,google/diffusiongemma-26b-a4b-it").split(",");
const PER_CLASS = Number(args.per || 25);
if (!KEY) {
  console.error("Set VLMRUN_API_KEY first.");
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const items = [];
for (const c of ["0", "1", "2", "3", "4", "5"]) {
  let files = [];
  try {
    files = readdirSync(join(DIR, c)).filter((f) => /\.jpe?g$/i.test(f)).sort();
  } catch {}
  for (const f of files.slice(0, PER_CLASS)) items.push({ label: Number(c), path: join(DIR, c, f) });
}
if (!items.length) {
  console.error(`No frames in ${DIR}/0..5. See README: Accuracy.`);
  process.exit(2);
}

async function mint() {
  const res = await fetch(`${HTTP}/v1/ws/client_secrets`, { method: "POST", headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: JSON.stringify({ expires_after: { anchor: "created_at", seconds: 1800 } }) });
  const data = await res.json();
  if (!res.ok) throw new Error(`mint ${res.status} ${JSON.stringify(data)}`);
  return data.value;
}

async function runModel(model) {
  const secret = await mint();
  const waiters = new Map();
  let frameNo = 0;
  let cost = 0;
  const s = new GatewaySession({
    url: `${HTTP.replace(/^http/, "ws")}/v1/ws/systemone`,
    create: systemoneCreate(model),
    getSecret: async () => secret,
    maxRetries: 0,
    onEvent: (ev) => {
      if (ev.usage?.cost) cost += ev.usage.cost;
      if (ev.type === "decision" || ev.type === "frame.dropped" || (ev.type === "error" && ev.frame != null)) {
        waiters.get(ev.frame)?.(ev.type === "decision" ? ev : null);
        waiters.delete(ev.frame);
      }
      if (ev.type === "error" && ev.frame == null) console.log(`     ${model} error: ${ev.message}`);
    },
  });
  await s.open();
  for (let i = 0; i < 1300 && !s.ready && !s.fatal; i++) await wait(100);
  if (!s.ready) throw new Error(`${model}: no session`);
  const rows = [];
  for (const it of items) {
    const t0 = Date.now();
    s.sendFrame(readFileSync(it.path));
    const f = ++frameNo;
    const ev = await new Promise((r) => {
      waiters.set(f, r);
      setTimeout(() => r(null), 15000);
    });
    const c = ev ? readCount(ev) : null;
    rows.push({ ...it, pred: c?.count ?? null, p: c?.p ?? null, ms: Date.now() - t0 });
  }
  s.close();
  await wait(500);
  return { rows, cost };
}

function report(model, { rows, cost }) {
  const ok = rows.filter((r) => r.pred === r.label).length;
  const game = rows.filter((r) => r.label >= 1);
  const okGame = game.filter((r) => r.pred === r.label).length;
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  console.log(`\n${model}`);
  console.log(`  all frames: ${ok}/${rows.length} = ${((ok / rows.length) * 100).toFixed(1)}%`);
  console.log(`  answer frames (1-5 fingers): ${okGame}/${game.length} = ${((okGame / game.length) * 100).toFixed(1)}%`);
  console.log(`  latency p50 ${ms[Math.floor(ms.length / 2)]} ms, p95 ${ms[Math.floor(ms.length * 0.95)]} ms, cost $${cost.toFixed(4)} ($${(cost / rows.length).toFixed(6)} per read)`);
  console.log("  confusion (row = truth 0..5, columns = predicted 0..5, last = no answer)");
  for (let t = 0; t <= 5; t++) {
    const line = [0, 1, 2, 3, 4, 5].map((p) => rows.filter((r) => r.label === t && r.pred === p).length);
    line.push(rows.filter((r) => r.label === t && r.pred == null).length);
    console.log(`   ${t}: ${line.join("\t")}`);
  }
  const pairs = [];
  const byLabel = {};
  for (const r of rows) (byLabel[r.label] ||= []).push(r);
  for (const list of Object.values(byLabel)) for (let i = 0; i + 1 < list.length; i += 2) pairs.push([list[i], list[i + 1]]);
  let locked = 0;
  let lockedOk = 0;
  for (const [a, b] of pairs) {
    if (a.label === 0) continue;
    const t = new AnswerTracker({ options: 5 });
    t.push(a.pred, a.p, 1);
    t.push(b.pred, b.p, 2);
    if (t.selected != null) {
      locked++;
      if (t.selected === a.label) lockedOk++;
    }
  }
  console.log(`  two-read lock (game rule): ${lockedOk}/${locked} locked answers right, ${pairs.filter((p) => p[0].label > 0).length - locked} pairs left unlocked`);
}

const out = {};
for (const m of MODELS) {
  out[m] = await runModel(m);
  report(m, out[m]);
}
writeFileSync("eval-results.json", JSON.stringify(out, null, 1));
console.log("\nRaw rows: eval-results.json");
