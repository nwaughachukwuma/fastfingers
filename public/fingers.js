export const LABELS = ["none", "one", "two", "three", "four", "five"];

export const DEFINITIONS = {
  none: "No hand is visible, or the hand is a closed fist, or the fingertips touch each other so no finger is raised.",
  one: "Exactly one finger is straight and raised. All other fingers, and the thumb, are folded.",
  two: "Exactly two fingers are straight and raised, for example index and middle. The rest are folded.",
  three: "Exactly three fingers are straight and raised, for example thumb, index and middle, or index, middle and ring. The rest are folded.",
  four: "Exactly four fingers are straight and raised. Usually index, middle, ring and little finger, with the thumb folded across the palm.",
  five: "All five fingers, thumb included, are straight and spread: an open hand.",
};

export const INSTRUCTIONS =
  "How many fingers does the person hold up on the hand raised toward the camera? Count only fingers that are straight and extended away from the palm. The thumb counts when it sticks out from the hand. Curled or folded fingers do not count. If two hands are raised, count the hand nearer the centre of the frame.";

export function systemoneCreate(model, { maxInflight = 1 } = {}) {
  return {
    type: "session.create",
    model,
    questions: { fingers: { type: "choice", instructions: INSTRUCTIONS, criteria: { ...DEFINITIONS } } },
    state: "One frame from a live webcam. A player answers a quiz by holding up 1 to 5 fingers.",
    detail: "auto",
    max_inflight: maxInflight,
  };
}

export const READERS = {
  hamer: { label: "HaMeR", confirm: 3 },
  gemma: { label: "Gemma 4", confirm: 2 },
};
export const DEFAULT_READER = "hamer";
export const readerId = (v) => (Object.hasOwn(READERS, v ?? "") ? v : DEFAULT_READER);

export function hamerCreate(model) {
  return { type: "session.create", version: "v1alpha", model, method: "pose" };
}

const FOUR = ["index", "middle", "ring", "pinky"];
const JOINTS = ["mcp", "pip", "dip", "tip"];
const STRAIGHT = 0.94;
const THUMB_GAP = 0.7;
const MIN_HAND = 0.5;
const HAND_P = 0.9;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function handCount(content) {
  const labels = content?.kpts_labels;
  const hands = (content?.items || []).filter((h) => (h.score ?? 1) >= MIN_HAND && Array.isArray(h.kpts_xyz) && Array.isArray(h.bbox_xywh));
  if (!hands.length || !Array.isArray(labels)) return { count: 0, p: HAND_P };
  const top = (h) => h.bbox_xywh[1] + h.bbox_xywh[3] / 2;
  const hand = hands.reduce((a, b) => (top(b) < top(a) ? b : a));
  const at = (name) => hand.kpts_xyz[labels.indexOf(name)];
  const names = ["wrist", ...["thumb", ...FOUR].flatMap((f) => JOINTS.map((j) => `${f}_${j}`))];
  if (names.some((n) => !at(n))) return null;
  const straight = (f) => {
    const [a, b, c, d] = JOINTS.map((j) => at(`${f}_${j}`));
    return dist(a, d) / (dist(a, b) + dist(b, c) + dist(c, d)) > STRAIGHT;
  };
  const palm = dist(at("wrist"), at("middle_mcp"));
  const tip = at("thumb_tip");
  const gap = Math.min(...FOUR.flatMap((f) => JOINTS.map((j) => dist(tip, at(`${f}_${j}`))))) / palm;
  return { count: FOUR.filter(straight).length + (gap > THUMB_GAP ? 1 : 0), p: HAND_P };
}

export function readEvent(ev) {
  if (ev?.type === "realtime.delta.v1alpha") return handCount(ev.content);
  return readCount(ev);
}

export function readCount(decision) {
  const a = decision?.answers?.fingers;
  if (!a) return null;
  const probs = a.probabilities || {};
  let label = a.choice;
  let p = probs[label];
  if (!LABELS.includes(label)) {
    const top = Object.entries(probs).sort((x, y) => y[1] - x[1])[0];
    if (!top) return null;
    [label, p] = top;
  }
  const count = LABELS.indexOf(label);
  if (count < 0) return null;
  return { count, p: Number.isFinite(p) ? p : a.confidence ?? 0 };
}

export class AnswerTracker {
  constructor({ options = 4, minP = 0.5, confirm = 2, strongP = 0.97 } = {}) {
    this.minP = minP;
    this.confirm = confirm;
    this.strongP = strongP;
    this.reset(options);
  }

  reset(options = this.options, startedAt = 0) {
    this.options = options;
    this.startedAt = startedAt;
    this.selected = null;
    this.selectedAt = null;
    this.pending = null;
    this.streak = 0;
    this.last = null;
  }

  push(count, p, at) {
    this.last = { count, p };
    const valid = Number.isInteger(count) && count >= 1 && count <= this.options && p >= this.minP;
    if (!valid) {
      this.pending = null;
      this.streak = 0;
      return this.selected;
    }
    if (count === this.pending) this.streak++;
    else {
      this.pending = count;
      this.streak = 1;
    }
    if ((this.streak >= this.confirm || p >= this.strongP) && count !== this.selected) {
      this.selected = count;
      this.selectedAt = at;
    }
    return this.selected;
  }

  get choiceIndex() {
    return this.selected == null ? null : this.selected - 1;
  }

  get elapsedMs() {
    return this.selectedAt == null ? null : Math.max(0, this.selectedAt - this.startedAt);
  }
}
