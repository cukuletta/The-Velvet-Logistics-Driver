import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./d1shim.mjs";
import { verifySignature } from "../src/discord.js";
import { handleInteraction, startRegistration, registrationStatus } from "../src/core.js";
import { getDriverCurrentCounter } from "../src/dispatches.js";
import { route } from "../src/index.js";

const OWNER = "412908498364661760";
const NOW = new Date("2026-12-03T12:00:00Z");
const hex = (u8) => [...new Uint8Array(u8)].map((b) => b.toString(16).padStart(2, "0")).join("");

function makeCtx(extraEnv = {}) {
  const db = makeDb();
  const calls = [];
  const rest = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === "GET" && path.endsWith("/roles")) {
      return [
        { id: "ROLE_DRV", name: "Driver" },
        { id: "ROLE_CHIEF", name: "Chief Driver" },
      ];
    }
    return { id: "MSG" + calls.length };
  };
  const env = { OWNER_DISCORD_ID: OWNER, GUILD_ID: "G1", DISCORD_APPLICATION_ID: "APP1", ...extraEnv };
  return { db, calls, env, rest, ctx: { db, env, rest, now: () => NOW } };
}
const user = (id, username) => ({ id, username, global_name: username });
const cmd = (name, options, u, channel_id = "CH1", resolved = undefined, roles = [], nick = undefined) =>
  ({ type: 2, guild_id: "G1", channel_id, member: { user: u, roles, ...(nick ? { nick } : {}) }, data: { name, options, ...(resolved ? { resolved } : {}) } });
const btn = (custom_id, u, roles = [], nick = undefined, channel_id = "CH1") =>
  ({ type: 3, guild_id: "G1", channel_id, member: { user: u, roles, ...(nick ? { nick } : {}) }, data: { custom_id } });
const sel = (custom_id, values, u, roles = []) =>
  ({ type: 3, guild_id: "G1", member: { user: u, roles }, data: { custom_id, values } });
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

test("kayıt, rol seçerek onaylama ve rolsüz onaylama", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  assert.equal(c.calls[0].body.embeds[0].fields.find((f) => f.name === "Teslimat sayacı").value, "1200");

  await pickRole(c, id, "ROLE_CHIEF", "Chief Driver", user(OWNER, "o"));
  const ok = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "o")), c.ctx);
  assert.equal(ok.type, 7);
  assert.equal(c.calls[1].method, "PUT");
  assert.equal(c.calls[1].path, `/guilds/G1/members/${DRIVER.id}/roles/ROLE_CHIEF`);

  const p1 = await registrationStatus(c.db, id, s.body.poll_secret, NOW);
  assert.ok(p1.body.device_token);

  const u2 = user("333333333333333333", "no_role_drv");
  const r2 = await registerAndClaim(c, u2, 50, "Can Kaya");
  const callsBefore = c.calls.length;
  const okNoRole = await handleInteraction(btn(`reg:approve:${r2.s.body.registration_id}`, user(OWNER, "o")), c.ctx);
  assert.equal(okNoRole.type, 7);
  assert.equal(c.calls.slice(callsBefore).some((x) => x.method === "PUT"), false);
});

test("yönetici sınırı en fazla 3 ve araç ekleme yetkisi", async () => {
  const c = makeCtx();
  for (const id of ["701", "702", "703"]) await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: id }], user(OWNER, "o")), c.ctx);
  const fourth = await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: "704" }], user(OWNER, "o")), c.ctx);
  assert.match(fourth.data.content, /En fazla 3/);

  const noVeh = await handleInteraction(cmd("arac-ekle", [{ name: "ad", value: "Packer" }, { name: "kapasite", value: 25 }, { name: "gerekli_teslimat", value: 750 }], user("999", "normal")), c.ctx);
  assert.match(noVeh.data.content, /yetkin yok/i);

  const addVeh = await handleInteraction(cmd("arac-ekle", [{ name: "ad", value: "Packer" }, { name: "kapasite", value: 25 }, { name: "gerekli_teslimat", value: 750 }], user("701", "m1")), c.ctx);
  assert.match(addVeh.data.content, /750\+ teslimat/);

  const listVeh = await handleInteraction(cmd("araclar", [], user("999", "x")), c.ctx);
  assert.match(listVeh.data.embeds[0].description, /Phantom.*30 koli.*1000\+ teslimat/);
  assert.match(listVeh.data.embeds[0].description, /Packer.*25 koli.*750\+ teslimat/);

  const rmVeh = await handleInteraction(cmd("arac-kaldir", [{ name: "arac", value: "packer" }], user(OWNER, "o")), c.ctx);
  assert.match(rmVeh.data.content, /kaldırıldı/);
});

test("cihaz config: 680 teslimat seviye kontrolü ve güncelleme bilgisi", async () => {
  const c = makeCtx({ LATEST_CLIENT_VERSION: "1.2.0", MIN_CLIENT_VERSION: "1.1.0", CLIENT_DOWNLOAD_URL: "https://example.com/eld.exe" });
  const token = await registerDriverAndGetToken(c, DRIVER, 680, "Mert Demir");
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const res = await route(new Request("https://x.dev/api/v1/device/config", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.driver.current_counter, 680);
  assert.equal(j.vehicles.find((v) => v.vehicle_code === "pounder").eligible, true);
  assert.equal(j.vehicles.find((v) => v.vehicle_code === "phantom").eligible, false);
  assert.equal(j.update_info.latest_version, "1.2.0");
});

test("tam otomatik sevkiyat işleme, sonradan modal düzenleme ve geri alma", async () => {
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
  assert.equal(j1.verification, "approved");

  const partnerMsg = c.calls.find((x) => x.method === "POST" && x.path === "/channels/CH_TG/messages");
  assert.ok(partnerMsg);
  assert.match(partnerMsg.body.embeds[0].fields.find((f) => f.name === "Teslim Edilen Koli").value, /12 adet/);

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
  assert.ok(c.calls.some((x) => x.method === "PATCH" && x.path.startsWith("/channels/CH_TG/messages/") && x.body?.embeds?.[0]?.fields?.some((f) => f.value.includes("15 adet"))));

  const rej = await handleInteraction(btn(`disp:reject:${j1.id}`, user(OWNER, "o")), c.ctx);
  assert.equal(rej.type, 7);
  assert.deepEqual(rej.data.components, []);
  assert.ok(c.calls.some((x) => x.method === "DELETE" && x.path.startsWith("/channels/CH_TG/messages/")));
});

test("serbest piyasa, yönetici rapor yetkisi, CSV BOM ve cihaz iptali", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 300, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  const deps = { db: c.db, rest: c.rest, now: () => NOW };

  await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      dispatch_id: "fm-001", dispatch_type: "free_market", destination_name: "24/7 Market",
      vehicle_code: "benson", started_at: "2026-12-03T01:00:00Z", completed_at: "2026-12-03T01:30:00Z",
      loaded_cartons: 15, delivered_cartons: 15, run_count: 1, canceled_count: 0,
      order_counter_start: 301, order_counter_end: 301, status: "completed",
    }),
  }), c.env, deps);

  const deniedRep = await handleInteraction(cmd("rapor", [{ name: "donem", value: "haftalik" }], user("999", "sofor")), c.ctx);
  assert.match(deniedRep.data.content, /yöneticileri/i);

  const rep = await handleInteraction(cmd("rapor", [{ name: "donem", value: "haftalik" }], user(OWNER, "o")), c.ctx);
  assert.equal(rep.data.flags, 0);
  assert.match(rep.data.embeds[0].description, /HAFTALIK TESLİMAT: \*\*15 ADET\*\*/);

  const csvResp = await handleInteraction(cmd("rapor-indir", [{ name: "donem", value: "haftalik" }], user(OWNER, "o")), c.ctx);
  assert.ok(csvResp instanceof FormData);
  const csvFile = csvResp.get("files[0]");
  assert.deepEqual([...new Uint8Array(await csvFile.arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf]);

  await handleInteraction(cmd("cihaz-iptal", [{ name: "sofor", value: "Mert Demir" }], user(OWNER, "o")), c.ctx);
  const afterRevoke = await route(new Request("https://x.dev/api/v1/device/config", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  assert.equal(afterRevoke.status, 401);
});

test("Canlı Pano, /siparis-ac /siparis-kapat, eski duyuru silme ve /hesap & /hesap-kapat", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 600, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "pano" }], user(OWNER, "o"), "CH_BOARD"), c.ctx);
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "tahsilat" }], user(OWNER, "o"), "CH_LEDGER"), c.ctx);

  await handleInteraction(cmd("sirket-ekle", [
    { name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" },
    { name: "isletme_sahibi", value: "Ahmet" }, { name: "komisyon_turu", value: "percent" }, { name: "komisyon", value: 20 },
  ], user(OWNER, "o")), c.ctx);

  const openRes = await handleInteraction(cmd("siparis-ac", [{ name: "sirket", value: "Torque Garage" }, { name: "miktar", value: 1500 }], user(OWNER, "o")), c.ctx);
  assert.match(openRes.data.content, /Canlı Panoya eklendi/);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      dispatch_id: "ord-d1", dispatch_type: "partner", vehicle_code: "pounder", company_code: "torque_garage",
      started_at: "2026-12-03T08:00:00Z", completed_at: "2026-12-03T08:30:00Z",
      loaded_cartons: 20, delivered_cartons: 20, run_count: 1, canceled_count: 0, order_counter_start: 601, order_counter_end: 601, status: "completed",
    }),
  }), c.env, deps);

  // Sipariş kapatılınca eski duyuru mesajı da silinir
  const callsBeforeClose = c.calls.length;
  await handleInteraction(cmd("siparis-kapat", [{ name: "siparis", value: "Torque Garage" }], user(OWNER, "o")), c.ctx);
  assert.ok(c.calls.slice(callsBeforeClose).some((x) => x.method === "DELETE" && x.path.startsWith("/channels/CH_BOARD/messages/")));

  await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      dispatch_id: "ord-d2", dispatch_type: "partner", vehicle_code: "pounder", company_code: "torque_garage",
      started_at: "2026-12-03T09:00:00Z", completed_at: "2026-12-03T09:15:00Z",
      loaded_cartons: 10, delivered_cartons: 10, run_count: 1, canceled_count: 0, order_counter_start: 602, order_counter_end: 602, status: "completed",
    }),
  }), c.env, deps);

  const hesapAll = await handleInteraction(cmd("hesap", [], user(OWNER, "o")), c.ctx);
  assert.match(hesapAll.data.embeds[0].description, /Torque Garage.*30 koli.*\$3,000/);
  const picked = await handleInteraction(sel("hesap:pick", ["1"], user(OWNER, "o")), c.ctx);
  assert.equal(picked.data.components[0].components[0].custom_id, "hesap:paid:1");

  const paid = await handleInteraction(btn("hesap:paid:1", user(OWNER, "o")), c.ctx);
  assert.equal(paid.type, 7);
  assert.match(paid.data.embeds[0].fields.find((f) => f.name === "Ödeme Durumu").value, /ÖDEME ALINDI/);
  assert.ok(c.calls.some((x) => x.path === "/channels/CH_TG/messages" && x.body?.embeds?.[0]?.title?.includes("Ödeme Alındı")));
  assert.ok(c.calls.some((x) => x.path === "/channels/CH_LEDGER/messages" && x.body?.embeds?.[0]?.title?.includes("Tahsilat Defteri")));
});

test("26+ firma menüsü, otomatik şoför kaydı ve Chief Driver sipariş/geri alma yetkisi", async () => {
  const c = makeCtx();
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  for (let i = 1; i <= 26; i++) {
    await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: `Firma ${String(i).padStart(2, "0")}` }, { name: "kanal", value: `CH_${i}` }], user(OWNER, "o")), c.ctx);
  }

  const autoDrv = user("902", "otodrv");
  const pickRes = await handleInteraction(btn("board:report", autoDrv, ["ROLE_DRV"], "Ege Kaya"), c.ctx);
  assert.equal(pickRes.data.components.length, 4); // 1 araç + 2 firma listesi + 1 devam butonu
  assert.equal(pickRes.data.components[2].components[0].custom_id, "board:comp2");

  const autoMember = c.db.raw.prepare("SELECT * FROM members WHERE discord_id='902'").get();
  assert.equal(autoMember.full_name, "Ege Kaya");

  await handleInteraction(sel("board:veh", ["pounder"], autoDrv, ["ROLE_DRV"]), c.ctx);
  await handleInteraction(sel("board:comp2", ["26"], autoDrv, ["ROLE_DRV"]), c.ctx); // Firma 26
  const modal = await handleInteraction(btn("board:next", autoDrv, ["ROLE_DRV"]), c.ctx);
  assert.equal(modal.type, 9);

  const submitted = await handleInteraction({
    type: 5, guild_id: "G1", member: { user: autoDrv, roles: ["ROLE_DRV"] },
    data: {
      custom_id: "board_submit",
      components: [
        { type: 1, components: [{ custom_id: "koli", value: "44" }] },
        { type: 1, components: [{ custom_id: "baslangic_saati", value: "21:00" }] },
        { type: 1, components: [{ custom_id: "bitis_saati", value: "21:20" }] },
      ],
    },
  }, c.ctx);
  assert.equal(submitted.type, 7);
  assert.deepEqual(submitted.data.components, []);
  assert.match(submitted.data.content, /Firma 26.*44 koli/);
  assert.equal(await getDriverCurrentCounter(c.db, autoMember.id, autoMember.counter_baseline), 3);

  // Chief Driver sipariş açabilir, kapatabilir ve sevkiyatı geri alabilir
  const chief = user("808", "chiefdrv");
  const chiefOpen = await handleInteraction(cmd("siparis-ac", [{ name: "sirket", value: "Firma 01" }], chief, "CH1", undefined, ["ROLE_CHIEF"]), c.ctx);
  assert.match(chiefOpen.data.content, /Canlı Panoya eklendi/);
  const chiefClose = await handleInteraction(cmd("siparis-kapat", [{ name: "siparis", value: "Firma 01" }], chief, "CH1", undefined, ["ROLE_CHIEF"]), c.ctx);
  assert.match(chiefClose.data.content, /kapatıldı/);

  const reverted = await handleInteraction(btn("disp:reject:1", chief, ["ROLE_CHIEF"]), c.ctx);
  assert.equal(reverted.type, 7);
});

test("iş ortağı kanal paneli ([Sipariş Başlat / Durum / Kapat]) ve başlık linki", async () => {
  const c = makeCtx();
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "pano" }], user(OWNER, "o"), "CH_BOARD"), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);

  const panelRes = await handleInteraction(cmd("siparis-paneli", [{ name: "sirket", value: "Torque Garage" }], user(OWNER, "o")), c.ctx);
  assert.match(panelRes.data.content, /başlığına bağlantı eklendi/);
  assert.ok(c.calls.some((x) => x.method === "PUT" && x.path.startsWith("/channels/CH_TG/pins/")));
  assert.ok(c.calls.some((x) => x.method === "PATCH" && x.path === "/channels/CH_TG" && x.body?.topic?.includes("https://discord.com/channels/G1/CH_TG/")));

  const wrongChan = await handleInteraction(btn("partner:open:1", user("555002", "partner"), [], undefined, "CH_GENEL"), c.ctx);
  assert.match(wrongChan.data.content, /kendi kanalında/);

  const openModal = await handleInteraction(btn("partner:open:1", user("555002", "partner"), [], undefined, "CH_TG"), c.ctx);
  assert.equal(openModal.type, 9);
  const openSubmit = await handleInteraction({
    type: 5, guild_id: "G1", channel_id: "CH_TG", member: { user: user("555002", "partner"), roles: [] },
    data: { custom_id: "partner_open:1", components: [{ type: 1, components: [{ custom_id: "miktar", value: "500" }] }] },
  }, c.ctx);
  assert.match(openSubmit.data.content, /Canlı Panoya eklendi/);

  const statusRes = await handleInteraction(btn("partner:status:1", user("555002", "partner"), [], undefined, "CH_TG"), c.ctx);
  assert.match(statusRes.data.embeds[0].fields[0].value, /500 koli/);

  const closeRes = await handleInteraction(btn("partner:close:1", user("555002", "partner"), [], undefined, "CH_TG"), c.ctx);
  assert.match(closeRes.data.content, /kapatıldı/);
});

test("HTTP /setup yeni tüm komutları kaydeder", async () => {
  const c = makeCtx({ SETUP_KEY: "gizli" });
  const r = await route(new Request("https://x.dev/setup?key=gizli"), c.env, { db: c.db, rest: c.rest, now: () => NOW });
  assert.equal(r.status, 200);
  const names = c.calls.at(-1).body.map((x) => x.name);
  for (const k of ["log", "hesap", "hesap-kapat", "pano-yenile", "siparis-paneli", "siparis-ac", "siparis-kapat", "siparis-iptal", "siparisler", "rapor", "rapor-indir"]) {
    assert.ok(names.includes(k), `Eksik komut: ${k}`);
  }
});
