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

test("kayıt, rol seçerek onaylama, rolsüz onaylama ve sayaçsız kayıt", async () => {
  const c = makeCtx();
  await setApprovalChannel(c);
  const { s } = await registerAndClaim(c);
  const id = s.body.registration_id;
  assert.equal(c.calls[0].body.embeds[0].fields.find((f) => f.name === "Ad Soyad").value, "Mert Demir");
  assert.equal(c.calls[0].body.embeds[0].fields.some((f) => f.name.includes("sayacı")), false);

  await pickRole(c, id, "ROLE_CHIEF", "Chief Driver", user(OWNER, "o"));
  const ok = await handleInteraction(btn(`reg:approve:${id}`, user(OWNER, "o")), c.ctx);
  assert.equal(ok.type, 7);
  assert.equal(c.calls[1].method, "PUT");
  assert.equal(c.calls[1].path, `/guilds/G1/members/${DRIVER.id}/roles/ROLE_CHIEF`);

  const p1 = await registrationStatus(c.db, id, s.body.poll_secret, NOW);
  assert.ok(p1.body.device_token);

  // Sayaç verilmeden de kayıt başlatılabilir ve rolsüz onaylanabilir
  const s2 = await startRegistration(c.db, { full_name: "Can Kaya", discord_username: "can_kaya" }, NOW);
  assert.ok(s2.ok);
  const u2 = user("333333333333333333", "can_kaya");
  await handleInteraction(cmd("kayit", [{ name: "kod", value: s2.body.code }], u2), c.ctx);
  const callsBefore = c.calls.length;
  const okNoRole = await handleInteraction(btn(`reg:approve:${s2.body.registration_id}`, user(OWNER, "o")), c.ctx);
  assert.equal(okNoRole.type, 7);
  assert.equal(c.calls.slice(callsBefore).some((x) => x.method === "PUT"), false);
});

test("yönetici sınırı, araç ekleme, Türkçe arşivleme ve aktifleştirmede rol verme", async () => {
  const c = makeCtx();
  for (const id of ["701", "702", "703"]) await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: id }], user(OWNER, "o")), c.ctx);
  const fourth = await handleInteraction(cmd("yonetici-ekle", [{ name: "kullanici", value: "704" }], user(OWNER, "o")), c.ctx);
  assert.match(fourth.data.content, /En fazla 3/);

  const noVeh = await handleInteraction(cmd("arac-ekle", [{ name: "ad", value: "Packer" }, { name: "kapasite", value: 25 }], user("999", "normal")), c.ctx);
  assert.match(noVeh.data.content, /yetkin yok/i);

  const addVeh = await handleInteraction(cmd("arac-ekle", [{ name: "ad", value: "Packer" }, { name: "kapasite", value: 25 }], user("701", "m1")), c.ctx);
  assert.match(addVeh.data.content, /25 koli/);

  const listVeh = await handleInteraction(cmd("araclar", [], user("999", "x")), c.ctx);
  assert.match(listVeh.data.embeds[0].description, /Phantom.*30 koli/);
  assert.match(listVeh.data.embeds[0].description, /Packer.*25 koli/);

  // Türkçe isimli şoför ekle -> küçük harfle veya Discord ID ile arşivle -> aktifleştirince Discord rolü geri verilsin
  const trDrv = user("606060", "ibrahims");
  await handleInteraction(cmd("sofor-ekle", [{ name: "ad_soyad", value: "İbrahim Şahin" }, { name: "kullanici", value: "606060" }], user(OWNER, "o"), "CH1", { users: { "606060": trDrv } }), c.ctx);
  const archRes = await handleInteraction(cmd("sofor-arsivle", [{ name: "sofor", value: "ibrahim şahin" }], user(OWNER, "o")), c.ctx);
  assert.match(archRes.data.content, /arşivlendi/);

  const unarchRes = await handleInteraction(cmd("sofor-aktiflestir", [{ name: "sofor", value: "<@606060>" }], user(OWNER, "o")), c.ctx);
  assert.match(unarchRes.data.content, /Driver.*rolü verildi/);
  assert.ok(c.calls.some((x) => x.method === "PUT" && x.path === "/guilds/G1/members/606060/roles/ROLE_DRV"));
});

test("cihaz config: tüm araçlar açık ve güncelleme bilgisi", async () => {
  const c = makeCtx({ LATEST_CLIENT_VERSION: "1.2.0", MIN_CLIENT_VERSION: "1.1.0", CLIENT_DOWNLOAD_URL: "https://example.com/eld.exe" });
  const token = await registerDriverAndGetToken(c, DRIVER, 0, "Mert Demir");
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const res = await route(new Request("https://x.dev/api/v1/device/config", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.vehicles.every((v) => v.eligible === true), true);
  assert.equal(j.update_info.latest_version, "1.2.0");
});

test("tam otomatik sevkiyat işleme (sayaç uyarısız), modal düzenleme ve geri alma", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 100, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Şirket İstanbul" }, { name: "kanal", value: "CH_SI" }], user(OWNER, "o")), c.ctx);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  const payload = {
    dispatch_id: "trip-001", source_message_hash: "hash-001", dispatch_type: "partner",
    vehicle_code: "phantom", company_code: "sirket_istanbul",
    started_at: "2026-12-03T09:00:00Z", completed_at: "2026-12-03T09:20:00Z",
    loaded_cartons: 12, delivered_cartons: 12, run_count: 1, canceled_count: 0, status: "completed",
  };
  const r1 = await route(new Request("https://x.dev/api/v1/dispatches", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(payload),
  }), c.env, deps);
  assert.equal(r1.status, 201);
  const j1 = await r1.json();
  assert.equal(j1.verification, "approved");
  assert.equal(j1.warnings.some((w) => w.includes("Seviye") || w.includes("Sayaç")), false);

  const partnerMsg = c.calls.find((x) => x.method === "POST" && x.path === "/channels/CH_SI/messages");
  assert.ok(partnerMsg);

  // Düzenleme Türkçe şirket adını korur ve partner mesajını günceller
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
  assert.ok(c.calls.some((x) => x.method === "PATCH" && x.path.startsWith("/channels/CH_SI/messages/") && x.body?.embeds?.[0]?.fields?.some((f) => f.value.includes("15 adet"))));

  const rej = await handleInteraction(btn(`disp:reject:${j1.id}`, user(OWNER, "o")), c.ctx);
  assert.equal(rej.type, 7);
  assert.deepEqual(rej.data.components, []);
});

test("uzun raporlarda .txt eki, CSV BOM ve cihaz iptali", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 300, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);
  const deps = { db: c.db, rest: c.rest, now: () => NOW };

  // 85 teslimat ekleyerek /rapor'un 5400 karakteri aşıp .txt eki ürettiğini doğrula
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
  const txt = await rep.get("files[0]").text();
  assert.match(txt, /İşletme Uzun Adı Numara 85/);

  const statsRes = await route(new Request("https://x.dev/api/v1/device/stats", { headers: { authorization: `Bearer ${token}` } }), c.env, deps);
  const stats = await statsRes.json();
  assert.equal(stats.week.tours, 85);
  assert.equal(stats.week.cartons, 85 * 15);

  const csvResp = await handleInteraction(cmd("rapor-indir", [{ name: "donem", value: "haftalik" }], user(OWNER, "o")), c.ctx);
  assert.ok(csvResp instanceof FormData);
  const csvFile = csvResp.get("files[0]");
  assert.deepEqual([...new Uint8Array(await csvFile.arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf]);
});

test("Canlı Pano, 99 borçlu firmaya kadar sayfalı /hesap ve /hesap-kapat", async () => {
  const c = makeCtx();
  const token = await registerDriverAndGetToken(c, DRIVER, 600, "Mert Demir");
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "pano" }], user(OWNER, "o"), "CH_BOARD"), c.ctx);
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "tahsilat" }], user(OWNER, "o"), "CH_LEDGER"), c.ctx);

  const deps = { db: c.db, rest: c.rest, now: () => NOW };
  // 25 borçlu firma oluştur
  for (let i = 1; i <= 25; i++) {
    const cname = `Firma ${String(i).padStart(2, "0")}`;
    await handleInteraction(cmd("sirket-ekle", [
      { name: "ad", value: cname }, { name: "kanal", value: `CH_${i}` },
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
  assert.match(h1.data.embeds[0].description, /\$25,000 \(250 koli\)/);
  assert.equal(h1.data.components[1].components[1].custom_id, "hesap:page:1");

  const h2 = await handleInteraction(btn("hesap:page:1", user(OWNER, "o")), c.ctx);
  assert.equal(h2.type, 7);
  assert.match(h2.data.embeds[0].title, /Sayfa 2\/2/);
  assert.equal(h2.data.components[0].components[0].options.length, 5);

  const close1 = await handleInteraction(cmd("hesap-kapat", [{ name: "sirket", value: "Firma 01" }], user(OWNER, "o")), c.ctx);
  assert.match(close1.data.embeds[0].fields.find((f) => f.name === "Ödeme Durumu").value, /ÖDEME ALINDI/);
  assert.ok(c.calls.some((x) => x.path === "/channels/CH_1/messages" && x.body?.embeds?.[0]?.title?.includes("Ödeme Alındı")));
  assert.ok(c.calls.some((x) => x.path === "/channels/CH_LEDGER/messages" && x.body?.embeds?.[0]?.title?.includes("Tahsilat Defteri")));
});

test("99 firma sayfalı [Teslimat Bildir], otomatik şoför kaydı ve Chief Driver yetkisi", async () => {
  const c = makeCtx();
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  for (let i = 1; i <= 30; i++) {
    await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: `Şirket ${String(i).padStart(2, "0")}` }, { name: "kanal", value: `CH_${i}` }], user(OWNER, "o")), c.ctx);
  }

  const autoDrv = user("902", "otodrv");
  const p1 = await handleInteraction(btn("board:report", autoDrv, ["ROLE_DRV"], "Ege Kaya"), c.ctx);
  assert.equal(p1.data.components[2].components[1].custom_id, "board:cnext");

  const p2 = await handleInteraction(btn("board:cnext", autoDrv, ["ROLE_DRV"]), c.ctx);
  assert.equal(p2.type, 7);
  assert.ok(p2.data.components[1].components[0].options.some((o) => o.label.includes("Şirket 30")));

  await handleInteraction(sel("board:veh", ["pounder"], autoDrv, ["ROLE_DRV"]), c.ctx);
  await handleInteraction(sel("board:comp", ["30"], autoDrv, ["ROLE_DRV"]), c.ctx);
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
  assert.match(submitted.data.content, /Şirket 30.*44 koli/);

  const chief = user("808", "chiefdrv");
  const chiefOpen = await handleInteraction(cmd("siparis-ac", [{ name: "sirket", value: "Şirket 01" }], chief, "CH1", undefined, ["ROLE_CHIEF"]), c.ctx);
  assert.match(chiefOpen.data.content, /Canlı Panoya eklendi/);
  const chiefClose = await handleInteraction(cmd("siparis-kapat", [{ name: "siparis", value: "Şirket 01" }], chief, "CH1", undefined, ["ROLE_CHIEF"]), c.ctx);
  assert.match(chiefClose.data.content, /kapatıldı/);
});

test("iş ortağı kanal paneli ([Sipariş Başlat / Durum / Kapat]) ve başlık linki", async () => {
  const c = makeCtx();
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "sevkiyat" }], user(OWNER, "o"), "CH_SHIP"), c.ctx);
  await handleInteraction(cmd("kanal-ayarla", [{ name: "amac", value: "pano" }], user(OWNER, "o"), "CH_BOARD"), c.ctx);
  await handleInteraction(cmd("sirket-ekle", [{ name: "ad", value: "Torque Garage" }, { name: "kanal", value: "CH_TG" }], user(OWNER, "o")), c.ctx);

  const panelRes = await handleInteraction(cmd("siparis-paneli", [{ name: "sirket", value: "Torque Garage" }], user(OWNER, "o")), c.ctx);
  assert.match(panelRes.data.content, /başlığına bağlantı eklendi/);
  assert.ok(c.calls.some((x) => x.method === "PATCH" && x.path === "/channels/CH_TG" && x.body?.topic?.includes("https://discord.com/channels/G1/CH_TG/")));

  await handleInteraction(btn("partner:open:1", user("555002", "partner"), [], undefined, "CH_TG"), c.ctx);
  const openSubmit = await handleInteraction({
    type: 5, guild_id: "G1", channel_id: "CH_TG", member: { user: user("555002", "partner"), roles: [] },
    data: { custom_id: "partner_open:1", components: [{ type: 1, components: [{ custom_id: "miktar", value: "500" }] }] },
  }, c.ctx);
  assert.match(openSubmit.data.content, /Canlı Panoya eklendi/);

  const statusRes = await handleInteraction(btn("partner:status:1", user("555002", "partner"), [], undefined, "CH_TG"), c.ctx);
  assert.match(statusRes.data.embeds[0].fields[1].value, /Ödenecek Komisyon/);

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
