export const HANDS_MODEL = "geopavlakos/hamer";
export const HAND_FRAME_WIDTH = 480;

const FINGERS = ["thumb", "index", "middle", "ring", "pinky"];
const JOINTS = ["mcp", "pip", "dip", "tip"];
const MIN_SCORE = 0.5;

export function handsCreate(model = HANDS_MODEL) {
  return { type: "session.create", version: "v1alpha", model, method: "pose" };
}

export function handShapes(content) {
  const labels = content?.kpts_labels;
  if (!Array.isArray(labels)) return [];
  const shapes = [];
  for (const hand of content.items || []) {
    if ((hand.score ?? 1) < MIN_SCORE || !Array.isArray(hand.kpts_xy)) continue;
    const at = (name) => hand.kpts_xy[labels.indexOf(name)];
    const wrist = at("wrist");
    if (!wrist) continue;
    const lines = [];
    const tips = [];
    for (const f of FINGERS) {
      const chain = [wrist, ...JOINTS.map((j) => at(`${f}_${j}`))];
      if (chain.some((p) => !p)) continue;
      for (let i = 0; i + 1 < chain.length; i++) lines.push([chain[i], chain[i + 1]]);
      tips.push(chain[4]);
    }
    if (lines.length) shapes.push({ side: hand.side, lines, tips });
  }
  return shapes;
}

export function coverMap(frameW, frameH, boxW, boxH) {
  const scale = Math.max(boxW / frameW, boxH / frameH);
  const dx = (boxW - frameW * scale) / 2;
  const dy = (boxH - frameH * scale) / 2;
  return ([x, y]) => [dx + x * frameW * scale, dy + y * frameH * scale];
}
