import { finishGame, json } from "../../../lib/server.js";
export const onRequestPost = (ctx) => finishGame(ctx);
export const onRequest = () => json(405, { error: "Use POST." });
