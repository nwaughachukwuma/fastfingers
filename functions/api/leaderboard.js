import { leaderboard } from "../../lib/server.js";
export const onRequestGet = (ctx) => leaderboard(ctx);
