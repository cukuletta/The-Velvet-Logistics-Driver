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
const cmd = (name, options, u, channel_id = "CH1", resolved = undefined) =>
  ({ type: 2, guild_id: "G1", channel_id, member: { user: u }, data: { name, options, ...(resolved ? { resolved } : {}) } });
const ac = (name, options, u) => ({ type: 4, guild_id: "G1", member: { user: u }, data: { name, options } });
const btn = (custom_id, u) => ({ type: 3, guild_id: "G1", member: { user: u }, data: { custom_id } });
const roleSelect = (regId, roleId, roleName, u) => ({
  type: 3, guild_id: "G1", member: { user: u },
  data: { custom_id: `reg:role:${regId}`, component_type: 6, values: [roleId], resolved: { roles: { [roleId]: { id: roleId, name: roleName } } } },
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

test("tam akış: kod -> /kayit -> rol seçmeden uyarı -> rol seçimi -> sahip onayı -> Discord rolü + cihaz anahtarı", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  const { s, r } = await registerAndClaim(c);
  const id = s.body.registration_id;
  assert.match(r.data.content, /Kaydın alındı/);
  assert.equal(c.calls.length, 1);
  const embed = c.calls[0].body.embeds[0];
  const counterField = embed.fields.find((f) => f.name.startsWith("Teslimat sayacı"));
  assert.equal(counterField.name, "Teslimat sayacı");
  assert.equal(counterField.value, "1200");

  const deniedRole = await pickRole(c, id, "ROLE_CHIEF", "Chief Driver", user("999", "rastgele"));
  assert.match(deniedRole.data.content, /yetki/i);

  const noRole = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "owner")), c.ctx);
  assert.match(noRole.data.content, /rolünü seç/i);

  const picked = await pickRole(c, id, "ROLE_CHIEF", "Chief Driver", user(OWNER, "owner"));
  assert.equal(picked.type, 7);
  assert.equal(picked.data.embeds[0].fields.find((f) => f.name === "Seçilen Discord Rolü").value, "<@&ROLE_CHIEF>");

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
  assert.equal(p2.body.device_token, undefined);
  const dev = c.db.raw.prepare("SELECT * FROM devices").all();
  assert.equal(dev[0].token_hash, await sha256Hex(p1.body.device_token));
});

test("Discord rol verme hatasında kayıt beklemede kalır", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  await pickRole(c, id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  c.ctx.rest = async () => { throw new Error("Discord 403"); };
  const res = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "o")), c.ctx);
  assert.match(res.data.content, /Rolleri Yönet/);
  assert.equal(c.db.raw.prepare("SELECT status FROM registrations WHERE id=?").get(id).status, "pending");
});

test("red akışı: üye oluşmaz, rol verilmez, cihaz verilmez", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  await pickRole(c, id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  const before = c.calls.length;
  const res = await handleInteraction(btn(`reg:reject:${id}`, user(OWNER, "o")), c.ctx);
  assert.equal(res.type, 7);
  assert.equal(c.calls.length, before);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM members WHERE discord_id=?").get(DRIVER.id).n, 0);
});

test("yönetici (managers tablosu) onay verebilir ve sahip en fazla 3 yönetici ekler", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  // Başkası yönetici ekleyemez
  const deny = await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: "701" }], user("999", "x")), c.ctx);
  assert.match(deny.data.content, /yalnızca sunucu sahibi/i);

  // Sahip 3 yönetici ekler, 4. engellenir
  for (const id of ["701", "702", "703"]) {
    const ok = await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: id }], user(OWNER, "o")), c.ctx);
    assert.match(ok.data.content, /eklendi/);
  }
  const fourth = await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: "704" }], user(OWNER, "o")), c.ctx);
  assert.match(fourth.data.content, /En fazla 3/);

  const { s } = await registerAndClaim(c);
  await pickRole(c, s.body.registration_id, "ROLE_DRV", "Driver", user("701", "m1"));
  const res = await handleInteraction(btn(`reg:approve:${s.body.registration_id}`, user("701", "m1")), c.ctx);
  assert.equal(res.type, 7);

  const rem = await handleInteraction(cmd("yonetici-cikar", [{ name: "kullanici", value: "703" }], user(OWNER, "o")), c.ctx);
  assert.match(rem.data.content, /çıkarıldı/);
  const list = await handleInteraction(cmd("yoneticiler", [], user(OWNER, "o")), c.ctx);
  assert.match(list.data.embeds[0].fields[1].name, /2\/3/);
});

test("kadroda önceden kayıtlı üye kullanıcı adıyla eşleşir, çoğaltılmaz", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  const u = user("333333333333333333", "capclons");
  const { s } = await registerAndClaim(c, u, 1087, "Grace Smith");
  await pickRole(c, s.body.registration_id, "ROLE_HEAD", "Head Driver", user(OWNER, "o"));
  await handleInteraction(btn(`reg:approve:${s.body.registration_id}`, user(OWNER, "o")), c.ctx);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM members").get().n, 15);
  const m = c.db.raw.prepare("SELECT m.*, r.name AS rank FROM members m LEFT JOIN ranks r ON r.id=m.rank_id WHERE discord_username='capclons'").get();
  assert.equal(m.discord_id, u.id); assert.equal(m.status, "active"); assert.equal(m.rank, "Head Driver");
});

test("arşivlenmiş üyenin kaydı onaylanmaz", async () => {
  const c = makeCtx(); await setApprovalChannel(c);
  c.db.raw.prepare("UPDATE members SET status='archived' WHERE discord_username='capclons'").run();
  const { s } = await registerAndClaim(c, user("333", "capclons"), 5, "Grace Smith");
  await pickRole(c, s.body.registration_id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  const r = await handleInteraction(btn(`reg:approve:${s.body.registration_id}`, user(OWNER, "o")), c.ctx);
  assert.match(r.data.content, /arşiv/i);
});

test("şoför ekle, düzenle, rütbe değiştir, arşivle (geçmiş silinmez) ve aktifleştir", async () => {
  const c = makeCtx();
  // Normal üye ekleyemez
  const no = await handleInteraction(cmd("sofor-ekle", [{ name: "ad_soyad", value: "Test Kisi" }, { name: "kullanici_adi", value: "testkisi" }], user("999", "x")), c.ctx);
  assert.match(no.data.content, /yetki/i);

  // Sahip şoför ekler (Discord kullanıcısı seçerek)
  const add = await handleInteraction(
    cmd("sofor-ekle", [{ name: "ad_soyad", value: "Kerem Yilmaz" }, { name: "kullanici", value: "888" }, { name: "sayac", value: 50 }], user(OWNER, "o"), "CH1", { users: { "888": { id: "888", username: "keremy" } } }),
    c.ctx
  );
  assert.match(add.data.content, /kadroya eklendi/);

  const acRes = await handleInteraction(ac("sofor-duzenle", [{ name: "sofor", value: "kerem", focused: true }], user(OWNER, "o")), c.ctx);
  assert.equal(acRes.type, 8);
  assert.ok(acRes.data.choices.some((x) => x.name.includes("Kerem Yilmaz")));
  const keremId = acRes.data.choices.find((x) => x.name.includes("Kerem Yilmaz")).value;

  const edit = await handleInteraction(cmd("sofor-duzenle", [{ name: "sofor", value: keremId }, { name: "yeni_ad", value: "Kerem Kaya" }, { name: "sayac", value: 75 }], user(OWNER, "o")), c.ctx);
  assert.match(edit.data.content, /güncellendi/);

  const rankChg = await handleInteraction(cmd("sofor-rutbe", [{ name: "sofor", value: keremId }, { name: "rutbe", value: "Chief Driver" }], user(OWNER, "o")), c.ctx);
  assert.match(rankChg.data.content, /Chief Driver/);

  // Geçmiş teslimatı olsa bile arşivleme silmez
  c.db.raw.prepare("INSERT INTO dispatches (dispatch_id, member_id, vehicle_code, company_name_snapshot, started_at, status, received_at) VALUES ('d1',?,'benson','Torque Garage','2026-12-03T10:00:00Z','completed','2026-12-03T10:15:00Z')").run(Number(keremId));
  const arch = await handleInteraction(cmd("sofor-arsivle", [{ name: "sofor", value: keremId }, { name: "sebep", value: "Pasif" }], user(OWNER, "o")), c.ctx);
  assert.match(arch.data.content, /arşivlendi/);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM dispatches WHERE member_id=?").get(Number(keremId)).n, 1);

  const unarch = await handleInteraction(cmd("sofor-aktiflestir", [{ name: "sofor", value: keremId }], user(OWNER, "o")), c.ctx);
  assert.match(unarch.data.content, /tekrar kadroya/);

  const list = await handleInteraction(cmd("soforler", [], user("999", "normal")), c.ctx);
  assert.match(list.data.embeds[0].description, /Kerem Kaya/);
});

test("rütbe ekleme ve üyesi olan rütbeyi silme koruması", async () => {
  const c = makeCtx();
  const add = await handleInteraction(cmd("rutbe-ekle", [{ name: "ad", value: "Stajyer" }, { name: "sira", value: 10 }], user(OWNER, "o")), c.ctx);
  assert.match(add.data.content, /eklendi/);
  await handleInteraction(cmd("sofor-rutbe", [{ name: "sofor", value: "Grace Smith" }, { name: "rutbe", value: "Stajyer" }], user(OWNER, "o")), c.ctx);

  const blocked = await handleInteraction(cmd("rutbe-sil", [{ name: "rutbe", value: "Stajyer" }], user(OWNER, "o")), c.ctx);
  assert.match(blocked.data.content, /personel bulunuyor/);

  await handleInteraction(cmd("sofor-rutbe", [{ name: "sofor", value: "Grace Smith" }, { name: "rutbe", value: "Driver" }], user(OWNER, "o")), c.ctx);
  const removed = await handleInteraction(cmd("rutbe-sil", [{ name: "rutbe", value: "Stajyer" }], user(OWNER, "o")), c.ctx);
  assert.match(removed.data.content, /kaldırıldı/);
});

test("araçlar ve iş ortağı ekleme/tamamlama", async () => {
  const c = makeCtx();
  const v = await handleInteraction(cmd("araclar", [], user("999", "normal")), c.ctx);
  assert.match(v.data.embeds[0].description, /Imperial EV.*5 koli/);
  assert.match(v.data.embeds[0].description, /Phantom.*30 koli/);

  // Başkası şirket ekleyemez
  const no = await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user("999", "x")), c.ctx);
  assert.match(no.data.content, /yalnızca sunucu sahibi/i);

  const add = await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);
  assert.match(add.data.content, /eklendi/);

  await handleInteraction(cmd("kategori-ayarla", [{ name: "amac", value: "tamamlanan_kategori" }, { name: "kategori", value: "CAT_DONE" }], user(OWNER, "o")), c.ctx);
  const done = await handleInteraction(cmd("sirket-tamamla", [{ name: "sirket", value: "Torque Garage" }], user(OWNER, "o")), c.ctx);
  assert.match(done.data.content, /tamamlandı/);
  assert.equal(c.calls.at(-1).method, "PATCH");
  assert.equal(c.calls.at(-1).path, "/channels/CH_TG");
  assert.equal(c.calls.at(-1).body.parent_id, "CAT_DONE");

  const list = await handleInteraction(cmd("sirketler", [], user("999", "normal")), c.ctx);
  assert.match(list.data.embeds[0].fields.find((f) => f.name.includes("Tamamlanmış")).value, /Torque Garage/);
});

test("HTTP yönlendirici: imza zorunlu, /setup yeni komutları kaydeder", async () => {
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

  const okSetup = await route(new Request("https://x.dev/setup?key=gizli-anahtar"), c.env, deps);
  assert.equal(okSetup.status, 200);
  const registeredNames = c.calls.at(-1).body.map((x) => x.name);
  for (const expected of ["kayit", "kanal-ayarla", "yonetici-ekle", "sofor-ekle", "soforler", "araclar", "sirket-ekle", "sirketler"]) {
    assert.ok(registeredNames.includes(expected), `Eksik komut: ${expected}`);
  }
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
  const st = await route(new Request(`https://x.dev/api/register/status?id=${j.registration_id}`, { headers: { authorization: "Bearer " + j.poll_secret } }), c.env, deps);
  assert.equal((await st.json()).status, "awaiting_discord");
});
