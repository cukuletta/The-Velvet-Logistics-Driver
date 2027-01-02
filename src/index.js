// Cloudflare Worker giriş noktası: yönlendirme.
import { verifySignature, discordRest } from "./discord.js";
import { COMMANDS, handleInteraction, startRegistration, registrationStatus } from "./core.js";
import { deviceConfig, deviceStats, submitDispatch } from "./dispatches.js";
import { TEST_PAGE } from "./testpage.js";
import { refreshLiveBoard } from "./orders.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function route(request, env, deps = {}) {
  const db = deps.db ?? env.DB;
  const rest = deps.rest ?? discordRest(env);
  const now = deps.now ?? (() => new Date());
  const waitUntil = deps.waitUntil;
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname === "/interactions" && request.method === "POST") {
    const body = await request.text();
    const ok = await verifySignature(env.DISCORD_PUBLIC_KEY, request.headers.get("x-signature-ed25519") ?? "",
      request.headers.get("x-signature-timestamp") ?? "", body);
    if (!ok) return new Response("Geçersiz imza", { status: 401 });
    let interaction;
    try { interaction = JSON.parse(body); } catch { return new Response("Bozuk istek", { status: 400 }); }
    const res = await handleInteraction(interaction, { db, env, rest, now, waitUntil });
    if (res instanceof Response) return res;
    if (res instanceof FormData) return new Response(res, { status: 200 });
    return json(res);
  }

  if (pathname === "/api/register/start" && request.method === "POST") {
    const text = await request.text();
    if (text.length > 2000) return json({ error: "İstek çok büyük." }, 413);
    let input;
    try { input = JSON.parse(text); } catch { return json({ error: "Bozuk JSON." }, 400); }
    const r = await startRegistration(db, input, now());
    return r.ok ? json(r.body) : json({ error: r.error }, r.status);
  }

  if (pathname === "/api/register/status" && request.method === "GET") {
    const secret = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const r = await registrationStatus(db, url.searchParams.get("id"), secret, now());
    return json(r.body, r.status);
  }

  if (pathname === "/api/v1/device/config" && request.method === "GET") {
    const r = await deviceConfig(db, request, now(), env);
    return json(r.body, r.status);
  }

  if (pathname === "/api/v1/device/stats" && request.method === "GET") {
    const r = await deviceStats(db, request, now());
    return json(r.body, r.status);
  }

  if (pathname === "/api/v1/dispatches" && request.method === "POST") {
    const r = await submitDispatch(db, env, rest, request, now());
    return json(r.body, r.status);
  }

  if (pathname === "/setup" && request.method === "GET") {
    if (!env.SETUP_KEY) return new Response("Bulunamadı", { status: 404 });
    if (!safeEqual(url.searchParams.get("key") ?? "", env.SETUP_KEY)) return new Response("Yetkisiz", { status: 403 });
    await rest("PUT", `/applications/${env.DISCORD_APPLICATION_ID}/guilds/${env.GUILD_ID}/commands`, COMMANDS);
    return json({ registered: COMMANDS.map((c) => c.name) });
  }

  if (pathname === "/test-kayit" && request.method === "GET" && env.ENABLE_TEST_PAGE === "1")
    return new Response(TEST_PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

  if (pathname === "/") return new Response("Velvet Driver API çalışıyor.", { headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response("Bulunamadı", { status: 404 });
}

export default {
  async fetch(request, env, execCtx) {
    try { return await route(request, env, { waitUntil: (p) => execCtx.waitUntil(p) }); }
    catch (e) { console.error(e); return json({ error: "Sunucu hatası." }, 500); }
  },
  async scheduled(event, env, execCtx) {
    execCtx.waitUntil(refreshLiveBoard(env.DB, discordRest(env), new Date()));
  },
};
