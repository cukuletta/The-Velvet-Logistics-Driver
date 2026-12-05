import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./d1shim.mjs";
import { verifySignature } from "../src/discord.js";
import { handleInteraction, startRegistration, registrationStatus, sha256Hex } from "../src/core.js";
import { route } from "../src/index.js";

const OWNER = "412908498364661760";
const NOW = new Date("2026-12-03T12:00:00Z");
const hex = (u8) => [...new Uint8Array(u8)].map((b) => b.toString(16).padStart(2, "0")).join("");

function makeCtx(extraEnv = {}) {
  const db = makeDb();
  const calls = [];
  const rest = async (method, path, body) => { calls.push({ method, path, body }); return { id: "MSG" + calls.length }; };
  const env = { OWNER_DISCORD_ID: OWNER, GUILD_ID: "G1", ...extraEnv };
  return { db, calls, env, rest, ctx: { db, env, rest, now: () => NOW } };
}
const user = (id, username) => ({ id, username, global_name: username });
const cmd = (name, options, u, channel_id = "CH1") =>
  ({ type: 2, guild_id: "G1", channel_id, member: { user: u }, data: { name, options } });
const btn = (custom_id, u) => ({ type: 3, guild_id: "G1", member: { user: u }, data: { custom_id } });
const roleSelect = (regId, roleId, roleName, u) => ({
  type: 3,
  guild_id: "G1",
  member: { user: u },
  data: {
    custom_id: `reg:role:${regId}`,
    component_type: 6,
    values: [roleId],
    resolved: { roles: { [roleId]: { id: roleId, name: roleName } } },
  },
});
const DRIVER = user("222222222222222222", "newdriver");

async function setApprovalChannel(c) {
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "onay" }], user(OWNER, "owner"), "CH1"), c.ctx);
}
async function registerAndClaim(c, u = DRIVER, counter = 1200, name = "Mert Demir") {
  const s = await startRegistration(c.db, { full_name: name, discord_username: "@" + u.username, counter }, NOW);
  assert.ok(s.ok, JSON.stringify(s));
  const r = await handleInteraction(cmd("kayit", [{ name: "kod", value: s.body.code.toLowerCase() }], u), c.ctx);
  return { s, r };
}
async function pickRole(c, regId, roleId = "ROLE_DRV", roleName = "Driver", u = user(OWNER, "owner")) {
  return handleInteraction(roleSelect(regId, roleId, roleName, u), c.ctx);
}

test("imza: geçerli kabul, bozuk/yanlış anahtar/değişmiş gövde reddedilir", async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = hex(await crypto.subtle.exportKey("raw", kp.publicKey));
  const sign = async (m) => hex(await crypto.subtle.sign("Ed25519", kp.privateKey, new TextEncoder().encode(m)));
  const sig = await sign("1700000000" + '{"type":1}');
  assert.equal(await verifySignature(pub, sig, "1700000000", '{"type":1}'), true);
  assert.equal(await verifySignature(pub, sig, "1700000000", '{"type":2}'), false);
  assert.equal(await verifySignature(pub, sig, "1700000001", '{"type":1}'), false);
  assert.equal(await verifySignature(pub, "zz", "1700000000", '{"type":1}'), false);
  const other = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub2 = hex(await crypto.subtle.exportKey("raw", other.publicKey));
  assert.equal(await verifySignature(pub2, sig, "1700000000", '{"type":1}'), false);
});

test("PING'e PONG döner", async () => {
  const c = makeCtx();
  assert.deepEqual(await handleInteraction({ type: 1 }, c.ctx), { type: 1 });
});

test("kayıt girdisi doğrulanır", async () => {
  const c = makeCtx();
  const bad = [
    { full_name: "Ab", discord_username: "x1", counter: 5 },
    { full_name: "Tek", discord_username: "x1", counter: 5 },
    { full_name: "Mert Demir", discord_username: "Bad Name!", counter: 5 },
    { full_name: "Mert Demir", discord_username: "mert", counter: -1 },
    { full_name: "Mert Demir", discord_username: "mert", counter: 1.5 },
    { full_name: "Mert Demir", discord_username: "mert", counter: "abc" },
  ];
  for (const b of bad) { const r = await startRegistration(c.db, b, NOW); assert.equal(r.ok, false); assert.equal(r.status, 400); }
});

test("aynı kullanıcı adıyla saatte en fazla 5 deneme", async () => {
  const c = makeCtx();
  for (let i = 0; i < 5; i++) assert.ok((await startRegistration(c.db, { full_name: "Mert Demir", discord_username: "mert", counter: i }, NOW)).ok);
  const r = await startRegistration(c.db, { full_name: "Mert Demir", discord_username: "mert", counter: 9 }, NOW);
  assert.equal(r.status, 429);
});

test("tam akış: kod -> /kayit -> rol seçmeden onay uyarısı -> rol seçimi -> sahip onayı -> Discord rolü + cihaz anahtarı", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  const { s, r } = await registerAndClaim(c);
  const id = s.body.registration_id;
  assert.match(r.data.content, /Kaydın alındı/);
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].path, "/channels/CH1/messages");
  const embed = c.calls[0].body.embeds[0];
  const counterField = embed.fields.find((f) => f.name.startsWith("Teslimat sayacı"));
  assert.match(counterField.name, /\/truckerlevels > üstteki teslimat rakamı/);
  assert.equal(counterField.value, "1200");
  assert.equal(c.calls[0].body.components[0].components[0].type, 6);
  assert.equal(c.calls[0].body.components[0].components[0].custom_id, `reg:role:${id}`);
  assert.equal(c.calls[0].body.components[1].components[0].custom_id, `reg:approve:${id}`);
  assert.deepEqual(c.calls[0].body.allowed_mentions, { parse: [] });

  const deniedRole = await pickRole(c, id, "ROLE_CHIEF", "Chief Driver", user("999", "rastgele"));
  assert.match(deniedRole.data.content, /yetki/i);

  const noRole = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "owner")), c.ctx);
  assert.match(noRole.data.content, /rolünü seç/i);
  assert.equal(c.db.raw.prepare("SELECT status FROM registrations WHERE id=?").get(id).status, "pending");

  const picked = await pickRole(c, id, "ROLE_CHIEF", "Chief Driver", user(OWNER, "owner"));
  assert.equal(picked.type, 7);
  assert.equal(picked.data.embeds[0].fields.find((f) => f.name === "Seçilen Discord Rolü").value, "<@&ROLE_CHIEF>");

  const denied = await handleInteraction(btn(`reg:approve:${id}`, user("999", "rastgele")), c.ctx);
  assert.match(denied.data.content, /yetki/i);
  assert.equal(c.db.raw.prepare("SELECT status FROM registrations WHERE id=?").get(id).status, "pending");

  const ok = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "owner")), c.ctx);
  assert.equal(ok.type, 7);
  assert.deepEqual(ok.data.components, []);
  assert.equal(ok.data.embeds[0].fields.find((f) => f.name === "Verilen Rol").value, "<@&ROLE_CHIEF>");
  assert.equal(c.calls[1].method, "PUT");
  assert.equal(c.calls[1].path, `/guilds/G1/members/${DRIVER.id}/roles/ROLE_CHIEF`);

  const m = c.db.raw.prepare("SELECT m.*, r.name AS rank FROM members m LEFT JOIN ranks r ON r.id=m.rank_id WHERE discord_id=?").get(DRIVER.id);
  assert.equal(m.status, "active"); assert.equal(m.counter_baseline, 1200); assert.equal(m.rank, "Chief Driver");

  const p1 = await registrationStatus(c.db, id, s.body.poll_secret, NOW);
  assert.equal(p1.body.status, "approved");
  assert.ok(p1.body.device_token && p1.body.device_token.length >= 40);
  const p2 = await registrationStatus(c.db, id, s.body.poll_secret, NOW);
  assert.equal(p2.body.status, "approved"); assert.equal(p2.body.device_token, undefined);
  const dev = c.db.raw.prepare("SELECT * FROM devices").all();
  assert.equal(dev.length, 1);
  assert.equal(dev[0].token_hash, await sha256Hex(p1.body.device_token));
});

test("Discord rol verme hatasında kayıt beklemede kalır", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  await pickRole(c, id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  c.ctx.rest = async () => { throw new Error("Discord 403: Missing Permissions"); };
  const res = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "o")), c.ctx);
  assert.match(res.data.content, /Rolleri Yönet/);
  assert.equal(c.db.raw.prepare("SELECT status FROM registrations WHERE id=?").get(id).status, "pending");
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM members WHERE discord_id=?").get(DRIVER.id).n, 0);
});

test("ikinci onay tıklaması 'zaten' der", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  await pickRole(c, id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "o")), c.ctx);
  const again = await handleInteraction(btn(`reg:reject:${id}`, user(OWNER, "o")), c.ctx);
  assert.match(again.data.content, /zaten/);
});

test("red akışı: üye oluşmaz, rol verilmez, cihaz verilmez", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  await pickRole(c, id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  const callsBefore = c.calls.length;
  const res = await handleInteraction(btn(`reg:reject:${id}`, user(OWNER, "o")), c.ctx);
  assert.equal(res.type, 7);
  assert.equal(c.calls.length, callsBefore);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM members WHERE discord_id=?").get(DRIVER.id).n, 0);
  const p = await registrationStatus(c.db, id, s.body.poll_secret, NOW);
  assert.equal(p.body.status, "rejected"); assert.equal(p.body.device_token, undefined);
});

test("yönetici (managers tablosu) onay verebilir", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  c.db.raw.prepare("INSERT INTO managers (discord_id, added_by, added_at) VALUES ('777', ?, 'x')").run(OWNER);
  const { s } = await registerAndClaim(c);
  await pickRole(c, s.body.registration_id, "ROLE_DRV", "Driver", user("777", "mudur"));
  const res = await handleInteraction(btn(`reg:approve:${s.body.registration_id}`, user("777", "mudur")), c.ctx);
  assert.equal(res.type, 7);
});

test("Discord kullanıcı adı uyuşmazsa /kayit reddedilir ve kod tüketilmez", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  const s = await startRegistration(c.db, { full_name: "Mert Demir", discord_username: "baskasi", counter: 10 }, NOW);
  const r = await handleInteraction(cmd("kayit", [{ name: "kod", value: s.body.code }], DRIVER), c.ctx);
  assert.match(r.data.content, /uyuşmuyor/);
  assert.equal(c.calls.length, 0);
  assert.equal(c.db.raw.prepare("SELECT status FROM registrations").get().status, "awaiting_discord");
});

test("bilinmeyen / süresi dolmuş / kullanılmış kod", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  assert.match((await handleInteraction(cmd("kayit", [{ name: "kod", value: "ZZZZ-9999" }], DRIVER), c.ctx)).data.content, /bulunamadı/);
  const s = await startRegistration(c.db, { full_name: "Mert Demir", discord_username: "newdriver", counter: 1 }, new Date("2026-12-03T10:00:00Z"));
  const late = await handleInteraction(cmd("kayit", [{ name: "kod", value: s.body.code }], DRIVER), c.ctx);
  assert.match(late.data.content, /süresi|kullanılmış/);
  const { s: s2, r } = await registerAndClaim(c);
  assert.match(r.data.content, /Kaydın alındı/);
  const reuse = await handleInteraction(cmd("kayit", [{ name: "kod", value: s2.body.code }], DRIVER), c.ctx);
  assert.match(reuse.data.content, /kullanılmış|süresi/);
});

test("onay kanalı ayarlı değilse /kayit kodu tüketmez", async () => {
  const c = makeCtx();
  const s = await startRegistration(c.db, { full_name: "Mert Demir", discord_username: "newdriver", counter: 1 }, NOW);
  const r = await handleInteraction(cmd("kayit", [{ name: "kod", value: s.body.code }], DRIVER), c.ctx);
  assert.match(r.data.content, /kanal/i);
  assert.equal(c.db.raw.prepare("SELECT status FROM registrations").get().status, "awaiting_discord");
});

test("Discord'a mesaj gidemezse kayıt geri alınır", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  c.ctx.rest = async () => { throw new Error("Discord 403"); };
  const s = await startRegistration(c.db, { full_name: "Mert Demir", discord_username: "newdriver", counter: 1 }, NOW);
  const r = await handleInteraction(cmd("kayit", [{ name: "kod", value: s.body.code }], DRIVER), c.ctx);
  assert.match(r.data.content, /iletilemedi/);
  assert.equal(c.db.raw.prepare("SELECT status FROM registrations").get().status, "awaiting_discord");
});

test("/kanal-ayarla yalnızca sahip için", async () => {
  const c = makeCtx();
  const r = await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "onay" }], user("555", "biri")), c.ctx);
  assert.match(r.data.content, /yetki|yalnızca/i);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM settings").get().n, 0);
  await setApprovalChannel(c);
  assert.equal(c.db.raw.prepare("SELECT value FROM settings WHERE key='approval_channel_id'").get().value, "CH1");
});

test("başka sunucudan gelen etkileşim reddedilir", async () => {
  const c = makeCtx();
  const it = cmd("kayit", [{ name: "kod", value: "AAAA-2222" }], DRIVER); it.guild_id = "BASKA";
  assert.match((await handleInteraction(it, c.ctx)).data.content, /yetkili değil/);
});

test("kadroda önceden kayıtlı üye kullanıcı adıyla eşleşir, çoğaltılmaz", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM members").get().n, 15);
  const u = user("333333333333333333", "capclons");
  const { s } = await registerAndClaim(c, u, 1087, "Grace Smith");
  await pickRole(c, s.body.registration_id, "ROLE_HEAD", "Head Driver", user(OWNER, "o"));
  await handleInteraction(btn(`reg:approve:${s.body.registration_id}`, user(OWNER, "o")), c.ctx);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM members").get().n, 15);
  const m = c.db.raw.prepare("SELECT m.*, r.name AS rank FROM members m LEFT JOIN ranks r ON r.id=m.rank_id WHERE discord_username='capclons'").get();
  assert.equal(m.discord_id, u.id); assert.equal(m.status, "active"); assert.equal(m.counter_baseline, 1087); assert.equal(m.rank, "Head Driver");
});

test("aktif üye yeni cihazla tekrar kaydolursa üye çoğalmaz, başlangıç sayacı değişmez", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  const a = await registerAndClaim(c, DRIVER, 1200);
  await pickRole(c, a.s.body.registration_id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  await handleInteraction(btn(`reg:approve:${a.s.body.registration_id}`, user(OWNER, "o")), c.ctx);
  const b = await registerAndClaim(c, DRIVER, 1500);
  await pickRole(c, b.s.body.registration_id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  await handleInteraction(btn(`reg:approve:${b.s.body.registration_id}`, user(OWNER, "o")), c.ctx);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM members WHERE discord_id=?").get(DRIVER.id).n, 1);
  assert.equal(c.db.raw.prepare("SELECT counter_baseline b FROM members WHERE discord_id=?").get(DRIVER.id).b, 1200);
});

test("arşivlenmiş üyenin kaydı onaylanmaz", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  c.db.raw.prepare("UPDATE members SET status='archived' WHERE discord_username='capclons'").run();
  const { s } = await registerAndClaim(c, user("333", "capclons"), 5, "Grace Smith");
  await pickRole(c, s.body.registration_id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  const r = await handleInteraction(btn(`reg:approve:${s.body.registration_id}`, user(OWNER, "o")), c.ctx);
  assert.match(r.data.content, /arşiv/i);
});

test("yanlış poll anahtarı reddedilir", async () => {
  const c = makeCtx();
  const s = await startRegistration(c.db, { full_name: "Mert Demir", discord_username: "newdriver", counter: 1 }, NOW);
  assert.equal((await registrationStatus(c.db, s.body.registration_id, "yanlis", NOW)).status, 403);
});

test("HTTP yönlendirici: imza zorunlu, /setup anahtarsız kapalı, test sayfası varsayılan kapalı", async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = hex(await crypto.subtle.exportKey("raw", kp.publicKey));
  const c = makeCtx({ DISCORD_PUBLIC_KEY: pub, DISCORD_APPLICATION_ID: "APP", SETUP_KEY: "gizli-anahtar" });
  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const body = JSON.stringify({ type: 1 });
  const ts = "1700000000";
  const sig = hex(await crypto.subtle.sign("Ed25519", kp.privateKey, new TextEncoder().encode(ts + body)));
  const post = (headers) => route(new Request("https://x.dev/interactions", { method: "POST", body, headers }), c.env, deps);
  assert.equal((await post({ "x-signature-ed25519": sig, "x-signature-timestamp": ts })).status, 200);
  assert.equal((await post({ "x-signature-ed25519": "00".repeat(64), "x-signature-timestamp": ts })).status, 401);
  assert.equal((await post({})).status, 401);

  assert.equal((await route(new Request("https://x.dev/setup"), c.env, deps)).status, 403);
  assert.equal((await route(new Request("https://x.dev/setup?key=yanlis"), c.env, deps)).status, 403);
  const okSetup = await route(new Request("https://x.dev/setup?key=gizli-anahtar"), c.env, deps);
  assert.equal(okSetup.status, 200);
  assert.equal(c.calls.at(-1).method, "PUT");
  assert.equal(c.calls.at(-1).path, "/applications/APP/guilds/G1/commands");
  assert.deepEqual(c.calls.at(-1).body.map((x) => x.name).sort(), ["kanal-ayarla", "kayit"]);
  assert.equal((await route(new Request("https://x.dev/setup?key=x"), { ...c.env, SETUP_KEY: undefined }, deps)).status, 404);

  assert.equal((await route(new Request("https://x.dev/test-kayit"), c.env, deps)).status, 404);
  assert.equal((await route(new Request("https://x.dev/test-kayit"), { ...c.env, ENABLE_TEST_PAGE: "1" }, deps)).status, 200);
});

test("HTTP API: kayıt başlat ve durum sorgula", async () => {
  const c = makeCtx();
  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const start = await route(new Request("https://x.dev/api/register/start", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ full_name: "Mert Demir", discord_username: "mert", counter: 1087 }),
  }), c.env, deps);
  assert.equal(start.status, 200);
  const j = await start.json();
  assert.match(j.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const st = await route(new Request(`https://x.dev/api/register/status?id=${j.registration_id}`, { headers: { authorization: "Bearer " + j.poll_secret } }), c.env, deps);
  assert.equal((await st.json()).status, "awaiting_discord");
  const bad = await route(new Request(`https://x.dev/api/register/status?id=${j.registration_id}`, { headers: { authorization: "Bearer x" } }), c.env, deps);
  assert.equal(bad.status, 403);
  const junk = await route(new Request("https://x.dev/api/register/start", { method: "POST", body: "{bozuk" }), c.env, deps);
  assert.equal(junk.status, 400);
});
