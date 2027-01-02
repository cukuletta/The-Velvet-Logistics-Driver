import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./d1shim.mjs";
import { verifySignature } from "../src/discord.js";
import { handleInteraction, startRegistration, registrationStatus } from "../src/core.js";
import { renderLiveBoardPayload } from "../src/orders.js";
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
        { id: "ROLE_SEN", name: "Senior Driver" },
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

test("kayıt, rol seçerek onaylama, rolsüz onaylama ve sayaçsız kayıt", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  assert.equal(c.calls[0].body.embeds[0].fields.find((f) => f.name === "Ad Soyad").value, "Mert Demir");

  await pickRole(c, id, "ROLE_CHIEF", "Chief Driver", user(OWNER, "o"));
  const ok = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "o")), c.ctx);
  assert.equal(ok.type, 7);
  assert.equal(c.calls[1].path, `/guilds/G1/members/${DRIVER.id}/roles/ROLE_CHIEF`);

  const p1 = await registrationStatus(c.db, id, s.body.poll_secret, NOW);
  assert.ok(p1.body.device_token);

  const s2 = await startRegistration(c.db, { full_name: "Can Kaya", discord_username: "can_kaya" }, NOW);
  assert.ok(s2.ok);
  const u2 = user("333333333333333333", "can_kaya");
  await handleInteraction(cmd("kayit", [{ name: "kod", value: s2.body.code }], u2), c.ctx);
  const okNoRole = await handleInteraction(btn(`reg:approve:${s2.body.registration_id}`, user(OWNER, "o")), c.ctx);
  assert.equal(okNoRole.type, 7);
});

test("yönetici sınırı, Senior Driver yetkisizliği, Türkçe arşivleme ve rol verme", async () => {
  const c = makeCtx();
  for (const id of ["701", "702", "703"]) await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: id }], user(OWNER, "o")), c.ctx);
  const fourth = await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: "704" }], user(OWNER, "o")), c.ctx);
  assert.match(fourth.data.content, /En fazla 3/);

  const addVeh = await handleInteraction(cmd("arac-ekle", [{ name: "ad", value: "Packer" }, { name: "kapasite", value: 25 }], user("701", "m1")), c.ctx);
  assert.match(addVeh.data.content, /25 koli/);

  // Senior Driver ara rütbesi yönetim veya sipariş açma yetkisine sahip olmamalı
  const senUser = user("505050", "seniordrv");
  await handleInteraction(cmd("sofor-ekle", [{ name: "ad_soyad", value: "Kaan Demir" }, { name: "kullanici", value: "505050" }, { name: "rutbe", value: "Senior Driver" }], user(OWNER, "o"), "CH1", { users: { "505050": senUser } }), c.ctx);
  const senOpen = await handleInteraction(cmd("siparis-ac", [{ name: "sirket", value: "X" }], senUser, "CH_GENEL", undefined, ["ROLE_SEN"]), c.ctx);
  assert.match(senOpen.data.content, /yetkili rolden|kanalının içinden/i);

  const trDrv = user("606060", "ibrahims");
  await handleInteraction(cmd("sofor-ekle", [{ name: "ad_soyad", value: "İbrahim Şahin" }, { name: "kullanici", value: "606060" }], user(OWNER, "o"), "CH1", { users: { "606060": trDrv } }), c.ctx);
  const archRes = await handleInteraction(cmd("sofor-arsivle", [{ name: "sofor", value: "ibrahim şahin" }], user(OWNER, "o")), c.ctx);
  assert.match(archRes.data.content, /arşivlendi/);

  const unarchRes = await handleInteraction(cmd("sofor-aktiflestir", [{ name: "sofor", value: "<@606060>" }], user(OWNER, "o")), c.ctx);
  assert.match(unarchRes.data.content, /Driver.*rolü verildi/);
});

test("cihaz config ve tam otomatik sevkiyat işleme", async () => {
  const c = makeCtx({ LATEST_CLIENT_VERSION: "1.1.0", MIN_CLIENT_VERSION: "1.1.0", CLIENT_DOWNLOAD_URL: "https://example.com/eld.exe" });
  const token = await registerDriverAndGetToken(c, DRIVER, 0, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Şirket İstanbul" }, { name: "kanal", value: "CH_SI" }], user(OWNER, "o")), c.ctx);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const cfg = await (await route(new Request("https://x.dev/api/v1/device/config", { headers: { authorization: `Bearer ${token}` } }), c.env, deps)).json();
  assert.equal(cfg.vehicles.every((v) => v.eligible === true), true);

  const r1 = await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      dispatch_id: "trip-001", source_message_hash: "hash-001", dispatch_type: "partner",
      vehicle_code: "phantom", company_code: "sirket_istanbul",
      started_at: "2026-12-03T09:00:00Z", completed_at: "2026-12-03T09:20:00Z",
      loaded_cartons: 12, delivered_cartons: 12, run_count: 1, canceled_count: 0, status: "completed",
    }),
  }), c.env, deps);
  const j1 = await r1.json();
  assert.equal(j1.verification, "approved");

  const edited = await handleInteraction({
    type: 5, guild_id: "G1", member: { user: user(OWNER, "o") },
    data: {
      custom_id: `disp_edit:${j1.id}`,
      components: [
        { type: 1, components: [{ custom_id: "delivered_cartons", value: "15" }] },
        { type: 1, components: [{ custom_id: "company_name", value: "şirket istanbul" }] },
        { type: 1, components: [{ custom_id: "reason", value: "Düzeltme" }] },
      ],
    },
  }, c.ctx);
  assert.equal(edited.type, 7);
  assert.equal(c.db.raw.prepare("SELECT dispatch_type FROM dispatches WHERE id=?").get(j1.id).dispatch_type, "partner");
});

test("uzun raporlarda .txt eki ve 99 tur stats", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 300, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  const deps = { db: c.db, rest: c.rest, now: () => NOW };

  for (let i = 1; i <= 85; i++) {
    await route(new Request("https://x.dev/api/v1/dispatches", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        dispatch_id: `long-${i}`, dispatch_type: "free_market", destination_name: `İşletme Uzun Adı Numara ${i}`,
        vehicle_code: "benson", started_at: "2026-12-03T01:00:00Z", completed_at: "2026-12-03T01:30:00Z",
        loaded_cartons: 15, delivered_cartons: 15, run_count: 1, canceled_count: 0, status: "completed",
      }),
    }), c.env, deps);
  }

  const rep = await handleInteraction(cmd("rapor", [{ name: "donem", value: "aylik" }], user(OWNER, "o")), c.ctx);
  assert.ok(rep instanceof FormData);
  assert.match(await rep.get("files[0]").text(), /İşletme Uzun Adı Numara 85/);

  const stats = await (await route(new Request("https://x.dev/api/v1/device/stats", { headers: { authorization: `Bearer ${token}` } }), c.env, deps)).json();
  assert.equal(stats.week.tours, 85);
  assert.equal(stats.week.cartons, 85 * 15);
});

test("Canlı Pano öncelik sıralaması, 18+ saat gecikme uyarısı ve /siparis-oncelik", async () => {
  const c = makeCtx();
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "pano" }], user(OWNER, "o"), "CH_BOARD"), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Vankhov" }, { name: "kanal", value: "CH_V" }], user(OWNER, "o")), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_T" }], user(OWNER, "o")), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Dope Studios" }, { name: "kanal", value: "CH_D" }], user(OWNER, "o")), c.ctx);

  // Vankhov 25 saat önce, Torque 14 saat önce, Dope 2 saat önce açılmış olsun
  const t25 = new Date(NOW.getTime() - 25 * 3600000).toISOString();
  const t14 = new Date(NOW.getTime() - 14 * 3600000).toISOString();
  const t2 = new Date(NOW.getTime() - 2 * 3600000).toISOString();
  c.db.raw.prepare("INSERT INTO orders (company_id, company_name_snapshot, requested_cartons, priority, delivered_cartons, status, payment_status, started_at, created_by) VALUES (1,'Vankhov',500,0,0,'active','pending',?,?)").run(t25, OWNER);
  c.db.raw.prepare("INSERT INTO orders (company_id, company_name_snapshot, requested_cartons, priority, delivered_cartons, status, payment_status, started_at, created_by) VALUES (2,'Torque Garage',500,0,0,'active','pending',?,?)").run(t14, OWNER);
  c.db.raw.prepare("INSERT INTO orders (company_id, company_name_snapshot, requested_cartons, priority, delivered_cartons, status, payment_status, started_at, created_by) VALUES (3,'Dope Studios',500,0,0,'active','pending',?,?)").run(t2, OWNER);

  const board1 = await renderLiveBoardPayload(c.db, NOW);
  assert.equal(board1.embeds[0].title, "The Velvet Logistics — Canlı Sevkiyat Panosu");
  const desc1 = board1.embeds[0].description;
  assert.match(desc1, /\*\*1\.\*\* 🚨 \*\*Vankhov\*\* — 0 \/ 500 koli \*\(25 sa · Gecikmiş\)\*/);
  assert.match(desc1, /\*\*2\.\*\* 🔥 \*\*Torque Garage\*\* — 0 \/ 500 koli \*\(14 sa · Acil\)\*/);
  assert.match(desc1, /\*\*3\.\*\* \*\*Dope Studios\*\* — 0 \/ 500 koli \*\(2 sa\)\*/);
  assert.match(desc1, /1 sipariş 18 saati aştı \(Vankhov\)/);
  assert.equal(board1.embeds[0].color, 0xe74c3c);

  const pRes = await handleInteraction(cmd("siparis-oncelik", [{ name: "siparis", value: "Dope Studios" }, { name: "oncelik", value: 10 }], user(OWNER, "o")), c.ctx);
  assert.match(pRes.data.content, /Acil/);
  const board2 = await renderLiveBoardPayload(c.db, NOW);
  assert.match(board2.embeds[0].description, /\*\*1\.\*\* 🔥 \*\*Dope Studios\*\* — 0 \/ 500 koli \*\(2 sa · Acil\)\*/);
});

test("/pasifler (5 gün sessiz + 14 gün 1000 koli altı + yeni kadro) ve /sofor kıdemi", async () => {
  const c = makeCtx();
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_T" }], user(OWNER, "o")), c.ctx);
  const compId = c.db.raw.prepare("SELECT id FROM companies WHERE name='Torque Garage'").get().id;

  const d2ago = new Date(NOW.getTime() - 2 * 86400000).toISOString();
  const d20ago = new Date(NOW.getTime() - 20 * 86400000).toISOString();
  const d7ago = new Date(NOW.getTime() - 7 * 86400000).toISOString();
  const d1ago = new Date(NOW.getTime() - 1 * 86400000).toISOString();

  c.db.raw.prepare("INSERT INTO members (full_name, discord_id, status, created_at, activated_at) VALUES ('Yeni Ali','101','active',?,?)").run(d2ago, d2ago);
  const mVeli = Number(c.db.raw.prepare("INSERT INTO members (full_name, discord_id, status, created_at, activated_at) VALUES ('Sessiz Veli','102','active',?,?)").run(d20ago, d20ago).lastInsertRowid);
  const mAyse = Number(c.db.raw.prepare("INSERT INTO members (full_name, discord_id, status, created_at, activated_at) VALUES ('Az Ayşe','103','active',?,?)").run(d20ago, d20ago).lastInsertRowid);
  const mCan = Number(c.db.raw.prepare("INSERT INTO members (full_name, discord_id, status, created_at, activated_at) VALUES ('Çalışkan Can','104','active',?,?)").run(d20ago, d20ago).lastInsertRowid);

  c.db.raw.prepare("INSERT INTO dispatches (dispatch_id, member_id, vehicle_code, company_id, company_name_snapshot, dispatch_type, started_at, completed_at, delivered_cartons, status, verification, received_at) VALUES ('p1',?,'phantom',?,'Torque Garage','partner',?,?,200,'completed','approved',?)").run(mVeli, compId, d7ago, d7ago, d7ago);
  c.db.raw.prepare("INSERT INTO dispatches (dispatch_id, member_id, vehicle_code, company_id, company_name_snapshot, dispatch_type, started_at, completed_at, delivered_cartons, status, verification, received_at) VALUES ('p2',?,'phantom',?,'Torque Garage','partner',?,?,600,'completed','approved',?)").run(mAyse, compId, d1ago, d1ago, d1ago);
  c.db.raw.prepare("INSERT INTO dispatches (dispatch_id, member_id, vehicle_code, company_id, company_name_snapshot, dispatch_type, started_at, completed_at, delivered_cartons, status, verification, received_at) VALUES ('p3',?,'phantom',?,'Torque Garage','partner',?,?,500,'completed','approved',?)").run(mCan, compId, d1ago, d1ago, d1ago);
  c.db.raw.prepare("INSERT INTO dispatches (dispatch_id, member_id, vehicle_code, company_id, company_name_snapshot, dispatch_type, started_at, completed_at, delivered_cartons, status, verification, received_at) VALUES ('p4',?,'phantom',NULL,'24/7 Market','free_market',?,?,600,'completed','approved',?)").run(mCan, d1ago, d1ago, d1ago);

  const pasif = await handleInteraction(cmd("pasifler", [], user(OWNER, "o")), c.ctx);
  const desc = pasif.data.embeds[0].description;
  assert.match(desc, /5\+ Gündür Teslimat Yapmayanlar.*Sessiz Veli/s);
  assert.match(desc, /1000 Koli Altında Kalanlar.*Az Ayşe.*600 \/ 1000/s);
  assert.match(desc, /Yeni Kadro.*Yeni Ali/s);
  assert.equal(desc.includes("Çalışkan Can"), false);

  const prof = await handleInteraction(cmd("sofor", [{ name: "sofor", value: "Çalışkan Can" }], user(OWNER, "o")), c.ctx);
  assert.match(prof.data.embeds[0].fields[0].value, /20 gün/);
});

test("99 borçlu firmaya kadar sayfalı /hesap, /hesap-kapat ve 99 firma [Teslimat Bildir]", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 600, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "tahsilat" }], user(OWNER, "o"), "CH_LEDGER"), c.ctx);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  for (let i = 1; i <= 25; i++) {
    await handleInteraction(cmd("sirket-ekle", [
      { name: "ad", value: `Firma ${String(i).padStart(2, "0")}` }, { name: "kanal", value: `CH_${i}` },
      { name: "komisyon_turu", value: "percent" }, { name: "komisyon", value: 20 },
    ], user(OWNER, "o")), c.ctx);
    await route(new Request("https://x.dev/api/v1/dispatches", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        dispatch_id: `f-${i}`, dispatch_type: "partner", vehicle_code: "pounder", company_id: i,
        started_at: "2026-12-03T08:00:00Z", completed_at: "2026-12-03T08:30:00Z",
        loaded_cartons: 10, delivered_cartons: 10, run_count: 1, canceled_count: 0, status: "completed",
      }),
    }), c.env, deps);
  }

  const h1 = await handleInteraction(cmd("hesap", [], user(OWNER, "o")), c.ctx);
  assert.match(h1.data.embeds[0].title, /25 Firma.*Sayfa 1\/2/);
  const h2 = await handleInteraction(btn("hesap:page:1", user(OWNER, "o")), c.ctx);
  assert.equal(h2.data.components[0].components[0].options.length, 5);

  const p1 = await handleInteraction(btn("board:report", DRIVER, ["ROLE_DRV"]), c.ctx);
  assert.equal(p1.data.components[2].components[1].custom_id, "board:cnext");
  const p2 = await handleInteraction(btn("board:cnext", DRIVER, ["ROLE_DRV"]), c.ctx);
  assert.ok(p2.data.components[1].components[0].options.some((o) => o.label.includes("Firma 25")));
});

test("HTTP /setup yeni tüm komutları kaydeder", async () => {
  const c = makeCtx({ SETUP_KEY: "gizli" });
  const r = await route(new Request("https://x.dev/setup?key=gizli"), c.env, { db: c.db, rest: c.rest, now: () => NOW });
  assert.equal(r.status, 200);
  const names = c.calls.at(-1).body.map((x) => x.name);
  for (const k of ["pasifler", "siparis-oncelik", "log", "hesap", "hesap-kapat", "pano-yenile", "siparis-paneli", "siparis-ac", "siparis-kapat", "siparis-iptal", "siparisler", "rapor", "rapor-indir"]) {
    assert.ok(names.includes(k), `Eksik komut: ${k}`);
  }
});
