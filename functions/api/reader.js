import { openReader } from "../../lib/server.js";
export const onRequest = (ctx) => openReader(ctx);
