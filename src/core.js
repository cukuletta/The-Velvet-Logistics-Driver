// Kayıt/onay mantığı ve etkileşim yönlendirme.
import { ADMIN_COMMANDS, handleAdminCommand, handleAutocomplete } from "./admin.js";
import { ORDER_COMMANDS, handleOrderCommand, handleOrderButton, handlePartnerButton, handlePartnerModal, refreshLiveBoard } from "./orders.js";
import { DISPATCH_COMMANDS, handleDispatchCommand, handleDispatchButton, handleDispatchModal } from "./dispatches.js";
import { handleBoardButton, handleBoardModal } from "./board.js";

const enc = new TextEncoder();
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_TTL_MIN = 30;
const PENDING_TTL_DAYS = 14;

export const COMMANDS = [
  { name: "kayit", type: 1, description: "Velvet Logistics - ELD programındaki kodla şoför kaydını başlat",
    options: [{ type: 3, name: "kod", description: "Programda görünen kod (örn. ABCD-2345)", required: true }] },
  { name: "kanal-ayarla", type: 1, description: "(Sahip) Bu kanalı bir amaç için ayarla",
    options: [{ type: 3, name: "amac", description: "Kanalın amacı", required: true,
      choices: [
        { name: "Kayıt onayları (#sistem-kayıt)", value: "onay" },
        { name: "Sevkiyat logları (#sevkiyat-logları)", value: "sevkiyat" },
        { name: "Teslimat Bildir & Canlı Pano (#teslimat-bildir)", value: "pano" },
        { name: "Tahsilat Defteri (#tahsilat-defteri)", value: "tahsilat" },
      ] }] },
  ...ADMIN_COMMANDS,
  ...ORDER_COMMANDS,
  ...DISPATCH_COMMANDS,
];
const SETTING_BY_PURPOSE = { onay: "approval_channel_id", sevkiyat: "shipment_log_channel_id", pano: "board_channel_id", tahsilat: "ledger_channel_id" };
const regRoleKey = (regId) => `reg_role:${regId}`;

// ---------------------------------------------------------------- küçük yardımcılar
export async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function randomToken(bytes = 24) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomCode() {
  const s = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
export const normUsername = (s) => String(s ?? "").trim().replace(/^@/, "").toLowerCase();
export const normCode = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(.{4})(.{4})$/, "$1-$2");
const plusMin = (d, m) => new Date(d.getTime() + m * 60000).toISOString();

async function audit(db, now, actor, action, target, details) {
  await db.prepare("INSERT INTO audit_log (ts, actor, action, target, details) VALUES (?,?,?,?,?)")
    .bind(now.toISOString(), String(actor), action, target ?? null, details ? JSON.stringify(details) : null).run();
}
const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value ?? null;
async function setSetting(db, now, key, value) {
  await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(key, value, now.toISOString()).run();
}
async function getSelectedRole(db, regId) {
  const raw = await getSetting(db, regRoleKey(regId));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
async function clearSelectedRole(db, regId) {
  await db.prepare("DELETE FROM settings WHERE key=?").bind(regRoleKey(regId)).run();
}
export async function isApprover(db, env, discordId) {
  if (String(discordId) === String(env.OWNER_DISCORD_ID)) return true;
  return !!(await db.prepare("SELECT 1 AS x FROM managers WHERE discord_id=?").bind(String(discordId)).first());
}

// ---------------------------------------------------------------- 1) Program: kayıt başlat / durum sor
export function validateRegistration(input) {
  const full_name = String(input?.full_name ?? "").trim().replace(/\s+/g, " ");
  const discord_username = normUsername(input?.discord_username);
  const counter = typeof input?.counter === "string" && input.counter.trim() !== "" ? Number(input.counter) : input?.counter;
  if (full_name.length < 3 || full_name.length > 60 || !/^[\p{L}][\p{L} .'-]*$/u.test(full_name))
    return { ok: false, error: "İsim soyisim 3-60 karakter olmalı ve yalnızca harf içermeli." };
  if (!full_name.includes(" ")) return { ok: false, error: "İsim ve soyismi birlikte yazın." };
  if (!/^[a-z0-9_.]{2,32}$/.test(discord_username))
    return { ok: false, error: "Discord kullanıcı adı geçersiz (küçük harf, rakam, _ ve . kullanılabilir)." };
  if (!Number.isInteger(counter) || counter < 0 || counter > 10_000_000)
    return { ok: false, error: "Teslimat sayacı 0 ile 10.000.000 arasında bir tam sayı olmalı (Oyunda /truckerlevels > üstteki teslimat rakamı)." };
  return { ok: true, value: { full_name, discord_username, counter } };
}

export async function startRegistration(db, input, now = new Date()) {
  const v = validateRegistration(input);
  if (!v.ok) return { ok: false, status: 400, error: v.error };
  const { full_name, discord_username, counter } = v.value;
  const recent = await db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE discord_username=? AND created_at>?")
    .bind(discord_username, plusMin(now, -60)).first();
  if (recent.n >= 5) return { ok: false, status: 429, error: "Çok fazla deneme yapıldı. Bir saat sonra tekrar deneyin." };
  const secret = randomToken();
  const secretHash = await sha256Hex(secret);
  const expires_at = plusMin(now, CODE_TTL_MIN);
  for (let i = 0; i < 5; i++) {
    const code = randomCode();
    try {
      const r = await db.prepare("INSERT INTO registrations (code, poll_secret_hash, full_name, discord_username, claimed_counter, status, created_at, expires_at) VALUES (?,?,?,?,?,'awaiting_discord',?,?)")
        .bind(code, secretHash, full_name, discord_username, counter, now.toISOString(), expires_at).run();
      return { ok: true, status: 200, body: { registration_id: r.meta.last_row_id, code, poll_secret: secret, expires_at } };
    } catch (e) { if (!/UNIQUE/i.test(String(e))) throw e; }
  }
  return { ok: false, status: 500, error: "Kod üretilemedi, tekrar deneyin." };
}

export async function registrationStatus(db, id, secret, now = new Date()) {
  const reg = await db.prepare("SELECT * FROM registrations WHERE id=?").bind(Number(id) || 0).first();
  if (!reg || !secret || reg.poll_secret_hash !== (await sha256Hex(secret))) return { status: 403, body: { error: "Yetkisiz." } };
  let st = reg.status;
  if (st === "awaiting_discord" && reg.expires_at < now.toISOString()) {
    st = "expired";
    await db.prepare("UPDATE registrations SET status='expired' WHERE id=? AND status='awaiting_discord'").bind(reg.id).run();
  }
  const body = { status: st };
  if (st === "approved") {
    const m = await db.prepare("SELECT full_name, counter_baseline FROM members WHERE id=?").bind(reg.member_id).first();
    body.member = { full_name: m.full_name, counter_baseline: m.counter_baseline };
    const upd = await db.prepare("UPDATE registrations SET device_issued=1 WHERE id=? AND device_issued=0").bind(reg.id).run();
    if (upd.meta.changes === 1) {
      const token = randomToken(32);
      await db.prepare("INSERT INTO devices (member_id, token_hash, created_at) VALUES (?,?,?)")
        .bind(reg.member_id, await sha256Hex(token), now.toISOString()).run();
      body.device_token = token;
    }
  }
  return { status: 200, body };
}

// ---------------------------------------------------------------- 2) Discord: /kayit, rol seçimi ve onay düğmeleri
async function claimRegistration(db, code, user, now) {
  const reg = await db.prepare("SELECT * FROM registrations WHERE code=?").bind(code).first();
  if (!reg) return { ok: false, error: "Bu kod bulunamadı. Programdaki kodu kontrol edin." };
  if (reg.status !== "awaiting_discord") return { ok: false, error: "Bu kod daha önce kullanılmış veya süresi dolmuş. Programdan yeni kod alın." };
  if (reg.expires_at < now.toISOString()) {
    await db.prepare("UPDATE registrations SET status='expired' WHERE id=?").bind(reg.id).run();
    return { ok: false, error: "Kodun süresi dolmuş. Programdan yeni kod alın." };
  }
  if (normUsername(user.username) !== reg.discord_username)
    return { ok: false, error: `Programa yazdığınız kullanıcı adı (@${reg.discord_username}) bu Discord hesabıyla (@${normUsername(user.username)}) uyuşmuyor. Programda düzeltip yeni kod alın.` };
  const upd = await db.prepare("UPDATE registrations SET discord_id=?, discord_display=?, status='pending', expires_at=? WHERE id=? AND status='awaiting_discord'")
    .bind(String(user.id), user.global_name ?? user.username, plusMin(now, PENDING_TTL_DAYS * 1440), reg.id).run();
  if (upd.meta.changes !== 1) return { ok: false, error: "Bu kod şu anda başka bir işlemde. Birkaç saniye sonra tekrar deneyin." };
  return { ok: true, reg: { ...reg, discord_id: String(user.id) } };
}

export function approvalMessage(reg, decision = null, selectedRole = null) {
  const embed = {
    title: decision ? `Şoför kaydı — ${decision.state === "approved" ? "Onaylandı" : "Reddedildi"}` : "Yeni şoför kaydı",
    color: decision ? (decision.state === "approved" ? 0x2ecc71 : 0xe74c3c) : 0xf1c40f,
    fields: [
      { name: "Ad Soyad", value: reg.full_name, inline: true },
      { name: "Discord", value: `<@${reg.discord_id}> (@${reg.discord_username})`, inline: true },
      { name: "Teslimat sayacı", value: String(reg.claimed_counter), inline: true },
    ],
    footer: { text: "İstatistikler bu sayaçtan sonraki koşularla başlar." },
  };
  if (!decision && selectedRole?.id) {
    embed.fields.push({ name: "Seçilen Discord Rolü", value: `<@&${selectedRole.id}>`, inline: true });
  }
  if (decision) {
    if (decision.state === "approved" && decision.role?.id) {
      embed.fields.push({ name: "Verilen Rol", value: `<@&${decision.role.id}>`, inline: true });
    }
    embed.fields.push({ name: "Karar", value: `<@${decision.by}> • <t:${Math.floor(decision.at.getTime() / 1000)}:f>` });
  }
  const components = decision ? [] : [
    {
      type: 1,
      components: [{
        type: 6,
        custom_id: `reg:role:${reg.id}`,
        placeholder: "İsteğe bağlı: Onayda verilecek Discord rolünü seç...",
        min_values: 1,
        max_values: 1,
        ...(selectedRole?.id ? { default_values: [{ id: String(selectedRole.id), type: "role" }] } : {}),
      }],
    },
    {
      type: 1,
      components: [
        { type: 2, style: 3, label: "Onayla", custom_id: `reg:approve:${reg.id}` },
        { type: 2, style: 4, label: "Reddet", custom_id: `reg:reject:${reg.id}` },
      ],
    },
  ];
  return { embeds: [embed], components, allowed_mentions: { parse: [] } };
}

async function findOrCreateMember(db, reg, now, roleName = null) {
  let m = await db.prepare("SELECT * FROM members WHERE discord_id=?").bind(reg.discord_id).first();
  if (!m) {
    const c = (await db.prepare("SELECT * FROM members WHERE discord_id IS NULL AND lower(discord_username)=?").bind(reg.discord_username).all()).results;
    if (c.length > 1) return { error: "Aynı kullanıcı adıyla birden fazla kadro kaydı var; önce elle düzeltin." };
    m = c[0] ?? null;
  }
  if (m?.status === "archived") return { error: "Bu üye arşivlenmiş; önce arşivden çıkarılmalı." };
  const iso = now.toISOString();
  const matchedRank = roleName
    ? await db.prepare("SELECT id FROM ranks WHERE lower(name)=lower(?) AND archived=0").bind(String(roleName).trim()).first()
    : null;
  try {
    if (m) {
      await db.prepare("UPDATE members SET discord_id=COALESCE(discord_id,?), discord_username=?, rank_id=COALESCE(?, rank_id), status='active', activated_at=COALESCE(activated_at,?), counter_baseline=COALESCE(counter_baseline,?) WHERE id=?")
        .bind(reg.discord_id, reg.discord_username, matchedRank?.id ?? null, iso, reg.claimed_counter, m.id).run();
      return { member_id: m.id };
    }
    const defaultRank = matchedRank ?? (await db.prepare("SELECT id FROM ranks WHERE name='Driver'").first());
    const r = await db.prepare("INSERT INTO members (full_name, discord_username, discord_id, rank_id, status, counter_baseline, created_at, activated_at) VALUES (?,?,?,?, 'active', ?,?,?)")
      .bind(reg.full_name, reg.discord_username, reg.discord_id, defaultRank?.id ?? null, reg.claimed_counter, iso, iso).run();
    return { member_id: r.meta.last_row_id };
  } catch (e) {
    if (!/UNIQUE/i.test(String(e))) throw e;
    const again = await db.prepare("SELECT id FROM members WHERE discord_id=?").bind(reg.discord_id).first();
    return again ? { member_id: again.id } : { error: "Bu kullanıcı adı veya Discord hesabı başka bir kadro kaydıyla çakışıyor." };
  }
}

export async function selectRegistrationRole(db, env, regId, roleId, roleName, approverId, now = new Date()) {
  if (!(await isApprover(db, env, approverId))) return { ok: false, error: "Bu işlem için yetkin yok." };
  const reg = await db.prepare("SELECT * FROM registrations WHERE id=?").bind(Number(regId) || 0).first();
  if (!reg) return { ok: false, error: "Kayıt bulunamadı." };
  if (reg.status !== "pending") return { ok: false, error: "Bu kayıt zaten karara bağlanmış." };
  if (!roleId) return { ok: false, error: "Geçerli bir rol seçilmedi." };
  const role = { id: String(roleId), name: roleName ?? null };
  await setSetting(db, now, regRoleKey(reg.id), JSON.stringify(role));
  return { ok: true, reg, role };
}

export async function decideRegistration(db, env, regId, decision, approverId, now = new Date(), opts = {}) {
  if (!(await isApprover(db, env, approverId))) return { ok: false, error: "Bu işlem için yetkin yok." };
  const reg = await db.prepare("SELECT * FROM registrations WHERE id=?").bind(Number(regId) || 0).first();
  if (!reg) return { ok: false, error: "Kayıt bulunamadı." };
  if (reg.status !== "pending") return { ok: false, error: `Bu kayıt zaten ${reg.status === "approved" ? "onaylanmış" : reg.status === "rejected" ? "reddedilmiş" : "karara bağlanamaz durumda"}.` };

  let memberId = null;
  let assignedRole = null;
  if (decision === "approve") {
    assignedRole = opts.role ?? (await getSelectedRole(db, reg.id));
    const existingMember = await db.prepare("SELECT status FROM members WHERE discord_id=? OR (discord_id IS NULL AND lower(discord_username)=?)")
      .bind(reg.discord_id, reg.discord_username).first();
    if (existingMember?.status === "archived") return { ok: false, error: "Bu üye arşivlenmiş; önce arşivden çıkarılmalı." };
    if (assignedRole?.id && opts.rest && opts.guildId) {
      try {
        await opts.rest("PUT", `/guilds/${opts.guildId}/members/${reg.discord_id}/roles/${assignedRole.id}`);
      } catch {
        return {
          ok: false,
          error: "Discord rolü verilemedi! Sunucu Ayarları > Roller kısmında botun 'Rolleri Yönet' izni olduğundan ve bot rolünün seçtiğin rolden DAHA YUKARIDA durduğundan emin ol, sonra tekrar Onayla'ya bas.",
        };
      }
    }
    const r = await findOrCreateMember(db, reg, now, assignedRole?.name ?? null);
    if (r.error) return { ok: false, error: r.error };
    memberId = r.member_id;
  }

  const state = decision === "approve" ? "approved" : "rejected";
  const upd = await db.prepare("UPDATE registrations SET status=?, member_id=?, decided_by=?, decided_at=? WHERE id=? AND status='pending'")
    .bind(state, memberId, String(approverId), now.toISOString(), reg.id).run();
  if (upd.meta.changes !== 1) return { ok: false, error: "Bu kayıt başka biri tarafından karara bağlandı." };
  await clearSelectedRole(db, reg.id);
  await audit(db, now, approverId, `registration_${state}`, `registration:${reg.id}`, {
    discord_id: reg.discord_id,
    member_id: memberId,
    ...(assignedRole ? { role_id: assignedRole.id, role_name: assignedRole.name } : {}),
  });
  return { ok: true, reg, state, role: assignedRole };
}

// ---------------------------------------------------------------- 3) Etkileşim yönlendirici
const reply = (content) => ({ type: 4, data: { content, flags: 64 } });
const opt = (it, name) => it.data?.options?.find((o) => o.name === name)?.value;

async function cmdKayit(it, user, ctx) {
  const { db, rest, now } = ctx;
  const chan = await getSetting(db, "approval_channel_id");
  if (!chan) return reply("Onay kanalı henüz ayarlanmamış. Sunucu sahibi yönetim kanalında /kanal-ayarla komutunu çalıştırmalı.");
  const c = await claimRegistration(db, normCode(opt(it, "kod")), user, now());
  if (!c.ok) return reply(c.error);
  try {
    const posted = await rest("POST", `/channels/${chan}/messages`, approvalMessage(c.reg));
    await db.prepare("UPDATE registrations SET approval_message_id=? WHERE id=?").bind(posted?.id ?? null, c.reg.id).run();
  } catch {
    await db.prepare("UPDATE registrations SET status='awaiting_discord', discord_id=NULL, discord_display=NULL, expires_at=? WHERE id=?")
      .bind(plusMin(now(), CODE_TTL_MIN), c.reg.id).run();
    return reply("Kaydın yöneticiye iletilemedi (botun yönetim kanalına mesaj gönderme izni olmalı). Birazdan aynı kodla tekrar dene.");
  }
  await audit(db, now(), user.id, "registration_claimed", `registration:${c.reg.id}`, { username: c.reg.discord_username });
  return reply("Kaydın alındı ✅ Yönetim onayı bekleniyor. Onaylanınca program kendiliğinden devam edecek.");
}

async function cmdKanal(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (String(user.id) !== String(env.OWNER_DISCORD_ID)) return reply("Bu komutu yalnızca sunucu sahibi kullanabilir.");
  const purpose = opt(it, "amac");
  const key = SETTING_BY_PURPOSE[purpose];
  if (!key) return reply("Bilinmeyen amaç.");
  const curNow = now();
  await setSetting(db, curNow, key, String(it.channel_id));
  await audit(db, curNow, user.id, "setting_channel", key, { channel_id: it.channel_id });

  if (purpose === "pano") {
    await db.prepare("DELETE FROM settings WHERE key='board_message_id'").run();
    await refreshLiveBoard(db, rest, curNow);
    return reply("Bu kanal \"Canlı Sevkiyat Panosu (#teslimat-bildir)\" için ayarlandı ve pano mesajı oluşturuldu ✅");
  }
  if (purpose === "tahsilat") {
    try {
      await rest("POST", `/channels/${it.channel_id}/messages`, {
        embeds: [{
          title: "📒 Velvet Logistics — Haftalık Tahsilat Defteri",
          description: "Açık olan firma alacaklarını ve komisyon tutarlarını görmek için aşağıdaki butona basın.\n*(Ayrıca `/hesap` komutunu da kullanabilirsiniz.)*",
          color: 0xf1c40f,
        }],
        components: [{
          type: 1,
          components: [{ type: 2, style: 1, label: "📒 Açık Hesapları Listele", custom_id: "hesap:list" }],
        }],
      });
    } catch { }
    return reply("Bu kanal \"Tahsilat Defteri (#tahsilat-defteri)\" için ayarlandı ve kontrol butonu eklendi ✅");
  }
  return reply(`Bu kanal "${purpose === "onay" ? "kayıt onayları" : "sevkiyat logları"}" için ayarlandı ✅`);
}

async function btnRegistration(it, user, ctx, action, id) {
  if (action === "role") {
    const roleId = it.data?.values?.[0];
    const roleName = roleId ? (it.data?.resolved?.roles?.[roleId]?.name ?? null) : null;
    const res = await selectRegistrationRole(ctx.db, ctx.env, id, roleId, roleName, user.id, ctx.now());
    if (!res.ok) return reply(res.error);
    return { type: 7, data: approvalMessage(res.reg, null, res.role) };
  }
  if (!["approve", "reject"].includes(action)) return reply("Bilinmeyen işlem.");
  const at = ctx.now();
  const guildId = it.guild_id ?? ctx.env.GUILD_ID;
  const res = await decideRegistration(ctx.db, ctx.env, id, action, user.id, at, { rest: ctx.rest, guildId });
  if (!res.ok) return reply(res.error);
  return { type: 7, data: approvalMessage(res.reg, { state: res.state, by: user.id, at, role: res.role }) };
}

export async function handleInteraction(it, ctx) {
  if (it.type === 1) return { type: 1 };
  const user = it.member?.user ?? it.user;
  if (!user) return reply("Bu komut yalnızca sunucuda kullanılabilir.");
  if (ctx.env.GUILD_ID && it.guild_id !== ctx.env.GUILD_ID) {
    return it.type === 4 ? { type: 8, data: { choices: [] } } : reply("Bu bot bu sunucuda yetkili değil.");
  }
  if (it.type === 4) return handleAutocomplete(it, ctx);
  if (it.type === 2) {
    if (it.data?.name === "kayit") return cmdKayit(it, user, ctx);
    if (it.data?.name === "kanal-ayarla") return cmdKanal(it, user, ctx);
    const adm = await handleAdminCommand(it, user, ctx);
    if (adm) return adm;
    const ord = await handleOrderCommand(it, user, ctx);
    if (ord) return ord;
    const disp = await handleDispatchCommand(it, user, ctx);
    if (disp) return disp;
    return reply("Bilinmeyen komut.");
  }
  if (it.type === 3) {
    const [ns, action, id] = String(it.data?.custom_id ?? "").split(":");
    if (ns === "reg") return btnRegistration(it, user, ctx, action, id);
    if (ns === "disp") return handleDispatchButton(it, user, ctx, action, id);
    if (ns === "order" || ns === "hesap") return handleOrderButton(it, user, ctx, action, id);
    if (ns === "board") return handleBoardButton(it, user, ctx, action);
    if (ns === "partner") return handlePartnerButton(it, user, ctx, action, id);
  }
  if (it.type === 5) {
    const cid = String(it.data?.custom_id ?? "");
    if (cid.startsWith("disp_edit:")) return handleDispatchModal(it, user, ctx);
    if (cid === "board_submit") return handleBoardModal(it, user, ctx);
    if (cid.startsWith("partner_open:")) return handlePartnerModal(it, user, ctx);
  }
  return reply("Desteklenmeyen etkileşim.");
}
