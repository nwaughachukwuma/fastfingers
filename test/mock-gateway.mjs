import { WebSocketServer } from "ws";
import { createServer } from "node:http";

const SYSTEMONE_FIELDS = new Set(["type", "model", "questions", "state", "detail", "steps", "samples", "reasoning_effort", "window", "stride", "max_inflight"]);

const FRAMES_FIELDS = new Set(["type", "version", "model", "method", "method_params", "prompt", "response_format", "max_tokens", "max_inflight"]);
const HAND_LABELS = ["wrist", ...["thumb", "index", "middle", "ring", "pinky"].flatMap((f) => ["mcp", "pip", "dip", "tip"].map((j) => `${f}_${j}`))];
const MCP = { index: [-0.03, 0.09, 0], middle: [-0.01, 0.095, 0], ring: [0.01, 0.09, 0], pinky: [0.03, 0.08, 0] };
const add = (a, b) => a.map((v, i) => v + b[i]);

export function fakeHand(raised, { thumb = raised >= 5, y = 0.2, score = 0.95 } = {}) {
  const up = Math.min(4, raised - (thumb && raised < 5 ? 1 : 0));
  const xyz = [[0, 0, 0]];
  xyz.push([-0.04, 0.03, 0], [-0.065, 0.04, 0], [-0.085, 0.05, 0], thumb ? [-0.105, 0.06, 0] : [-0.02, 0.07, 0.02]);
  Object.values(MCP).forEach((m, i) => {
    const bends = i < up ? [[0, 0.04, 0], [0, 0.065, 0], [0, 0.085, 0]] : [[0, 0.035, 0.01], [0, 0.03, 0.035], [0, 0.005, 0.03]];
    xyz.push(m, ...bends.map((b) => add(m, b)));
  });
  return { bbox_xywh: [0.45, y, 0.1, 0.2], side: "right", score, kpts_xyz: xyz, kpts_xy: xyz.map(([x, v]) => [0.5 + x, y + 0.2 - v]) };
}

export function handsContent(label) {
  const count = ["none", "one", "two", "three", "four", "five"].indexOf(label);
  if (count < 0) return { object: "img.pose.hands3d", items: [] };
  return { object: "img.pose.hands3d", items: [fakeHand(count)], kpts_labels: HAND_LABELS, params_model: "mano", units: "m" };
}

export async function startMock({ key = "vlm_test_key", latencyMs = 120 } = {}) {
  const state = { label: "none", reads: 0, sessions: 0, open: 0, maxOpen: 0, creates: [], inflightViolations: 0, redirect: false, redirects: 0, hands: { reads: 0, sessions: 0, open: 0, maxOpen: 0, creates: [], rateDrops: 0, provisioning: false } };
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
          state.inflightViolations++;
          inflight--;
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
          return setTimeout(() => {
            inflight--;
            state.hands.reads++;
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: "realtime.delta.v1alpha", session_id: "mock", item_id: state.hands.reads, frame_id: frame - 1, frame_ts: 0, latency_ms: 15, content: handsContent(state.label) }));
          }, 15);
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
        if (ev.type !== "session.create" || unknown.length || ev.model !== "geopavlakos/hamer" || ev.method !== "pose") {
          ws.send(JSON.stringify({ type: "error", error_type: "invalid_request_error", message: `bad session.create ${unknown}`, frame: null }));
          return ws.close(1008);
        }
        if (state.hands.provisioning) {
          ws.send(JSON.stringify({ type: "error", error_type: "model_provisioning_error", message: "geopavlakos/hamer is starting up. Retry in about 240 s.", frame: null, retry_after: 240 }));
          return ws.close(1013);
        }
        created = ev;
        state.hands.sessions++;
        state.hands.creates.push(ev);
        return ws.send(JSON.stringify({ type: "session.created", session_id: `hands_${state.hands.sessions}`, model: ev.model, method: ev.method, max_fps: 10, max_inflight: 1, max_frame_bytes: 2097152, max_cost: 5, expires_in: 600 }));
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
