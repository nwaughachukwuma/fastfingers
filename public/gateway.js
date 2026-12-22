export const GATEWAY_WS = "wss://gateway.vlm.run";

const FATAL_TYPES = new Set(["authentication_error", "permission_error", "billing_error", "invalid_request_error"]);

export class GatewaySession {
  constructor({ url, create, getSecret, onEvent = () => {}, onStatus = () => {}, maxRetries = 5, handshakeMs = 15000 }) {
    this.handshakeMs = handshakeMs;
    this.url = url;
    this.create = create;
    this.getSecret = getSecret;
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.maxRetries = maxRetries;
    this.ws = null;
    this.ready = false;
    this.wanted = false;
    this.info = null;
    this.retries = 0;
    this.fatal = null;
    this.sessions = 0;
  }

  async open() {
    this.wanted = true;
    this.fatal = null;
    await this.connect(this.url, await this.secret(), null);
  }

  async secret() {
    return this.getSecret ? this.getSecret() : null;
  }

  async connect(url, secret, fallback) {
    this.ready = false;
    const ws = secret ? new WebSocket(url, ["vlmrun.realtime", `vlmrun.bearer.${secret}`]) : new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    let edgeFallback = fallback;
    let redirected = false;
    this.onStatus("connecting");
    let opened = false;
    let ended = false;
    const timer = setTimeout(() => {
      if (!opened) end({ code: 1006, reason: "handshake timeout" });
    }, this.handshakeMs);
    ws.onopen = () => {
      opened = true;
      clearTimeout(timer);
      if (this.create) ws.send(JSON.stringify(this.create));
    };
    ws.onerror = () => {
      if (!opened) end({ code: 1006, reason: "handshake failed" });
    };
    ws.onmessage = async (msg) => {
      if (typeof msg.data !== "string") return;
      let ev;
      try {
        ev = JSON.parse(msg.data);
      } catch {
        return;
      }
      if (ev.type === "session.redirect") {
        redirected = true;
        ws.onclose = null;
        ws.close();
        await this.connect(ev.url, ev.client_secret, ev.fallback ?? null);
        return;
      }
      if (ev.type === "session.created") {
        this.ready = true;
        this.info = ev;
        this.retries = 0;
        this.sessions++;
        this.onStatus("live");
      } else if (ev.type === "session.queued") {
        this.onStatus(`queued #${ev.position}`);
      } else if (ev.type === "error") {
        if (ev.fallback && !redirected) edgeFallback = ev.fallback;
        if (FATAL_TYPES.has(ev.error_type) && ev.frame == null) this.fatal = ev;
      }
      this.onEvent(ev);
      if (ev.type === "session.stats") ws.close(1000);
    };
    ws.onclose = (e) => end(e);
    const end = async (e) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (ws.readyState < 2) {
        try {
          ws.close();
        } catch {}
      }
      if (this.ws !== ws) return;
      this.ready = false;
      this.ws = null;
      this.onEvent({ type: "socket.closed", code: e.code, reason: e.reason });
      if (!this.wanted) return this.onStatus("off");
      if (this.fatal || e.code === 1008) {
        this.wanted = false;
        return this.onStatus("stopped");
      }
      if (edgeFallback) {
        const fb = edgeFallback;
        edgeFallback = null;
        return this.connect(fb, await this.secret(), null);
      }
      if (this.retries >= this.maxRetries) {
        this.wanted = false;
        return this.onStatus("stopped");
      }
      const wait = e.code === 1000 ? 0 : Math.min(8000, 500 * 2 ** this.retries);
      this.retries++;
      this.onStatus("reconnecting");
      setTimeout(async () => {
        if (this.wanted && !this.ws) await this.connect(this.url, await this.secret(), null);
      }, wait);
    };
  }

  sendFrame(buf) {
    if (!this.ready || !this.ws || this.ws.readyState !== 1) return false;
    if (this.ws.bufferedAmount > 1_000_000) return false;
    this.ws.send(buf);
    return true;
  }

  send(obj) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  close() {
    this.wanted = false;
    const ws = this.ws;
    if (!ws) return;
    if (ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "session.close" }));
      setTimeout(() => ws.readyState < 2 && ws.close(1000), 2000);
    } else ws.close();
  }
}
