import { startGame, json } from "../../../lib/server.js";
export const onRequestPost = (ctx) => startGame(ctx);
export const onRequest = () => json(405, { error: "Use POST." });
