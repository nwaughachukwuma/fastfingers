export const HANDS_MODEL = "facebook/sam3.1";
export const HANDS_PROMPT = "hand";
export const HAND_FRAME_WIDTH = 640;
export const HAND_INFLIGHT = 3;
export const HAND_TINT = [72, 224, 176, 140];

export function handsCreate(model = HANDS_MODEL) {
  return { type: "session.create", version: "v1alpha", model, method: "segment", method_params: { prompt: HANDS_PROMPT }, max_inflight: HAND_INFLIGHT };
}

export const MIN_HAND_SCORE = 0.5;

export function handIds(content) {
  return new Set((content?.items || []).filter((h) => h.score >= MIN_HAND_SCORE).map((h) => h.instance_id));
}

export function tintMask(rgba, ids, tint = HAND_TINT) {
  let hit = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (ids.has(rgba[i])) {
      rgba[i] = tint[0];
      rgba[i + 1] = tint[1];
      rgba[i + 2] = tint[2];
      rgba[i + 3] = tint[3];
      hit++;
    } else rgba[i + 3] = 0;
  }
  return hit;
}

export function coverRect(frameW, frameH, boxW, boxH) {
  const scale = Math.max(boxW / frameW, boxH / frameH);
  return [(boxW - frameW * scale) / 2, (boxH - frameH * scale) / 2, frameW * scale, frameH * scale];
}

export const HAND_LEAD_MS = 300;
export const HAND_MATCH = 0.3;
export const HAND_STILL = 0.04;

export const HAND_GAIN = 0.7;

export function handBoxes(content) {
  return (content?.items || [])
    .filter((h) => h.score >= MIN_HAND_SCORE && h.bbox_xywh?.length === 4)
    .map((h) => ({ x: h.bbox_xywh[0], y: h.bbox_xywh[1], w: h.bbox_xywh[2], h: h.bbox_xywh[3], vx: 0, vy: 0 }));
}

export function handMotion(prev, next, seconds) {
  if (!(seconds > 0)) return next;
  const used = new Set();
  return next.map((b) => {
    let best = -1;
    let near = HAND_MATCH;
    prev.forEach((p, i) => {
      const d = Math.hypot(b.x + b.w / 2 - p.x - p.w / 2, b.y + b.h / 2 - p.y - p.h / 2);
      if (!used.has(i) && d < near) {
        best = i;
        near = d;
      }
    });
    if (best < 0) return b;
    used.add(best);
    const p = prev[best];
    const vx = (b.x + b.w / 2 - p.x - p.w / 2) / seconds;
    const vy = (b.y + b.h / 2 - p.y - p.h / 2) / seconds;
    return Math.hypot(vx, vy) < HAND_STILL ? b : { ...b, vx, vy };
  });
}

export function leadBox(b, ms) {
  const s = (Math.min(Math.max(ms, 0), HAND_LEAD_MS) / 1000) * HAND_GAIN;
  return [b.x + b.vx * s, b.y + b.vy * s, b.w, b.h];
}
