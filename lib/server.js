import { BANK, byId, pickQuestions, publicQuestion, shownAnswer, QUESTIONS_PER_GAME } from "./bank.js";
import { systemoneCreate } from "../public/fingers.js";
import { handsCreate, HANDS_MODEL } from "../public/hands.js";

export const TIMING = { startCountdownMs: 5000, questionMs: 5000, previewMs: 3500 };
export const MINT_URL = "https://gateway.vlm.run/v1/ws/client_secrets";
export const GATEWAY_WS = "wss://gateway.vlm.run";
export const DEFAULT_MODEL = "google/gemma4-26b-a4b-it";

export const MAX_FRAME_BYTES = 400_000;
const PASS_CLOSE_CODES = new Set([1000, 1008, 1011, 1013]);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export async function readJson(request) {
  try {
    return (await request.json()) ?? {};
  } catch {
    return {};
  }
}

export async function ipHash(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
  const data = new TextEncoder().encode(`${env.IP_SALT || "gw-fastfingers"}:${ip}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function limits(env) {
  const n = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  return {
    sessionsPerIpHour: n(env.SESSIONS_PER_IP_HOUR, 30),
    sessionsPerDay: n(env.SESSIONS_PER_DAY, 5000),
    gamesPerIpHour: n(env.GAMES_PER_IP_HOUR, 60),
    secretSeconds: n(env.SECRET_SECONDS, 900),
  };
}

export const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function cleanName(name, playerId) {
  const s = String(name ?? "").replace(/<[^>]*>/g, "").replace(/[^\p{L}\p{N} _.-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 24);
  return s.length >= 2 ? s : `Player ${String(playerId).slice(0, 6).toUpperCase()}`;
}

export async function mintSecret(env, seconds, fetchImpl = fetch) {
  const res = await fetchImpl(env.VLMRUN_MINT_URL || MINT_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${env.VLMRUN_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ expires_after: { anchor: "created_at", seconds } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.value !== "string" || !data.value.startsWith("ek_")) {
    const err = new Error(`mint failed ${res.status}`);
    err.status = res.status === 429 ? 429 : 502;
    throw err;
  }
  return data;
}

async function dial(url, secret, fetchImpl) {
  const res = await fetchImpl(url.replace(/^ws/, "http"), { headers: { upgrade: "websocket", "sec-websocket-protocol": `vlmrun.realtime, vlmrun.bearer.${secret}` } });
  if (!res.webSocket) throw new Error(`reader ${res.status}`);
  res.webSocket.accept();
  return res.webSocket;
}

function relay(client, first, { create, secret, fetchImpl, maxMs }) {
  let up = null;
  let done = false;
  const finish = (code, reason) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try {
      up?.close(1000);
    } catch {}
    try {
      client.close(code, reason);
    } catch {}
  };
  const timer = setTimeout(() => finish(1000, "time limit"), maxMs);
  const attach = (ws) => {
    up = ws;
    ws.addEventListener("message", async (m) => {
      if (ws !== up || done || typeof m.data !== "string") return;
      let ev;
      try {
        ev = JSON.parse(m.data);
      } catch {
        return;
      }
      if (ev.type !== "session.redirect") return client.send(m.data);
      up = null;
      try {
        ws.close(1000);
      } catch {}
      try {
        attach(await dial(ev.url, ev.client_secret, fetchImpl));
      } catch {
        try {
          if (!ev.fallback) throw new Error("no fallback");
          attach(await dial(ev.fallback, secret, fetchImpl));
        } catch {
          finish(1011, "reader unavailable");
        }
      }
    });
    ws.addEventListener("close", (e) => ws === up && finish(PASS_CLOSE_CODES.has(e.code) ? e.code : 1011, "reader closed"));
    ws.addEventListener("error", () => ws === up && finish(1011, "reader error"));
    ws.send(create);
  };
  client.addEventListener("message", (m) => {
    if (done || !up) return;
    if (typeof m.data === "string") {
      if (m.data.length < 100 && m.data.includes('"session.close"')) up.send('{"type":"session.close"}');
      return;
    }
    const size = m.data.byteLength ?? m.data.size;
    if (size > MAX_FRAME_BYTES) return;
    if (m.data instanceof ArrayBuffer) return up.send(m.data);
    const target = up;
    m.data.arrayBuffer().then((buf) => target === up && !done && up.send(buf));
  });
  client.addEventListener("close", () => finish(1000, "bye"));
  client.addEventListener("error", () => finish(1011, "bye"));
  attach(first);
}

const SOCKETS = {
  reader: { tag: "", path: "/v1/ws/systemone", create: (env) => systemoneCreate(env.SYSTEMONE_MODEL || DEFAULT_MODEL), busy: "The answer reader is busy. Try again in a moment." },
  hands: { tag: "h:", path: "/v1/ws", create: (env) => handsCreate(env.HANDS_MODEL || HANDS_MODEL), busy: "Hand tracking is busy." },
};

export const openReader = (ctx) => openSocket(ctx, SOCKETS.reader);
export const openHands = (ctx) => openSocket(ctx, SOCKETS.hands);

async function openSocket({ request, env, now = Date.now(), fetchImpl = fetch }, kind) {
  if ((request.headers.get("upgrade") || "").toLowerCase() !== "websocket") return json(426, { error: "Use a WebSocket." });
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  try {
    server.binaryType = "arraybuffer";
  } catch {}
  const accepted = () => new Response(null, { status: 101, webSocket: client });
  const refuse = (message) => {
    server.send(JSON.stringify({ type: "reader.refused", message }));
    server.close(1008, "refused");
    return accepted();
  };
  if (!env.VLMRUN_API_KEY) return refuse("The game is not set up yet.");
  const lim = limits(env);
  const ip = kind.tag + (await ipHash(request, env));
  const db = env.DB;
  await db.prepare("DELETE FROM mints WHERE at < ?").bind(now - DAY).run();
  const [{ n: mine }, { n: all }] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM mints WHERE ip_hash = ? AND at > ?").bind(ip, now - HOUR).first(),
    db.prepare(`SELECT COUNT(*) AS n FROM mints WHERE at > ? AND ip_hash ${kind.tag ? "" : "NOT "}LIKE 'h:%'`).bind(now - DAY).first(),
  ]);
  if (mine >= lim.sessionsPerIpHour) return refuse("You have played a lot this hour. Try again later.");
  if (all >= lim.sessionsPerDay) return refuse("Today's free plays are used up. Come back tomorrow.");
  let secret;
  let upstream;
  try {
    secret = (await mintSecret(env, lim.secretSeconds, fetchImpl)).value;
    upstream = await dial(`${env.GATEWAY_WS || GATEWAY_WS}${kind.path}`, secret, fetchImpl);
  } catch {
    return refuse(kind.busy);
  }
  await db.prepare("INSERT INTO mints (ip_hash, at) VALUES (?, ?)").bind(ip, now).run();
  relay(server, upstream, { create: JSON.stringify(kind.create(env)), secret, fetchImpl, maxMs: lim.secretSeconds * 1000 });
  return accepted();
}

export async function startGame({ request, env, now = Date.now(), rand = Math.random }) {
  const body = await readJson(request);
  if (!ID_RE.test(body.playerId || "")) return json(400, { error: "Missing player id." });
  const ip = await ipHash(request, env);
  const lim = limits(env);
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM games WHERE ip_hash = ? AND created_at > ?").bind(ip, now - HOUR).first();
  if (n >= lim.gamesPerIpHour) return json(429, { error: "You have played a lot this hour. Try again later." });
  const qs = pickQuestions(QUESTIONS_PER_GAME, rand);
  const id = crypto.randomUUID().replace(/-/g, "");
  const name = cleanName(body.name, body.playerId);
  const country = request.cf?.country || null;
  await env.DB.prepare("INSERT INTO games (id, player_id, name, country, ip_hash, question_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, body.playerId, name, country, ip, JSON.stringify(qs.map((q) => q.id)), now)
    .run();
  return json(200, { gameId: id, name, questions: qs.map((q) => publicQuestion(q, id)), timing: TIMING });
}

export function minElapsedForAnswer(index) {
  return TIMING.startCountdownMs * 0.6 + index * (TIMING.questionMs + TIMING.previewMs) * 0.6 + TIMING.questionMs * 0.6;
}

export async function submitAnswer({ request, env, now = Date.now() }) {
  const body = await readJson(request);
  const { gameId, index } = body;
  if (!ID_RE.test(gameId || "") || !Number.isInteger(index) || index < 0 || index >= QUESTIONS_PER_GAME) return json(400, { error: "Bad answer." });
  const game = await env.DB.prepare("SELECT * FROM games WHERE id = ?").bind(gameId).first();
  if (!game) return json(404, { error: "Game not found." });
  if (game.finished_at) return json(409, { error: "Game already finished." });
  const ids = JSON.parse(game.question_ids);
  const q = byId.get(ids[index]);
  const { n: answered } = await env.DB.prepare("SELECT COUNT(*) AS n FROM answers WHERE game_id = ?").bind(gameId).first();
  if (answered !== index) return json(409, { error: "Answer the questions in order." });
  if (now - game.created_at < minElapsedForAnswer(index)) return json(409, { error: "Too fast." });
  const choice = Number.isInteger(body.choice) && body.choice >= 0 && body.choice < q.options.length ? body.choice : null;
  const ms = choice == null ? null : Math.max(0, Math.min(TIMING.questionMs, Math.round(Number(body.ms) || TIMING.questionMs)));
  const answer = shownAnswer(q, gameId);
  const correct = choice === answer ? 1 : 0;
  await env.DB.prepare("INSERT INTO answers (game_id, idx, choice, correct, ms, at) VALUES (?, ?, ?, ?, ?, ?)").bind(gameId, index, choice, correct, ms, now).run();
  return json(200, { correct: !!correct, answer, choice, why: q.why });
}

export async function finishGame({ request, env, now = Date.now() }) {
  const { gameId } = await readJson(request);
  if (!ID_RE.test(gameId || "")) return json(400, { error: "Bad game." });
  const game = await env.DB.prepare("SELECT * FROM games WHERE id = ?").bind(gameId).first();
  if (!game) return json(404, { error: "Game not found." });
  const rows = (await env.DB.prepare("SELECT * FROM answers WHERE game_id = ? ORDER BY idx").bind(gameId).all()).results;
  if (rows.length !== QUESTIONS_PER_GAME) return json(409, { error: "Game not complete." });
  const correct = rows.reduce((s, r) => s + r.correct, 0);
  const times = rows.filter((r) => r.correct && r.ms != null).map((r) => r.ms);
  const avgMs = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : TIMING.questionMs;
  if (!game.finished_at) {
    await env.DB.prepare("UPDATE games SET finished_at = ?, correct = ?, total = ?, avg_ms = ? WHERE id = ?").bind(now, correct, QUESTIONS_PER_GAME, avgMs, gameId).run();
  }
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM games WHERE finished_at IS NOT NULL AND (correct > ? OR (correct = ? AND avg_ms < ?))").bind(correct, correct, avgMs).first();
  return json(200, { correct, total: QUESTIONS_PER_GAME, avgMs, rank: n + 1 });
}

export async function leaderboard({ request, env }) {
  const url = new URL(request.url);
  const page = Math.max(1, Math.min(50, parseInt(url.searchParams.get("page") || "1", 10) || 1));
  const size = 15;
  const playerId = url.searchParams.get("playerId") || "";
  const rows = (
    await env.DB.prepare("SELECT player_id, name, country, correct, total, avg_ms FROM games WHERE finished_at IS NOT NULL ORDER BY correct DESC, avg_ms ASC, finished_at ASC LIMIT ? OFFSET ?")
      .bind(size + 1, (page - 1) * size)
      .all()
  ).results;
  const top = rows.slice(0, size).map((r, i) => ({ rank: (page - 1) * size + i + 1, name: r.name, country: r.country, correct: r.correct, total: r.total, avgMs: r.avg_ms, you: !!playerId && r.player_id === playerId }));
  let me = null;
  if (ID_RE.test(playerId)) {
    const best = await env.DB.prepare("SELECT correct, total, avg_ms FROM games WHERE player_id = ? AND finished_at IS NOT NULL ORDER BY correct DESC, avg_ms ASC LIMIT 1").bind(playerId).first();
    if (best) {
      const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM games WHERE finished_at IS NOT NULL AND (correct > ? OR (correct = ? AND avg_ms < ?))").bind(best.correct, best.correct, best.avg_ms).first();
      const { g } = await env.DB.prepare("SELECT COUNT(*) AS g FROM games WHERE player_id = ? AND finished_at IS NOT NULL").bind(playerId).first();
      me = { correct: best.correct, total: best.total, avgMs: best.avg_ms, rank: n + 1, games: g };
    }
  }
  return json(200, { page, hasMore: rows.length > size, top, me });
}

const RANK_SQL = "SELECT COUNT(*) AS n FROM games WHERE finished_at IS NOT NULL AND (correct > ? OR (correct = ? AND avg_ms < ?))";

export function dayStreak(days, today) {
  const set = new Set(days);
  let day = set.has(today) ? today : today - 1;
  let streak = 0;
  while (set.has(day)) {
    streak++;
    day--;
  }
  return streak;
}

export async function progress({ request, env, now = Date.now() }) {
  const playerId = new URL(request.url).searchParams.get("playerId") || "";
  if (!ID_RE.test(playerId)) return json(400, { error: "Missing player id." });
  const db = env.DB;
  const mine = "FROM games WHERE player_id = ? AND finished_at IS NOT NULL";
  const [entries, totals, best, days, field] = await Promise.all([
    db.prepare(`SELECT name, finished_at, correct, total, avg_ms ${mine} ORDER BY finished_at DESC LIMIT 30`).bind(playerId).all(),
    db.prepare(`SELECT COUNT(*) AS sprints, SUM(correct) AS correct, SUM(total) AS total ${mine}`).bind(playerId).first(),
    db.prepare(`SELECT correct, total, avg_ms ${mine} ORDER BY correct DESC, avg_ms ASC LIMIT 1`).bind(playerId).first(),
    db.prepare(`SELECT DISTINCT CAST(finished_at / ${DAY} AS INTEGER) AS d ${mine} ORDER BY d DESC LIMIT 400`).bind(playerId).all(),
    db.prepare("SELECT COUNT(*) AS results, COUNT(DISTINCT player_id) AS players FROM games WHERE finished_at IS NOT NULL").first(),
  ]);
  let rank = null;
  if (best) rank = (await db.prepare(RANK_SQL).bind(best.correct, best.correct, best.avg_ms).first()).n + 1;
  return json(200, {
    name: entries.results[0]?.name ?? null,
    sprints: totals.sprints,
    accuracy: totals.total ? Math.round((totals.correct / totals.total) * 100) : null,
    best: best ? { correct: best.correct, total: best.total, avgMs: best.avg_ms } : null,
    streak: dayStreak(days.results.map((r) => r.d), Math.floor(now / DAY)),
    rank,
    results: field.results,
    players: field.players,
    topPct: rank ? Math.max(1, Math.ceil((rank / field.results) * 100)) : null,
    entries: entries.results.map((r) => ({ playedAt: r.finished_at, correct: r.correct, total: r.total, avgMs: r.avg_ms })),
  });
}

export { BANK };
