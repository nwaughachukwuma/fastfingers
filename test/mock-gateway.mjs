import { WebSocketServer } from "ws";
import { createServer } from "node:http";
import { deflateSync } from "node:zlib";

const SYSTEMONE_FIELDS = new Set(["type", "model", "questions", "state", "detail", "steps", "samples", "reasoning_effort", "window", "stride", "max_inflight"]);

const FRAMES_FIELDS = new Set(["type", "version", "model", "method", "method_params", "prompt", "response_format", "max_tokens", "max_inflight"]);
const crcOf = (buf) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crcOf(body), body.length + 4);
  return out;
};

export function labelMapPng(width, height, at) {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = at(x, y);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export const HAND_BOX = [0.4, 0.25, 0.2, 0.4];
const inBox = (x, y, w, h, [bx, by, bw, bh]) => x >= bx * w && x < (bx + bw) * w && y >= by * h && y < (by + bh) * h;
const WEAK_BOX = [0.05, 0.05, 0.1, 0.1];
const MASK = `data:image/png;base64,${labelMapPng(64, 48, (x, y) => (inBox(x, y, 64, 48, HAND_BOX) ? 1 : inBox(x, y, 64, 48, WEAK_BOX) ? 2 : 0)).toString("base64")}`;

export function handsContent(label) {
  if (label === "nohand") return { object: "img.segment.masks", items: [], mask: { format: "png", height: 48, width: 64, data: `data:image/png;base64,${labelMapPng(64, 48, () => 0).toString("base64")}` } };
  return {
    object: "img.segment.masks",
    items: [
      { bbox_xywh: HAND_BOX, label: "hand", score: 0.93, area: 0.08, instance_id: 1 },
      { bbox_xywh: WEAK_BOX, label: "hand", score: 0.41, area: 0.01, instance_id: 2 },
    ],
    mask: { format: "png", height: 48, width: 64, data: MASK },
  };
}

export const movingX = (ms) => 0.5 + 0.25 * Math.sin((2 * Math.PI * ms) / 2500);

export function movingContent(ms) {
  const box = [movingX(ms) - 0.1, 0.25, 0.2, 0.4];
  const png = labelMapPng(160, 120, (x, y) => (inBox(x + 0.5, y + 0.5, 160, 120, box) ? 1 : 0));
  return {
    object: "img.segment.masks",
    items: [{ bbox_xywh: box, label: "hand", score: 0.93, area: 0.08, instance_id: 1 }],
    mask: { format: "png", height: 120, width: 160, data: `data:image/png;base64,${png.toString("base64")}` },
  };
}

export async function startMock({ key = "vlm_test_key", latencyMs = 120 } = {}) {
  const state = { label: "none", reads: 0, sessions: 0, open: 0, maxOpen: 0, creates: [], inflightViolations: 0, redirect: false, redirects: 0, hands: { reads: 0, sessions: 0, open: 0, maxOpen: 0, creates: [], rateDrops: 0, provisioning: false, stall: false, stalls: 0, busyDrops: 0, moving: false } };
  const server = createServer((req, res) => {
    if (req.method === "POST" && req.url === "/v1/ws/client_secrets") {
      const ok = req.headers.authorization === `Bearer ${key}`;
      res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
      return res.end(JSON.stringify(ok ? { value: `ek_${Math.random().toString(36).slice(2)}`, expires_at: Math.floor(Date.now() / 1000) + 900 } : { error: "bad key" }));
    }
    if (req.method === "POST" && req.url.startsWith("/mock/label/")) {
      state.label = decodeURIComponent(req.url.slice(12));
      res.writeHead(200).end("ok");
      return;
    }
    if (req.method === "POST" && req.url.startsWith("/mock/redirect/")) {
      state.redirect = req.url.endsWith("/on");
      res.writeHead(200).end("ok");
      return;
    }
    if (req.method === "POST" && req.url.startsWith("/mock/moving/")) {
      state.hands.moving = req.url.endsWith("/on");
      res.writeHead(204);
      return res.end();
    }
    if (req.method === "POST" && req.url === "/mock/stall") {
      state.hands.stall = true;
      res.writeHead(204);
      return res.end();
    }
    if (req.method === "POST" && req.url.startsWith("/mock/provisioning/")) {
      state.hands.provisioning = req.url.endsWith("/on");
      res.writeHead(200).end("ok");
      return;
    }
    if (req.url === "/mock/state") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(state));
    }
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({
    server,
    handleProtocols: (p) => (p.has("vlmrun.realtime") ? "vlmrun.realtime" : false),
    verifyClient: ({ req }, cb) => {
      const protos = (req.headers["sec-websocket-protocol"] || "").split(",").map((s) => s.trim());
      const bearer = protos.find((p) => p.startsWith("vlmrun.bearer."))?.slice(14) || "";
      cb(protos.includes("vlmrun.realtime") && bearer.startsWith("ek_"), 401);
    },
  });
  wss.on("connection", (ws, req) => {
    const url = new URL(req.url, "http://x");
    const path = url.pathname;
    let created = null;
    let frames = 0;
    let inflight = 0;
    let lastRead = 0;
    const hands = path === "/v1/ws";
    const tally = hands ? state.hands : state;
    tally.open++;
    tally.maxOpen = Math.max(tally.maxOpen, tally.open);
    ws.on("close", () => tally.open--);
    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        if (!created) return;
        frames++;
        const frame = frames;
        if (data[0] !== 0xff || data[1] !== 0xd8) return ws.send(JSON.stringify({ type: "error", error_type: "invalid_request_error", message: "not a jpeg", frame }));
        inflight++;
        if (inflight > (created.max_inflight ?? 1)) {
          inflight--;
          if (hands) {
            state.hands.busyDrops++;
            return ws.send(JSON.stringify({ type: "frame.dropped", frame, inflight: inflight, reason: "busy" }));
          }
          state.inflightViolations++;
          return ws.send(JSON.stringify({ type: "frame.dropped", frame }));
        }
        if (hands) {
          const now = Date.now();
          if (now - lastRead < 80) {
            state.hands.rateDrops++;
            inflight--;
            return ws.send(JSON.stringify({ type: "frame.dropped", frame, inflight: 1, reason: "rate" }));
          }
          lastRead = now;
          const slow = state.hands.stall;
          if (slow) {
            state.hands.stall = false;
            state.hands.stalls++;
          }
          const content = state.hands.moving ? movingContent(now) : handsContent(state.label);
          return setTimeout(() => {
            inflight--;
            state.hands.reads++;
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: "realtime.delta.v1alpha", session_id: "mock", item_id: state.hands.reads, frame_id: frame - 1, frame_ts: 0, latency_ms: 15, content }));
          }, slow ? 4000 : state.hands.moving ? 120 : 15);
        }
        setTimeout(() => {
          inflight--;
          state.reads++;
          const labels = Object.keys(created.questions.fingers.criteria);
          const pick = labels.includes(state.label) ? state.label : labels[0];
          const probabilities = Object.fromEntries(labels.map((l) => [l, l === pick ? 0.92 : 0.08 / (labels.length - 1)]));
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: "decision", frame, answers: { fingers: { type: "choice", choice: pick, probabilities, confidence: 0.84 } }, usage: { reads: 1, cost: 0.00012 }, latency_ms: latencyMs }));
        }, latencyMs);
        return;
      }
      const ev = JSON.parse(String(data));
      if (!created && hands) {
        const unknown = Object.keys(ev).filter((k) => !FRAMES_FIELDS.has(k));
        if (ev.type !== "session.create" || unknown.length || ev.model !== "facebook/sam3.1" || ev.method !== "segment" || ev.method_params?.prompt !== "hand") {
          ws.send(JSON.stringify({ type: "error", error_type: "invalid_request_error", message: `bad session.create ${unknown}`, frame: null }));
          return ws.close(1008);
        }
        if (state.hands.provisioning) {
          ws.send(JSON.stringify({ type: "error", error_type: "model_provisioning_error", message: "facebook/sam3.1 is starting up. Retry in about 240 s.", frame: null, retry_after: 240 }));
          return ws.close(1013);
        }
        created = ev;
        state.hands.sessions++;
        state.hands.creates.push(ev);
        return ws.send(JSON.stringify({ type: "session.created", session_id: `hands_${state.hands.sessions}`, model: ev.model, method: ev.method, max_fps: 10, max_inflight: ev.max_inflight ?? 1, max_frame_bytes: 2097152, max_cost: 5, expires_in: 600 }));
      }
      if (!created) {
        const unknown = Object.keys(ev).filter((k) => !SYSTEMONE_FIELDS.has(k));
        const q = ev.questions?.fingers;
        if (path !== "/v1/ws/systemone" || ev.type !== "session.create" || unknown.length || !ev.model || q?.type !== "choice" || !q.instructions || !q.criteria) {
          ws.send(JSON.stringify({ type: "error", error_type: "invalid_request_error", message: `bad session.create ${unknown}`, frame: null }));
          return ws.close(1008);
        }
        if (state.redirect && !url.searchParams.has("edge")) {
          state.redirects++;
          return ws.send(JSON.stringify({ type: "session.redirect", url: `ws://127.0.0.1:${server.address().port}/v1/ws/systemone?edge=1`, client_secret: "ek_edge" }));
        }
        created = ev;
        state.sessions++;
        state.creates.push(ev);
        ws.send(JSON.stringify({ type: "session.created", session_id: `sess_${state.sessions}`, model: ev.model, max_fps: 10, max_inflight: ev.max_inflight ?? 1, max_cost: 5, expires_in: 900 }));
        return;
      }
      if (ev.type === "session.close") {
        ws.send(JSON.stringify({ type: "session.stats", reads: frames, cost: frames * 0.00012 }));
        setTimeout(() => ws.readyState === 1 && ws.close(1000), 50);
      }
    });
  });
  await new Promise((r) => server.listen(Number(process.env.MOCK_PORT) || 0, "127.0.0.1", r));
  const port = server.address().port;
  return { port, http: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}`, state, close: () => new Promise((r) => { wss.close(); server.close(r); }) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = await startMock();
  console.log(`mock gateway on ${m.http}`);
}
