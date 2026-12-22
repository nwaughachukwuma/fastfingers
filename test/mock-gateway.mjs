import { WebSocketServer } from "ws";
import { createServer } from "node:http";

const SYSTEMONE_FIELDS = new Set(["type", "model", "questions", "state", "detail", "steps", "samples", "reasoning_effort", "window", "stride", "max_inflight"]);

export async function startMock({ key = "vlm_test_key", latencyMs = 120 } = {}) {
  const state = { label: "none", reads: 0, sessions: 0, open: 0, maxOpen: 0, creates: [], inflightViolations: 0, redirect: false, redirects: 0 };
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
    state.open++;
    state.maxOpen = Math.max(state.maxOpen, state.open);
    ws.on("close", () => state.open--);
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
