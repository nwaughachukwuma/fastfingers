export const HANDS_MODEL = "facebook/sam3.1";
export const HANDS_PROMPT = "hand";
export const HAND_FRAME_WIDTH = 480;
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
