import { GatewaySession } from "./gateway.js";
import { readEvent, AnswerTracker, READERS, readerId } from "./fingers.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SCREENS = ["tour", "home", "setup", "play", "results", "board", "progress", "how"];
const PLAYER_KEY = "snaq-live:player";
const NAME_KEY = "snaq-live:name";
const TOUR_KEY = "snaq-live:toured";
const READY_KEY = "snaq-live:ready";
const READER_KEY = "snaq-live:reader";
const BUSY = "The answer reader is busy. Try again in a moment.";
const FRAME_TIMEOUT_MS = 3000;
const TOUR = [
  ["Fingers are your answers.", "Each answer has a number. Hold up that many fingers to pick it."],
  ["Five seconds to think.", "The timer starts after you press Start. Your last steady answer counts at 0."],
  ["Answer explanations.", "Every answer shows a short reason. Your score goes on the leaderboard."],
];

const st = {
  playerId: localStorage.getItem(PLAYER_KEY) || newId(),
  reader: readerId(localStorage.getItem(READER_KEY)),
  sentAt: 0,
  reads: [],
  stream: null,
  session: null,
  refusal: "",
  note: "",
  active: false,
  run: 0,
  reading: false,
  sendPhase: false,
  frameNo: 0,
  waiters: new Map(),
  tag: 0,
  raw: null,
  tracker: new AnswerTracker(),
  game: null,
  playing: false,
  page: 1,
  tourStep: 0,
  loopId: 0,
  idleTimer: null,
};
localStorage.setItem(PLAYER_KEY, st.playerId);

function newId() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function show(name) {
  for (const s of SCREENS) $(s).classList.toggle("hidden", s !== name);
  $("menuList").classList.add("hidden");
}

async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

async function startCamera() {
  if (st.stream) return true;
  try {
    st.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false });
    $("video").srcObject = st.stream;
    $("pipVideo").srcObject = st.stream;
    $("camBtn").classList.add("hidden");
    return true;
  } catch {
    $("camBtn").classList.remove("hidden");
    $("setupChip").textContent = "Camera is off";
    $("setupMsg").textContent = "Allow the camera to play. Frames go only to the answer reader and are not stored.";
    return false;
  }
}

function stopCamera() {
  st.stream?.getTracks().forEach((t) => t.stop());
  st.stream = null;
}

async function grabFrame() {
  const v = $("play").classList.contains("hidden") ? $("video") : $("pipVideo");
  if (!v.videoWidth) return null;
  const c = $("grab");
  const w = 640;
  const h = Math.round((v.videoHeight / v.videoWidth) * w) || 480;
  c.width = w;
  c.height = h;
  c.getContext("2d").drawImage(v, 0, 0, w, h);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
  return blob ? blob.arrayBuffer() : null;
}

async function openReader() {
  if (st.session) return;
  st.refusal = "";
  st.session = new GatewaySession({ url: `${location.origin.replace(/^http/, "ws")}/api/reader?reader=${st.reader}`, onEvent, onStatus, maxRetries: 4 });
  await st.session.open();
  readLoop();
}

async function waitLive(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const s = st.session;
    if (!s || !s.wanted) return false;
    if (s.ready) return true;
    await sleep(100);
  }
  return false;
}

function frames(ms, draw, alive = () => true) {
  return new Promise((resolve) => {
    const start = performance.now();
    const step = () => {
      const left = Math.max(0, ms - (performance.now() - start));
      draw(left);
      if (left > 0 && alive()) requestAnimationFrame(step);
      else resolve();
    };
    step();
  });
}

const ease = (x) => 1 - (1 - x) ** 3;

function drawCountdown(left, total) {
  const n = Math.max(1, Math.ceil(left / 1000));
  const x = n - left / 1000;
  const num = $("cdNum");
  if (num.textContent !== String(n)) num.textContent = n;
  const enter = ease(Math.min(1, x / 0.3));
  const exit = Math.max(0, (x - 0.82) / 0.18);
  num.style.opacity = String(enter * (1 - exit));
  num.style.transform = `scale(${1.3 - 0.3 * enter - 0.12 * exit})`;
  $("cdArc").style.strokeDashoffset = String(100 * (1 - left / total));
}

function cover(label) {
  $("cdLabel").textContent = label;
  $("cdNum").textContent = "";
  $("cdArc").style.strokeDashoffset = "0";
  $("countdown").classList.remove("hidden");
}

function clearPlay() {
  $("qMeta").textContent = "";
  $("qNum").textContent = "1";
  $("qBar").style.width = "0%";
  $("qText").textContent = "";
  $("qHint").textContent = "";
  $("ringText").textContent = "";
  $("ringArc").style.strokeDashoffset = "0";
  $("options").innerHTML = "";
  $("preview").classList.add("hidden");
  $("qCard").className = "qcard";
}

function closeReader() {
  st.reading = false;
  st.session?.close();
  st.session = null;
  for (const w of st.waiters.values()) w(null);
  st.waiters.clear();
  $("topLabel").parentElement.classList.remove("live");
}

function onStatus(s) {
  $("topLabel").parentElement.classList.toggle("live", s === "live");
  if (s === "live") {
    st.frameNo = 0;
    if (!$("setup").classList.contains("hidden")) $("setupChip").innerHTML = "Hold up some fingers";
    $("startBtn").disabled = false;
  } else if (s === "stopped") {
    $("setupMsg").textContent = st.refusal || "The answer reader stopped. Reload the page to try again.";
    $("startBtn").disabled = true;
  } else if (s.startsWith("queued")) {
    $("setupChip").textContent = "Waiting for a free reader…";
  }
}

function settle(frame, ev) {
  const w = st.waiters.get(frame);
  st.waiters.delete(frame);
  w?.(ev);
}

function onEvent(ev) {
  if (ev.type === "reader.refused") st.refusal = ev.message;
  else if (ev.type === "decision") settle(ev.frame, ev);
  else if (ev.type === "realtime.delta.v1alpha") settle(ev.frame_id + 1, ev);
  else if (ev.type === "frame.dropped" || (ev.type === "error" && ev.frame != null)) settle(ev.frame, null);
  else if (ev.type === "error" && ev.error_type === "model_provisioning_error" && st.session) {
    st.refusal = `${READERS[st.reader].label} is starting up. Try again in about ${Math.ceil((ev.retry_after || 60) / 60)} min, or pick the other reader.`;
    st.session.fatal = ev;
  }
}

async function readLoop() {
  const id = ++st.loopId;
  st.reading = true;
  while (st.reading && id === st.loopId) {
    const s = st.session;
    if (!s?.ready || !st.sendPhase) {
      await sleep(80);
      continue;
    }
    const tag = st.tag;
    const pace = s.info?.max_fps ? 1000 / s.info.max_fps + 10 - (performance.now() - st.sentAt) : 0;
    if (pace > 0) await sleep(pace);
    const buf = await grabFrame();
    if (!buf) {
      await sleep(100);
      continue;
    }
    const at = performance.now();
    if (!s.sendFrame(buf)) {
      await sleep(100);
      continue;
    }
    st.sentAt = at;
    const frame = ++st.frameNo;
    const ev = await new Promise((resolve) => {
      st.waiters.set(frame, resolve);
      setTimeout(() => {
        if (st.waiters.get(frame) === resolve) {
          st.waiters.delete(frame);
          resolve(null);
        }
      }, FRAME_TIMEOUT_MS);
    });
    if (!ev || tag !== st.tag) continue;
    if (st.active) st.reads.push(performance.now() - at);
    const r = readEvent(ev);
    if (r) onReading(r, at);
  }
}

function onReading({ count, p }, at) {
  st.raw = { count, p };
  const label = count === 0 ? "no fingers" : `${count}`;
  if (!$("setup").classList.contains("hidden")) $("setupChip").innerHTML = `I see <b>${label}</b>`;
  $("pipChip").textContent = count === 0 ? "–" : String(count);
  if (st.playing) {
    const before = st.tracker.selected;
    st.tracker.push(count, p, at);
    if (st.tracker.selected !== before) renderSelection();
  }
}

function renderSelection() {
  const sel = st.tracker.choiceIndex;
  document.querySelectorAll("#options .opt").forEach((el, i) => el.classList.toggle("sel", i === sel));
}

async function enterSetup() {
  show("setup");
  $("nameInput").value = localStorage.getItem(NAME_KEY) || "";
  $("setupMsg").textContent = st.note;
  st.note = "";
  $("setupChip").textContent = "Starting camera…";
  $("startBtn").disabled = true;
  if (!(await startCamera())) return;
  $("setupChip").textContent = "Connecting…";
  st.sendPhase = true;
  st.tag++;
  clearTimeout(st.idleTimer);
  st.idleTimer = setTimeout(() => {
    if (!st.active && !$("setup").classList.contains("hidden")) {
      closeReader();
      $("setupChip").textContent = "Paused to save reads";
      $("setupMsg").textContent = "Reload the page when you are ready to play.";
      $("startBtn").disabled = true;
    }
  }, 180_000);
  try {
    await openReader();
  } catch (e) {
    $("setupMsg").textContent = e.message;
    $("setupChip").textContent = "Not connected";
  }
}

async function startFromSetup() {
  const name = $("nameInput").value.trim();
  localStorage.setItem(NAME_KEY, name);
  $("startBtn").disabled = true;
  clearTimeout(st.idleTimer);
  const error = await runGame(name);
  if (error) {
    $("setupMsg").textContent = error;
    $("startBtn").disabled = false;
  }
}

function backToSetup(note) {
  closeReader();
  st.note = note;
  if (location.hash === "#/setup") enterSetup();
  else location.hash = "#/setup";
}

async function quickStart() {
  const run = ++st.run;
  st.game = null;
  show("play");
  clearPlay();
  cover("STARTING CAMERA");
  if (!(await startCamera())) return run === st.run && backToSetup($("setupMsg").textContent);
  if (run !== st.run) return;
  cover("GET READY");
  st.sendPhase = true;
  st.tag++;
  try {
    await openReader();
  } catch {
    return run === st.run && backToSetup(BUSY);
  }
  const live = await waitLive(12000);
  if (run !== st.run) return;
  if (!live) return backToSetup(st.refusal || BUSY);
  const error = await runGame(localStorage.getItem(NAME_KEY) || "");
  if (error && run === st.run) backToSetup(error);
}

async function runGame(name) {
  let game;
  try {
    game = await api("/api/game/start", { playerId: st.playerId, name });
  } catch (e) {
    return e.message;
  }
  localStorage.setItem(READY_KEY, "1");
  st.game = { ...game, results: [], reader: st.reader };
  st.reads = [];
  st.tracker.confirm = READERS[st.reader].confirm;
  st.active = true;
  const mine = () => st.active && st.game?.gameId === game.gameId;
  history.replaceState(null, "", "#/play");
  show("play");
  clearPlay();
  const t = game.timing;
  cover("GET READY");
  await frames(t.startCountdownMs, (left) => drawCountdown(left, t.startCountdownMs), mine);
  $("countdown").classList.add("hidden");

  for (let i = 0; i < game.questions.length; i++) {
    if (!mine()) return;
    await askQuestion(i, game.questions[i], t, mine);
  }
  if (!mine()) return;
  st.sendPhase = false;
  st.playing = false;
  const fin = await api("/api/game/finish", { gameId: game.gameId }).catch((e) => ({ error: e.message }));
  if (!mine()) return;
  st.active = false;
  closeReader();
  showResults(fin);
}

async function askQuestion(i, q, t, mine) {
  $("qMeta").textContent = `${q.category.toUpperCase()} · QUESTION`;
  $("qNum").textContent = i + 1;
  $("qBar").style.width = `${(i / 10) * 100}%`;
  $("qText").textContent = q.prompt;
  $("qHint").textContent = "HOLD UP YOUR ANSWER";
  $("qCard").className = "qcard";
  $("preview").classList.add("hidden");
  $("options").innerHTML = q.options
    .map((o, k) => `<div class="opt"><span class="n">${k + 1}</span><span class="txt"></span></div>`)
    .join("");
  document.querySelectorAll("#options .txt").forEach((el, k) => (el.textContent = q.options[k]));

  st.tag++;
  st.tracker.reset(q.options.length, performance.now());
  st.playing = true;
  st.sendPhase = true;
  const arc = $("ringArc");
  await frames(
    t.questionMs,
    (left) => {
      $("ringText").textContent = (left / 1000).toFixed(1);
      arc.style.strokeDashoffset = `${119.4 * (1 - left / t.questionMs)}`;
    },
    mine,
  );
  $("ringText").textContent = "0";
  arc.style.strokeDashoffset = "119.4";
  st.playing = false;
  st.sendPhase = false;
  st.tag++;
  if (!mine()) return;
  const choice = st.tracker.choiceIndex;
  const ms = st.tracker.elapsedMs;
  let res;
  try {
    res = await api("/api/game/answer", { gameId: st.game.gameId, index: i, choice, ms });
  } catch (e) {
    res = { error: e.message, correct: false, answer: null, why: "" };
  }
  if (!mine()) return;
  st.game.results.push({ q, choice, ...res });
  renderPreview(q, choice, ms, res);
  await frames(
    t.previewMs,
    (left) => {
      const text = `${i === 9 ? "Results" : "Next"} in ${Math.max(1, Math.ceil(left / 1000))}`;
      if ($("pvNext").textContent !== text) $("pvNext").textContent = text;
    },
    mine,
  );
}

function renderPreview(q, choice, ms, res) {
  const opts = document.querySelectorAll("#options .opt");
  opts.forEach((el, k) => {
    el.classList.remove("sel");
    el.classList.toggle("right", k === res.answer);
    el.classList.toggle("wrong", k === choice && k !== res.answer);
    el.classList.toggle("dim", k !== res.answer && k !== choice);
  });
  const secs = ms == null ? "" : `<small>${(ms / 1000).toFixed(1)} SECONDS</small>`;
  const title = res.error ? "Could not check this answer." : choice == null ? "No answer seen." : res.correct ? "Sharp thinking!" : "Memory made.";
  $("pvTitle").innerHTML = `${title} ${res.correct ? secs : ""}`;
  $("pvWhy").textContent = res.error || (choice == null && res.answer != null ? `The answer is ${res.answer + 1}: ${q.options[res.answer]}. ${res.why}` : res.why);
  $("pvMark").textContent = res.correct ? "✓" : "!";
  $("preview").className = `preview${res.correct ? "" : " bad"}`;
  $("qCard").className = `qcard ${res.correct ? "ok" : "bad"}`;
  $("qHint").textContent = choice == null ? "NO ANSWER" : `YOU SHOWED ${choice + 1}`;
}

function showResults(fin) {
  show("results");
  history.replaceState(null, "", "#/results");
  const results = st.game?.results || [];
  const correct = fin.correct ?? results.filter((r) => r.correct).length;
  $("rCorrect").textContent = correct;
  $("rAcc").textContent = `${Math.round((correct / 10) * 100)}%`;
  $("rAvg").textContent = fin.avgMs != null ? `${(fin.avgMs / 1000).toFixed(1)}s` : "–";
  $("rRank").textContent = fin.rank ? `#${fin.rank}` : "–";
  const ms = [...st.reads].sort((a, b) => a - b);
  $("rReader").textContent = st.game ? `Read with ${READERS[st.game.reader].label}: ${ms.length} reads, median ${Math.round(ms[ms.length >> 1] || 0)} ms.` : "";
  $("rList").innerHTML = "";
  for (const r of results) {
    const li = document.createElement("li");
    li.className = r.correct ? "ok" : "bad";
    const b = document.createElement("b");
    b.textContent = r.correct ? "✓" : "×";
    const span = document.createElement("span");
    span.textContent = `${r.q.prompt} → ${r.answer != null ? r.q.options[r.answer] : "?"}`;
    li.append(b, span);
    $("rList").append(li);
  }
  stopCamera();
}

async function loadBoard() {
  show("board");
  $("pager").classList.add("hidden");
  $("boardBody").innerHTML = `<tr><td colspan="6">Loading…</td></tr>`;
  try {
    const data = await api(`/api/leaderboard?page=${st.page}&playerId=${st.playerId}`);
    $("boardBody").innerHTML = "";
    if (!data.top.length) $("boardBody").innerHTML = `<tr><td colspan="6">No scores yet. Be the first.</td></tr>`;
    for (const r of data.top) {
      const tr = document.createElement("tr");
      if (r.you) tr.className = "you";
      const cells = [r.rank, r.name + (r.you ? " (you)" : ""), `${r.correct}/${r.total}`, `${Math.round((r.correct / r.total) * 100)}%`, `${(r.avgMs / 1000).toFixed(1)}s`, flag(r.country)];
      for (const c of cells) {
        const td = document.createElement("td");
        td.textContent = c;
        tr.append(td);
      }
      $("boardBody").append(tr);
    }
    $("meLine").textContent = data.me ? `Your best: ${data.me.correct}/${data.me.total}, rank #${data.me.rank}, ${data.me.games} game${data.me.games === 1 ? "" : "s"} played.` : "Play a sprint to get on the board.";
    $("pager").classList.toggle("hidden", data.page <= 1 && !data.hasMore);
    $("pageLabel").textContent = `Page ${data.page}`;
    $("prevPage").disabled = data.page <= 1;
    $("nextPage").disabled = !data.hasMore;
  } catch (e) {
    $("boardBody").innerHTML = "";
    $("meLine").textContent = e.message;
  }
}

async function loadProgress() {
  show("progress");
  $("pName").textContent = "Loading…";
  $("pBody").classList.add("hidden");
  $("pEmpty").classList.add("hidden");
  let data;
  try {
    data = await api(`/api/progress?playerId=${st.playerId}`);
  } catch (e) {
    $("pName").textContent = e.message;
    return;
  }
  $("pName").textContent = data.name ? `Playing as ${data.name}` : "";
  if (!data.sprints) return $("pEmpty").classList.remove("hidden");
  const count = (n) => Number(n).toLocaleString("en");
  $("pSprints").textContent = count(data.sprints);
  $("pBest").textContent = `${data.best.correct}/${data.best.total}`;
  $("pAcc").textContent = `${data.accuracy}%`;
  $("pStreak").textContent = data.streak;
  $("pStanding").textContent = "";
  const top = document.createElement("b");
  top.textContent = `Top ${data.topPct}%`;
  $("pStanding").append(`Your best sprint ranks #${count(data.rank)} of ${count(data.results)} result${data.results === 1 ? "" : "s"} from ${count(data.players)} player${data.players === 1 ? "" : "s"}. `, top);
  $("pList").innerHTML = "";
  for (const e of data.entries) {
    const li = document.createElement("li");
    const cells = [new Date(e.playedAt).toLocaleDateString("en", { month: "short", day: "numeric" }), `${e.correct}/${e.total}`, `${Math.round((e.correct / e.total) * 100)}%`, `${(e.avgMs / 1000).toFixed(1)}s`];
    for (const c of cells) {
      const span = document.createElement("span");
      span.textContent = c;
      li.append(span);
    }
    $("pList").append(li);
  }
  $("pBody").classList.remove("hidden");
}

function flag(cc) {
  if (!cc || !/^[A-Z]{2}$/.test(cc)) return "🌐";
  return String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) + " " + cc;
}

function renderTour() {
  const [title, text] = TOUR[st.tourStep];
  $("tourStep").textContent = st.tourStep + 1;
  $("tourTitle").textContent = title;
  $("tourText").textContent = text;
  document.querySelectorAll("#tourDots i").forEach((d, i) => d.classList.toggle("on", i === st.tourStep));
  $("tourNext").textContent = st.tourStep === TOUR.length - 1 ? "Got it →" : "Continue →";
}

function endTour() {
  localStorage.setItem(TOUR_KEY, "1");
  location.hash = "#/";
  route();
}

function leavePlay() {
  st.run++;
  st.active = false;
  st.game = null;
  st.playing = false;
  st.sendPhase = false;
  closeReader();
}

function route() {
  const h = location.hash.replace(/^#\/?/, "");
  if (h !== "play" && h !== "setup") {
    if (st.game || st.session || st.active) leavePlay();
    if (h !== "results") stopCamera();
  }
  if (!localStorage.getItem(TOUR_KEY) && (h === "" || h === "home")) {
    st.tourStep = 0;
    renderTour();
    return show("tour");
  }
  if (h === "setup") {
    if (st.active) leavePlay();
    return enterSetup();
  }
  if (h === "leaderboard") return loadBoard();
  if (h === "progress") return loadProgress();
  if (h === "how") return show("how");
  if (h === "play") {
    if (st.active) return;
    if (localStorage.getItem(READY_KEY)) return quickStart();
    location.hash = "#/setup";
    return;
  }
  if (h === "results" && st.game) return;
  show("home");
}

$("tourNext").onclick = () => {
  if (st.tourStep >= TOUR.length - 1) return endTour();
  st.tourStep++;
  renderTour();
};
$("tourSkip").onclick = endTour;
function renderPick() {
  document.querySelectorAll(".pick").forEach((el) => {
    if (!el.children.length) el.innerHTML = `<span>Hand reader</span>${Object.entries(READERS).map(([id, r]) => `<button type="button" data-reader="${id}">${r.label}</button>`).join("")}`;
    el.querySelectorAll("button").forEach((b) => {
      b.classList.toggle("on", b.dataset.reader === st.reader);
      b.setAttribute("aria-pressed", String(b.dataset.reader === st.reader));
    });
  });
}
document.addEventListener("click", (e) => {
  const id = e.target.closest?.(".pick button")?.dataset.reader;
  if (!id || id === st.reader || st.active) return;
  st.reader = id;
  localStorage.setItem(READER_KEY, id);
  renderPick();
  if (!$("setup").classList.contains("hidden")) {
    closeReader();
    enterSetup();
  }
});
renderPick();
$("menuBtn").onclick = () => $("menuList").classList.toggle("hidden");
$("camBtn").onclick = enterSetup;
$("startBtn").onclick = startFromSetup;
$("prevPage").onclick = () => {
  st.page = Math.max(1, st.page - 1);
  loadBoard();
};
$("nextPage").onclick = () => {
  st.page++;
  loadBoard();
};
window.addEventListener("hashchange", route);
window.addEventListener("pagehide", () => closeReader());
route();
