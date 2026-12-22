# snaq live: answer with your fingers

A free 10-question quiz. The player answers by holding up 1 to 5 fingers. The VLM Run Gateway realtime API (SystemOne) reads the finger count from the webcam. Cloudflare Pages hosts the app. Cloudflare D1 (SQLite) stores games and the leaderboard.

Live: https://gw-fastfingers.pages.dev

## Flow

| Step | What happens |
|---|---|
| Tour | 3 cards on the first visit only. "Skip tour" is available. |
| Home | Play now, or open the leaderboard. |
| Get ready | First game only: camera preview, live "I see 3" chip, name field, Start. Later games skip it; the menu item "Your name" opens it again. |
| Countdown | 5, 4, 3, 2, 1, drawn from the clock on each animation frame. |
| Question ×10 | 5 s ring timer. The highlighted option follows the hand. The last steady answer at 0 counts. |
| Result preview | Right or wrong, the correct option, a one-line "why". Next question starts by itself after 3.5 s. |
| Results | Score, accuracy, average answer time, rank, list of the 10 answers. |
| Leaderboard | Top scores (correct first, then faster average), your best and rank, country flag. |
| Your progress | Sprints, best, accuracy, day streak, your rank among all results and players, and your last 30 sprints. |

## Questions

- 163 questions: 34 multiple-choice in `lib/bank.js`, and 129 true/false in `lib/facts.js` (the 104 facts and the 25 active arithmetic prompts from the snaq question bank).
- Each game takes 5 multiple-choice and 5 true/false questions.
- The server shuffles the options of every question for each game, seeded by the game id, and scores against the shuffled order.

## Finger reading

- One SystemOne session per game on `WS /v1/ws/systemone`, opened by the server, question `fingers`, labels `none, one … five`, each with a written definition, `detail: "auto"`, `max_inflight: 1`.
- The page sends one 640 px JPEG, waits for its decision, then sends the next. Frames are sent only on the get-ready screen, during the countdown and while a question is open.
- An answer locks when two reads in a row agree with probability ≥ 0.5, or one read is ≥ 0.97. "No hand" and counts above the number of options do not clear a locked answer.
- Model: `google/gemma4-26b-a4b-it` (set `SYSTEMONE_MODEL`). See Accuracy for why it is not DiffusionGemma.
- EmbeddingGemma 2 is not used. It cannot make a count more accurate; it only skipped unchanged frames in Live Reactions.

## Hand highlight

SAM 3.1 finds the hands in each camera frame, and the page tints them. It does not read answers: Gemma 4 does that.

- One SAM 3.1 session per game on the Realtime API socket `WS /v1/ws`, model `facebook/sam3.1` (set `HANDS_MODEL`), method `segment`, prompt `hand`. The server opens it through `WS /api/hands`.
- The page sends 640 px JPEG frames on a timer, at the `max_fps` of the session (10 for SAM 3.1). It does not wait for replies. Up to `max_inflight` frames (3) can be in flight, thus one slow frame does not stop the highlight. The page uses only the newest reply.
- Each reply has one PNG label map and one box for each hand. The page tints the pixels of each hand with a score of 0.5 or more.
- A mask is approximately 150 ms old when it shows. To hide that, the page measures the speed of each hand from its last two boxes and moves the mask along that speed on each screen refresh. It moves the mask 70% of the way, for at most 300 ms, to keep overshoot small when the hand stops.
- The highlight goes off 500 ms after the last reply that has a hand.
- The game does not depend on it. When SAM 3.1 is busy, starting up or refused, the page shows no highlight and the game continues.
- The highlight has its own per-IP and per-day limits, with the same values as the reader. It does not use up reader plays.

## Free play and abuse limits

- One key pays for every player. It stays in the Pages Function secret `VLMRUN_API_KEY`. The browser opens `WS /api/reader` on the site; the Function opens the SystemOne session with the key and relays frames and decisions. No key or client secret reaches the browser.
- The Function writes the `session.create` itself, forwards only JPEG frames up to 400 kB, follows edge redirects, and closes a socket after `SECRET_SECONDS`.
- Limits, all in `wrangler.toml` `[vars]`: 30 sessions per IP per hour, 5,000 sessions per day in total, 60 games per IP per hour.
- The server holds the answer key. It scores each answer, takes answers in order and once only, and refuses answers that come before the timer could end.

## API

| Route | Use |
|---|---|
| `WS /api/reader` | Finger reader. Send JPEG frames, receive `decision` events. A refused socket gets `reader.refused` with a reason. |
| `WS /api/hands` | Hand highlight. Send JPEG frames, receive `realtime.delta.v1alpha` items with a mask of the hands. |
| `POST /api/game/start` | `{playerId, name}` → `gameId`, 10 questions without answers, timing. |
| `POST /api/game/answer` | `{gameId, index, choice, ms}` → `correct, answer, why`. |
| `POST /api/game/finish` | `{gameId}` → `correct, total, avgMs, rank`. |
| `GET /api/leaderboard` | `?page=&playerId=` → top 15 per page and your best. |
| `GET /api/progress` | `?playerId=` → sprints, best, accuracy, day streak, rank among all results, top percent, last 30 sprints. |

## Commands

```bash
npm install
npm test                         # 20 unit tests
npm run db:local                 # create the local D1 tables
node test/e2e-node.mjs           # full 10-question game on a mock gateway 
npx playwright install chromium && PLAYWRIGHT_PATH=$(npm root -g)/playwright node test/e2e.mjs   # same game in Chromium with a fake camera, saves screenshots to test/out/
VLMRUN_API_KEY=... npm run eval -- --dir eval-frames   # live SystemOne accuracy on labeled frames
```

## Deploy (needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`)

```bash
npx wrangler d1 create gw-fastfingers            # put the id in wrangler.toml database_id
npx wrangler d1 migrations apply gw-fastfingers --remote
npx wrangler pages project create gw-fastfingers --production-branch main
npx wrangler pages deploy public --project-name gw-fastfingers
npx wrangler pages secret put VLMRUN_API_KEY --project-name gw-fastfingers
npx wrangler pages secret put IP_SALT --project-name gw-fastfingers
```

Bind the D1 database to the Pages project as `DB` (the `wrangler.toml` binding does this on deploy).

## Accuracy

Labeled frames: 150 photos from the public Sign Language Digits Dataset (github.com/ardamavi/Sign-Language-Digits-Dataset), 25 each of 0 to 5 raised fingers. To make `eval-frames/`, copy `Dataset/0` … `Dataset/5` into `eval-frames/0` … `eval-frames/5`. Better still, add webcam frames of real players.

Proxy result (Dec 21, gateway `read_image`, same task as a one-digit prompt, 100 px photos; not yet the SystemOne socket):

| Model | All 150 frames | 1-5 fingers (125) | Two-read lock, 60 pairs | Cost per read |
|---|---|---|---|---|
| Gemma 4 26B | 98.0% | 98.4% | 58 of 58 locked right, 2 not locked | $0.00012 |
| DiffusionGemma 26B | 86.7% | 84.0% | 45 of 48 locked right, 12 not locked | $0.00042 |

DiffusionGemma calls 4 fingers "3" on 15 of 25 frames, so the game uses Gemma 4 26B. Raw rows are in `eval-proxy/`. `npm run eval` gives the real SystemOne numbers.
