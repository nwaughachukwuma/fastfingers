import { submitAnswer, json } from "../../../lib/server.js";
export const onRequestPost = (ctx) => submitAnswer(ctx);
export const onRequest = () => json(405, { error: "Use POST." });
