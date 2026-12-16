import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./d1shim.mjs";
import { verifySignature } from "../src/discord.js";
import { handleInteraction, startRegistration, registrationStatus } from "../src/core.js";
import { route } from "../src/index.js";

const OWNER = "412908498364661760";
const NOW = new Date("2026-12-03T12:00:00Z");
const hex = (u8) => [...new Uint8Array(u8)].map((b) => b.toString(16).padStart(2, "0")).join("");

function makeCtx(extraEnv = {}) {
  const db = makeDb();
  const calls = [];
  const rest = async (method, path, body) => { calls.push({ method, path, body }); return { id: "MSG" + calls.length }; };
  const env = { OWNER_DISCORD_ID: OWNER, GUILD_ID: "G1", DISCORD_APPLICATION_ID: "APP1", ...extraEnv };
  return { db, calls, env, rest, ctx: { db, env, rest, now: () => NOW } };
}
const user = (id, username) => ({ id, username, global_name: username });
const cmd = (name, options, u, channel_id = "CH1", resolved = undefined) =>
  ({ type: 2, guild_id: "G1", channel_id, member: { user: u }, data: { name, options, ...(resolved ? { resolved } : {}) } });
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
async function registerDriverAndGetToken(c, u = DRIVER, counter = 680, name = "Mert Demir") {
  await setApprovalChannel(c);
  const { s } = await registerAndClaim(c, u, counter, name);
  await pickRole(c, s.body.registration_id, "ROLE_DRV", "Driver", user(OWNER, "o"));
  await handleInteraction(btn(`reg:approve:${s.body.registration_id}`, user(OWNER, "o")), c.ctx);
  const p = await registrationStatus(c.db, s.body.registration_id, s.body.poll_secret, NOW);
  return p.body.device_token;
}

test("imza ve PING", async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = hex(await crypto.subtle.exportKey("raw", kp.publicKey));
  const sig = hex(await crypto.subtle.sign("Ed25519", kp.privateKey, new TextEncoder().encode("1700000000" + '{"type":1}')));
  assert.equal(await verifySignature(pub, sig, "1700000000", '{"type":1}'), true);
  assert.equal(await verifySignature(pub, sig, "1700000000", '{"type":2}'), false);
  const c = makeCtx();
  assert.deepEqual(await handleInteraction({ type: 1 }, c.ctx), { type: 1 });
});

test("kayıt, rol seçerek onaylama ve Discord'dan rol verme", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  assert.equal(c.calls[0].body.embeds[0].fields.find((f) => f.name === "Teslimat sayacı").value, "1200");
  const noRole = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "o")), c.ctx);
  assert.match(noRole.data.content, /rolünü seç/i);

  await pickRole(c, id, "ROLE_CHIEF", "Chief Driver", user(OWNER, "o"));
  const ok = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "o")), c.ctx);
  assert.equal(ok.type, 7);
  assert.equal(c.calls[1].method, "PUT");
  assert.equal(c.calls[1].path, `/guilds/G1/members/${DRIVER.id}/roles/ROLE_CHIEF`);

  const p1 = await registrationStatus(c.db, id, s.body.poll_secret, NOW);
  assert.ok(p1.body.device_token);
  const p2 = await registrationStatus(c.db, id, s.body.poll_secret, NOW);
  assert.equal(p2.body.device_token, undefined);
});

test("yönetici sınırı en fazla 3 ve araç ekleme sadece sahip", async () => {
  const c = makeCtx();
  for (const id of ["701", "702", "703"]) await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: id }], user(OWNER, "o")), c.ctx);
  const fourth = await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: "704" }], user(OWNER, "o")), c.ctx);
  assert.match(fourth.data.content, /En fazla 3/);

  const noVeh = await handleInteraction(cmd("arac-ekle", [{ name: "ad", value: "Packer" }, { name: "kapasite", value: 25 }, { name: "gerekli_teslimat", value: 750 }], user("999", "normal")), c.ctx);
  assert.match(noVeh.data.content, /yetkin yok/i);

  const addVeh = await handleInteraction(cmd("arac-ekle", [{ name: "ad", value: "Packer" }, { name: "kapasite", value: 25 }, { name: "gerekli_teslimat", value: 750 }], user(OWNER, "o")), c.ctx);
  assert.match(addVeh.data.content, /750\+ teslimat/);

  const listVeh = await handleInteraction(cmd("araclar", [], user("999", "x")), c.ctx);
  assert.match(listVeh.data.embeds[0].description, /Phantom.*30 koli.*1000\+ teslimat/);
  assert.match(listVeh.data.embeds[0].description, /Packer.*25 koli.*750\+ teslimat/);

  const rmVeh = await handleInteraction(cmd("arac-kaldir", [{ name: "arac", value: "packer" }], user(OWNER, "o")), c.ctx);
  assert.match(rmVeh.data.content, /kaldırıldı/);
});

test("cihaz config: 680 teslimatı olan şoför 20 koli kullanabilir, 30 koli kullanamaz", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 680, "Mert Demir");
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const res = await route(new Request("https://x.dev/api/v1/device/config", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.driver.current_counter, 680);
  assert.equal(j.free_market_enabled, true);
  assert.equal(j.vehicles.find((v) => v.vehicle_code === "pounder").eligible, true);
  assert.equal(j.vehicles.find((v) => v.vehicle_code === "phantom").eligible, false);
  assert.equal(j.companies[0].name, "Torque Garage");
});

test("sevkiyat gönderimi, modal düzenleme ve açık sipariş yokken kalıcı kanala onay mesajı", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 100, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const payload = {
    dispatch_id: "trip-001", source_message_hash: "hash-001", dispatch_type: "partner",
    vehicle_code: "phantom", company_code: "torque_garage",
    started_at: "2026-12-03T09:00:00Z", completed_at: "2026-12-03T09:20:00Z",
    loaded_cartons: 12, delivered_cartons: 12, run_count: 1, canceled_count: 0,
    order_counter_start: 101, order_counter_end: 101, status: "completed",
  };
  const r1 = await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(payload),
  }), c.env, deps);
  assert.equal(r1.status, 201);
  const j1 = await r1.json();
  assert.ok(j1.warnings.some((w) => w.includes("Seviye uyumsuzluğu")));

  const rDup = await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(payload),
  }), c.env, deps);
  assert.equal((await rDup.json()).duplicate, true);

  const modal = await handleInteraction(btn(`disp:edit:${j1.id}`, user(OWNER, "o")), c.ctx);
  assert.equal(modal.type, 9);
  const edited = await handleInteraction({
    type: 5, guild_id: "G1", member: { user: user(OWNER, "o") },
    data: {
      custom_id: `disp_edit:${j1.id}`,
      components: [
        { type: 1, components: [{ custom_id: "delivered_cartons", value: "15" }] },
        { type: 1, components: [{ custom_id: "company_name", value: "Torque Garage" }] },
        { type: 1, components: [{ custom_id: "reason", value: "Şoför 3 koli daha teslim etmiş" }] },
      ],
    },
  }, c.ctx);
  assert.equal(edited.type, 7);
  assert.equal(c.db.raw.prepare("SELECT COUNT(*) n FROM dispatch_edits").get().n, 1);

  const approved = await handleInteraction(btn(`disp:approve:${j1.id}`, user(OWNER, "o")), c.ctx);
  assert.equal(approved.type, 7);
  const partnerMsg = c.calls.find((x) => x.path === "/channels/CH_TG/messages");
  assert.ok(partnerMsg);
  assert.match(partnerMsg.body.embeds[0].fields.find((f) => f.name === "Teslim Edilen Koli").value, /15 adet/);
});

test("serbest piyasa, yönetici rapor yetkisi, CSV BOM, reddedilen sevkiyatta sayaç ve cihaz iptali", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 300, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  const deps = { db: c.db, rest: c.rest, now: () => NOW };

  const fm = await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      dispatch_id: "fm-001", dispatch_type: "free_market", destination_name: "24/7 Market",
      vehicle_code: "benson", started_at: "2026-12-03T01:00:00Z", completed_at: "2026-12-03T01:30:00Z",
      loaded_cartons: 15, delivered_cartons: 15, run_count: 1, canceled_count: 0,
      order_counter_start: 301, order_counter_end: 301, status: "completed",
    }),
  }), c.env, deps);
  const fmJson = await fm.json();
  await handleInteraction(btn(`disp:approve:${fmJson.id}`, user(OWNER, "o")), c.ctx);

  const rej = await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      dispatch_id: "fm-002", dispatch_type: "free_market", destination_name: "Test Market",
      vehicle_code: "benson", started_at: "2026-12-03T02:00:00Z", completed_at: "2026-12-03T02:30:00Z",
      loaded_cartons: 15, delivered_cartons: 15, run_count: 1, canceled_count: 0,
      order_counter_start: 302, order_counter_end: 302, status: "completed",
    }),
  }), c.env, deps);
  const rejJson = await rej.json();
  await handleInteraction(btn(`disp:reject:${rejJson.id}`, user(OWNER, "o")), c.ctx);

  const statsRes = await route(new Request("https://x.dev/api/v1/device/stats", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  const stats = await statsRes.json();
  assert.equal(stats.current_counter, 302);
  assert.equal(stats.week.cartons, 15);

  // Normal şoför rapor çekemez
  const deniedRep = await handleInteraction(cmd("rapor", [{ name: "donem", value: "haftalik" }], user("999", "sofor")), c.ctx);
  assert.match(deniedRep.data.content, /yöneticileri/i);

  // Yönetici çektiğinde kanalda görünür (flags: 0)
  const rep = await handleInteraction(cmd("rapor", [{ name: "donem", value: "haftalik" }], user(OWNER, "o")), c.ctx);
  assert.equal(rep.data.flags, 0);
  const desc = rep.data.embeds[0].description;
  assert.match(desc, /HAFTALIK TESLİMAT: \*\*15 ADET\*\*/);
  assert.match(desc, /Serbest Piyasa \(24\/7 Market\): 15 \[04:00-04:30 03\.12\.2026\]/);

  const csvResp = await handleInteraction(cmd("rapor-indir", [{ name: "donem", value: "haftalik" }], user(OWNER, "o")), c.ctx);
  assert.ok(csvResp instanceof FormData);
  const csvFile = csvResp.get("files[0]");
  assert.deepEqual([...new Uint8Array(await csvFile.arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(await csvFile.text(), /24\/7 Market/);

  await handleInteraction(cmd("cihaz-iptal", [{ name: "sofor", value: "Mert Demir" }], user(OWNER, "o")), c.ctx);
  const afterRevoke = await route(new Request("https://x.dev/api/v1/device/config", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  assert.equal(afterRevoke.status, 401);
});

test("şirket/sipariş: üye bazlı kanal izni -> onaylı log aktif kanala gider -> tamamla -> ödeme -> iptalde kanal silme", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 600, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("kategori-ayarla", [{ name: "amac", value: "aktif_kategori" }, { name: "kategori", value: "CAT_ACT" }], user(OWNER, "o")), c.ctx);
  await handleInteraction(cmd("kategori-ayarla", [{ name: "amac", value: "tamamlanan_kategori" }, { name: "kategori", value: "CAT_DONE" }], user(OWNER, "o")), c.ctx);

  await handleInteraction(cmd("sirket-ekle", [
    { name: "ad", value: "Elorence Perfume" }, { name: "kanal", value: "CH_EP" },
    { name: "ortak_kullanici", value: "555001" }, { name: "isletme_sahibi", value: "Ahmet" },
    { name: "komisyon_turu", value: "percent" }, { name: "komisyon", value: 10 },
  ], user(OWNER, "o")), c.ctx);

  await handleInteraction(cmd("sirket-duzenle", [{ name: "sirket", value: "Elorence Perfume" }, { name: "komisyon", value: 20 }], user(OWNER, "o")), c.ctx);

  const openRes = await handleInteraction(cmd("sevkiyat-ac", [{ name: "sirket", value: "Elorence Perfume" }, { name: "miktar", value: 1500 }], user(OWNER, "o")), c.ctx);
  assert.match(openRes.data.content, /başlatıldı/);
  const chCreate = c.calls.find((x) => x.method === "POST" && x.path === "/guilds/G1/channels");
  assert.equal(chCreate.body.name, "elorence-perfume-1500");
  assert.equal(chCreate.body.parent_id, "CAT_ACT");
  // @everyone engelli ve partner kullanıcı 555001 izinli olmalı
  assert.ok(chCreate.body.permission_overwrites.some((o) => o.id === "G1" && o.type === 0 && (BigInt(o.deny) & 1024n) !== 0n));
  assert.ok(chCreate.body.permission_overwrites.some((o) => o.id === "555001" && o.type === 1 && (BigInt(o.allow) & 1024n) !== 0n));

  const orderRow = c.db.raw.prepare("SELECT * FROM orders WHERE id=1").get();
  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const d1 = await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      dispatch_id: "ord-d1", dispatch_type: "partner", vehicle_code: "pounder", company_code: "elorence_perfume",
      started_at: "2026-12-03T08:00:00Z", completed_at: "2026-12-03T08:30:00Z",
      loaded_cartons: 20, delivered_cartons: 20, run_count: 1, canceled_count: 0, order_counter_start: 601, order_counter_end: 601, status: "completed",
    }),
  }), c.env, deps);
  await handleInteraction(btn(`disp:approve:${(await d1.json()).id}`, user(OWNER, "o")), c.ctx);

  // Onaylanan teslimat aktif sipariş kanalına düşmeli, kalıcı kanala değil
  assert.ok(c.calls.some((x) => x.method === "POST" && x.path === `/channels/${orderRow.discord_channel_id}/messages` && x.body?.embeds?.[0]?.title?.includes("Teslimat Bilgilendirmesi")));
  assert.equal(c.calls.some((x) => x.method === "POST" && x.path === "/channels/CH_EP/messages"), false);

  const doneRes = await handleInteraction(cmd("sevkiyat-tamamla", [{ name: "sevkiyat", value: "1" }], user(OWNER, "o")), c.ctx);
  assert.match(doneRes.data.content, /20 koli/);
  assert.match(doneRes.data.content, /\$2,000/);
  assert.equal(c.calls.some((x) => x.method === "PATCH" && x.body?.parent_id === "CAT_DONE"), false);

  const paid = await handleInteraction(btn("order:paid:1", user(OWNER, "o")), c.ctx);
  const chRename = c.calls.find((x) => x.method === "PATCH" && x.body?.parent_id === "CAT_DONE");
  assert.ok(chRename);
  assert.equal(chRename.body.name, "elorence-perfume-03-12-2026");
  assert.equal(paid.type, 7);
  assert.deepEqual(paid.data.components, []);
  assert.match(paid.data.embeds[0].fields.find((f) => f.name === "Ödeme Durumu").value, /ÖDEME ALINDI/);

  // Açılan siparişi iptal edince geçici Discord kanalı silinir
  await handleInteraction(cmd("sevkiyat-ac", [{ name: "sirket", value: "Elorence Perfume" }], user(OWNER, "o")), c.ctx);
  const order2 = c.db.raw.prepare("SELECT * FROM orders WHERE id=2").get();
  const cancelRes = await handleInteraction(cmd("sevkiyat-iptal", [{ name: "sevkiyat", value: "2" }], user(OWNER, "o")), c.ctx);
  assert.match(cancelRes.data.content, /iptal edildi/);
  assert.ok(c.calls.some((x) => x.method === "DELETE" && x.path === `/channels/${order2.discord_channel_id}`));

  await handleInteraction(cmd("sirket-arsivle", [{ name: "sirket", value: "Elorence Perfume" }], user(OWNER, "o")), c.ctx);
  const cfg = await route(new Request("https://x.dev/api/v1/device/config", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  assert.equal((await cfg.json()).companies.length, 0);

  await handleInteraction(cmd("sirket-aktiflestir", [{ name: "sirket", value: "Elorence Perfume" }], user(OWNER, "o")), c.ctx);
  const cfg2 = await route(new Request("https://x.dev/api/v1/device/config", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  assert.equal((await cfg2.json()).companies.length, 1);
});

test("HTTP /setup yeni tüm komutları kaydeder", async () => {
  const c = makeCtx({ SETUP_KEY: "gizli" });
  const r = await route(new Request("https://x.dev/setup?key=gizli"), c.env, { db: c.db, rest: c.rest, now: () => NOW });
  assert.equal(r.status, 200);
  const names = c.calls.at(-1).body.map((x) => x.name);
  for (const k of ["sirket-duzenle", "sirket-arsivle", "sirket-aktiflestir", "sevkiyat-ac", "sevkiyat-tamamla", "sevkiyat-iptal", "sevkiyatlar", "rapor", "rapor-indir"]) {
    assert.ok(names.includes(k), `Eksik komut: ${k}`);
  }
});

test("log: kadro şoförü program indirmeden bildirim gönderebilir, yabancı reddedilir", async () => {
  const c = makeCtx();
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("sofor-ekle", [{ name: "ad_soyad", value: "Deniz Aras" }, { name: "kullanici", value: "901" }], user(OWNER, "o"), "CH1", { users: { "901": { id: "901", username: "denizaras" } } }), c.ctx);

  const foreign = await handleInteraction(cmd("log", [
    { name: "arac", value: "imperial_ev" }, { name: "hedef", value: "24/7 Market" },
    { name: "koli", value: 5 }, { name: "baslangic_saati", value: "23:45" }, { name: "bitis_saati", value: "00:15" },
  ], user("999", "yabanci")), c.ctx);
  assert.match(foreign.data.content, /Kadroda kaydın bulunamadı/);

  const ok = await handleInteraction(cmd("log", [
    { name: "arac", value: "imperial_ev" }, { name: "hedef", value: "24/7 Market" },
    { name: "koli", value: 5 }, { name: "baslangic_saati", value: "23:45" }, { name: "bitis_saati", value: "00:15" },
  ], user("901", "denizaras")), c.ctx);
  assert.match(ok.data.content, /iletildi/);
  const shipMsg = c.calls.find((x) => x.path === "/channels/CH_SHIP/messages");
  assert.ok(shipMsg);
  assert.match(shipMsg.body.embeds[0].footer.text, /manuel_discord/);
});

test("iş ortağı kendi kanalından /sevkiyat-ac çalıştırabilir, başka kanaldan engellenir", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  await handleInteraction(cmd("kategori-ayarla", [{ name: "amac", value: "aktif_kategori" }, { name: "kategori", value: "CAT_ACT" }], user(OWNER, "o")), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);

  const wrongChan = await handleInteraction(cmd("sevkiyat-ac", [{ name: "miktar", value: 500 }], user("555002", "partner"), "CH_GENEL"), c.ctx);
  assert.match(wrongChan.data.content, /kendi iş ortağı kanalının/);

  const ok = await handleInteraction(cmd("sevkiyat-ac", [{ name: "miktar", value: 500 }], user("555002", "partner"), "CH_TG"), c.ctx);
  assert.match(ok.data.content, /başlatıldı/);
  assert.ok(c.calls.some((x) => x.path === "/channels/CH1/messages" && x.body?.content?.includes("Torque Garage")));
});

test("Chief Driver rütbesindeki şoför sevkiyat logunu onaylayabilir ama yönetim komutlarını kullanamaz", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);
  const chief = user("808", "chiefdrv");
  await handleInteraction(cmd("sofor-ekle", [{ name: "ad_soyad", value: "Can Chief" }, { name: "kullanici", value: "808" }, { name: "rutbe", value: "Chief Driver" }], user(OWNER, "o"), "CH1", { users: { "808": chief } }), c.ctx);

  await handleInteraction(cmd("log", [
    { name: "arac", value: "imperial_ev" }, { name: "hedef", value: "Torque Garage" },
    { name: "koli", value: 5 }, { name: "baslangic_saati", value: "21:00" }, { name: "bitis_saati", value: "21:10" },
  ], chief), c.ctx);

  const deniedRapor = await handleInteraction(cmd("rapor", [{ name: "donem", value: "haftalik" }], chief), c.ctx);
  assert.match(deniedRapor.data.content, /yöneticileri/i);

  const approved = await handleInteraction(btn("disp:approve:1", chief), c.ctx);
  assert.equal(approved.type, 7);
});
