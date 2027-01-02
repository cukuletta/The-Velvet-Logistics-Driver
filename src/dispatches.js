// Sevkiyat alma API'si, tam otomatik işleme, sayaçsız temiz tasarım, SQL hızlı özet ve taşmasız raporlar.
import { linkApprovedDispatchToOrder, adjustOrderCartons } from "./orders.js";

const enc = new TextEncoder();
const TR_OFFSET_MS = 3 * 3600 * 1000;
const foldSearch = (s) => String(s ?? "").trim().toLocaleLowerCase("tr").replace(/ı/g, "i");

const PERIOD_CHOICES = [
  { name: "Haftalık (Bu hafta Pzt-Paz)", value: "haftalik" },
  { name: "Geçen Hafta (Pzt-Paz)", value: "gecen_hafta" },
  { name: "Aylık (Bu ay)", value: "aylik" },
  { name: "Son 30 Gün", value: "son30gun" },
  { name: "Son 3 Ay", value: "ucay" },
];

export const DISPATCH_COMMANDS = [
  {
    name: "rapor", type: 1, description: "(Yönetim) Şoför performans raporunu görüntüle",
    options: [{ type: 3, name: "donem", description: "Rapor dönemi", required: true, choices: PERIOD_CHOICES }],
  },
  {
    name: "rapor-indir", type: 1, description: "(Yönetim) Excel uyumlu CSV raporu indir",
    options: [{ type: 3, name: "donem", description: "Rapor dönemi", required: true, choices: PERIOD_CHOICES }],
  },
  {
    name: "sofor", type: 1, description: "(Yönetim) Seçilen şoförün performans detayını göster",
    options: [{ type: 3, name: "sofor", description: "Şoför seç", required: true, autocomplete: true }],
  },
  { name: "son-teslimatlar", type: 1, description: "(Yönetim) Tüm şoförlerin en son onaylı teslimatını listele" },
  { name: "veri-durumu", type: 1, description: "(Yönetim) Sevkiyat doğrulama ve veri kapsama özeti" },
  { name: "teslimat-inceleme", type: 1, description: "(Yönetim) İnceleme bekleyen sevkiyatları listele" },
  {
    name: "log", type: 1, description: "Program kullanmadan manuel teslimat bildirimi gönder",
    options: [
      { type: 3, name: "arac", description: "Kullandığın araç", required: true, autocomplete: true },
      { type: 3, name: "hedef", description: "Anlaşmalı firma seç veya serbest piyasa işletme adını yaz", required: true, autocomplete: true },
      { type: 4, name: "koli", description: "Teslim edilen toplam koli adedi", required: true },
      { type: 3, name: "baslangic_saati", description: "Örn: 21:02 veya 21.02", required: true },
      { type: 3, name: "bitis_saati", description: "Örn: 21:15 veya 21.15", required: true },
    ],
  },
  {
    name: "pasifler", type: 1, description: "(Yönetim) 5+ gün sessiz kalanları ve son 14 günde kota altındaki şoförleri listele",
    options: [
      { type: 4, name: "sessiz_gun", description: "Kaç gündür hiç teslimat yapmayanlar? (varsayılan: 5)", required: false },
      { type: 4, name: "donem_gun", description: "Koli barajı kaç günlük bakılsın? (varsayılan: 14)", required: false },
      { type: 4, name: "min_koli", description: "Dönem içi minimum koli barajı (varsayılan: 1000)", required: false },
    ],
  },
];

const reply = (content) => ({ type: 4, data: { content, flags: 64 } });
const replyEmbed = (embed, ephemeral = false) => ({ type: 4, data: { embeds: [embed], flags: ephemeral ? 64 : 0, allowed_mentions: { parse: [] } } });
const opt = (it, name) => it.data?.options?.find((o) => o.name === name)?.value;
const isOwner = (env, id) => String(id) === String(env.OWNER_DISCORD_ID);

async function isApprover(db, env, id) {
  if (isOwner(env, id)) return true;
  return !!(await db.prepare("SELECT 1 AS x FROM managers WHERE discord_id=?").bind(String(id)).first());
}

const REVIEWER_RANKS = new Set(["chief driver", "head driver", "warehouse manager", "vice president", "president", "founder"]);
const AUTO_DRIVER_RANKS = new Set(["founder", "president", "vice president", "warehouse manager", "head driver", "chief driver", "driver"]);

async function isShipmentReviewer(it, user, ctx) {
  const { db, env, rest } = ctx;
  if (await isApprover(db, env, user.id)) return true;

  const member = await db.prepare(`
    SELECT r.name AS rank_name
    FROM members m
    JOIN ranks r ON r.id = m.rank_id
    WHERE m.discord_id = ? AND m.status != 'archived' AND r.archived = 0
  `).bind(String(user.id)).first();
  if (member?.rank_name && REVIEWER_RANKS.has(member.rank_name.trim().toLowerCase())) return true;

  const memberRoles = Array.isArray(it.member?.roles) ? it.member.roles.map(String) : [];
  const guildId = it.guild_id ?? env.GUILD_ID;
  if (memberRoles.length > 0 && guildId && rest) {
    try {
      const guildRoles = await rest("GET", `/guilds/${guildId}/roles`);
      if (Array.isArray(guildRoles)) {
        const roleSet = new Set(memberRoles);
        if (guildRoles.some((r) => roleSet.has(String(r.id)) && REVIEWER_RANKS.has(String(r.name ?? "").trim().toLowerCase()))) return true;
      }
    } catch { }
  }
  return false;
}

export async function findOrAutoRegisterDriver(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  const curNow = now();
  const uid = String(user.id);
  const uname = String(user.username ?? "").trim().replace(/^@/, "").toLowerCase();

  let member = await db.prepare("SELECT * FROM members WHERE discord_id=?").bind(uid).first();
  if (member) {
    if (member.status === "archived") return { error: "Kadro kaydın arşivlenmiş. Yönetici ile iletişime geç." };
    return { member };
  }

  if (uname) {
    member = await db.prepare("SELECT * FROM members WHERE discord_id IS NULL AND lower(discord_username)=?").bind(uname).first();
    if (member) {
      if (member.status === "archived") return { error: "Kadro kaydın arşivlenmiş. Yönetici ile iletişime geç." };
      await db.prepare("UPDATE members SET discord_id=?, status='active', activated_at=COALESCE(activated_at,?) WHERE id=?")
        .bind(uid, curNow.toISOString(), member.id).run();
      return { member: { ...member, discord_id: uid, status: "active" } };
    }
  }

  const memberRoles = Array.isArray(it.member?.roles) ? it.member.roles.map(String) : [];
  const guildId = it.guild_id ?? env.GUILD_ID;
  let matchedRank = null;
  if (memberRoles.length > 0 && guildId && rest) {
    try {
      const guildRoles = await rest("GET", `/guilds/${guildId}/roles`);
      if (Array.isArray(guildRoles)) {
        const roleSet = new Set(memberRoles);
        const matchingNames = guildRoles
          .filter((r) => roleSet.has(String(r.id)) && AUTO_DRIVER_RANKS.has(String(r.name ?? "").trim().toLowerCase()))
          .map((r) => String(r.name).trim().toLowerCase());
        if (matchingNames.length > 0) {
          const allRanks = (await db.prepare("SELECT id, name, position FROM ranks WHERE archived=0 ORDER BY position ASC").all()).results;
          matchedRank = allRanks.find((rk) => matchingNames.includes(rk.name.trim().toLowerCase()))
            ?? allRanks.find((rk) => rk.name === "Driver")
            ?? null;
        }
      }
    } catch { }
  }

  if (!matchedRank) {
    return { error: "Kadroda kaydın ve şoför rolün (Driver) bulunmuyor. Yöneticiye danış." };
  }

  const fullName = String(it.member?.nick ?? user.global_name ?? user.username ?? "Şoför").trim().replace(/\s+/g, " ").slice(0, 60);
  const iso = curNow.toISOString();
  const ins = await db.prepare("INSERT INTO members (full_name, discord_username, discord_id, rank_id, status, counter_baseline, created_at, activated_at) VALUES (?,?,?,?, 'active', 0,?,?)")
    .bind(fullName, uname || null, uid, matchedRank.id, iso, iso).run();
  await audit(db, curNow, uid, "auto_member_register", `member:${ins.meta.last_row_id}`, { full_name: fullName, rank: matchedRank.name });
  const created = await db.prepare("SELECT * FROM members WHERE id=?").bind(ins.meta.last_row_id).first();
  return { member: created };
}

async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function audit(db, now, actor, action, target, details) {
  await db.prepare("INSERT INTO audit_log (ts, actor, action, target, details) VALUES (?,?,?,?,?)")
    .bind(now.toISOString(), String(actor), action, target ?? null, details ? JSON.stringify(details) : null).run();
}

const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value ?? null;

function smartOutputResponse({ title, color, footer, blocks, plainText, summaryFallback, emptyText, filename, sep = "\n" }) {
  if (!blocks.length) {
    return replyEmbed({ title, description: emptyText, color, ...(footer ? { footer: { text: footer } } : {}) });
  }

  const splitText = (text, limit) => {
    const parts = [];
    let remaining = text;
    while (remaining.length > limit) {
      const lineBreak = remaining.lastIndexOf("\n", limit);
      const cut = lineBreak > 0 ? lineBreak : limit;
      parts.push(remaining.slice(0, cut));
      remaining = remaining.slice(cut).replace(/^\n/, "");
    }
    if (remaining) parts.push(remaining);
    return parts;
  };

  const chunks = [];
  let cur = "";
  for (const b of blocks) {
    const next = cur ? `${cur}${sep}${b}` : b;
    if (next.length <= 3800) {
      cur = next;
    } else {
      if (cur) chunks.push(cur);
      cur = "";
      const parts = splitText(b, 3800);
      for (const part of parts) {
        if (chunks.length === 0 || chunks[chunks.length - 1].length + sep.length + part.length > 3800) {
          chunks.push(part);
        } else {
          chunks[chunks.length - 1] = `${chunks[chunks.length - 1]}${sep}${part}`;
        }
      }
    }
  }
  if (cur) chunks.push(cur);

  const fileBody = `${title}\n${"=".repeat(44)}\n\n${plainText ?? blocks.join(sep).replace(/\*\*/g, "")}`;
  const exceedsReportLimit = fileBody.length > 5400;
  const exceedsEmbedLimit = chunks.some((chunk) => chunk.length > 4096);

  if (chunks.length === 1) {
    return replyEmbed({ title, description: chunks[0], color, ...(footer ? { footer: { text: footer } } : {}) });
  }
  if (!exceedsReportLimit && !exceedsEmbedLimit && chunks.length === 2) {
    return {
      type: 4,
      data: {
        embeds: [
          { title: `${title} (1/2)`, description: chunks[0], color },
          { title: `${title} (2/2)`, description: chunks[1], color, ...(footer ? { footer: { text: footer } } : {}) },
        ],
        flags: 0,
        allowed_mentions: { parse: [] },
      },
    };
  }

  const summaryDesc = `${(summaryFallback ?? chunks[0]).slice(0, 3200)}\n\n📎 **Çıktı uzun olduğu için eksiksiz tam rapor ekteki \`${filename}\` dosyasındadır!**`;
  const fd = new FormData();
  fd.append("payload_json", JSON.stringify({
    type: 4,
    data: {
      embeds: [{ title, description: summaryDesc, color, ...(footer ? { footer: { text: footer } } : {}) }],
      attachments: [{ id: 0, filename }],
      flags: 0,
      allowed_mentions: { parse: [] },
    },
  }));
  fd.append("files[0]", new Blob([fileBody], { type: "text/plain; charset=utf-8" }), filename);
  return fd;
}

// ---------------------------------------------------------------- Türkiye saati ve biçimlendirme
const pad2 = (n) => String(n).padStart(2, "0");
const toTrDate = (isoOrDate) => new Date((isoOrDate instanceof Date ? isoOrDate.getTime() : Date.parse(isoOrDate)) + TR_OFFSET_MS);

export function formatTrRange(startedIso, completedIso) {
  const s = toTrDate(startedIso);
  if (Number.isNaN(s.getTime())) return "-";
  const sh = `${pad2(s.getUTCHours())}:${pad2(s.getUTCMinutes())}`;
  const sd = `${pad2(s.getUTCDate())}.${pad2(s.getUTCMonth() + 1)}.${s.getUTCFullYear()}`;
  if (!completedIso) return `[${sh} ${sd}]`;
  const e = toTrDate(completedIso);
  if (Number.isNaN(e.getTime())) return `[${sh} ${sd}]`;
  const eh = `${pad2(e.getUTCHours())}:${pad2(e.getUTCMinutes())}`;
  const ed = `${pad2(e.getUTCDate())}.${pad2(e.getUTCMonth() + 1)}.${e.getUTCFullYear()}`;
  if (sd === ed) return `[${sh}-${eh} ${sd}]`;
  return `[${sh} ${pad2(s.getUTCDate())}.${pad2(s.getUTCMonth() + 1)}-${eh} ${ed}]`;
}

function formatTrDateTime(iso) {
  if (!iso) return "";
  const d = toTrDate(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

export function getPeriodRange(donem, now = new Date()) {
  const trNow = toTrDate(now);
  const y = trNow.getUTCFullYear();
  const m = trNow.getUTCMonth();
  const d = trNow.getUTCDate();
  const day = trNow.getUTCDay();
  const diffToMon = (day + 6) % 7;
  const endIso = now.toISOString();
  const fmtDay = (ms) => {
    const t = new Date(ms + TR_OFFSET_MS);
    return `${pad2(t.getUTCDate())}.${pad2(t.getUTCMonth() + 1)}.${t.getUTCFullYear()}`;
  };

  if (donem === "haftalik") {
    const startMs = Date.UTC(y, m, d - diffToMon, 0, 0, 0) - TR_OFFSET_MS;
    return { title: `HAFTALIK RAPOR (${fmtDay(startMs)}-${fmtDay(now.getTime())})`, header: "HAFTALIK TESLİMAT", startIso: new Date(startMs).toISOString(), endIso };
  }
  if (donem === "gecen_hafta") {
    const endMs = Date.UTC(y, m, d - diffToMon, 0, 0, 0) - TR_OFFSET_MS;
    const startMs = endMs - 7 * 86400 * 1000;
    return { title: `GEÇEN HAFTA RAPORU (${fmtDay(startMs)}-${fmtDay(endMs - 1)})`, header: "HAFTALIK TESLİMAT", startIso: new Date(startMs).toISOString(), endIso: new Date(endMs).toISOString() };
  }
  if (donem === "aylik") {
    const startMs = Date.UTC(y, m, 1, 0, 0, 0) - TR_OFFSET_MS;
    return { title: `AYLIK RAPOR (${fmtDay(startMs)}-${fmtDay(now.getTime())})`, header: "AYLIK TESLİMAT", startIso: new Date(startMs).toISOString(), endIso };
  }
  if (donem === "ucay") {
    const startMs = Date.UTC(y, m - 3, d, 0, 0, 0) - TR_OFFSET_MS;
    return { title: `SON 3 AY RAPORU (${fmtDay(startMs)}-${fmtDay(now.getTime())})`, header: "3 AYLIK TESLİMAT", startIso: new Date(startMs).toISOString(), endIso };
  }
  const startMs = now.getTime() - 30 * 86400 * 1000;
  return { title: `SON 30 GÜN RAPORU (${fmtDay(startMs)}-${fmtDay(now.getTime())})`, header: "30 GÜNLÜK TESLİMAT", startIso: new Date(startMs).toISOString(), endIso };
}

// ---------------------------------------------------------------- Cihaz kimlik doğrulama & ELD API (Sayaç kısıtsız)
async function authenticateDevice(db, request) {
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const hash = await sha256Hex(token);
  return db.prepare(`
    SELECT d.id AS device_id, d.member_id, m.full_name, m.discord_id, m.discord_username,
           m.counter_baseline, m.status AS member_status, r.name AS rank_name
    FROM devices d
    JOIN members m ON m.id = d.member_id
    LEFT JOIN ranks r ON r.id = m.rank_id
    WHERE d.token_hash=? AND d.revoked_at IS NULL AND m.status='active'
  `).bind(hash).first();
}

export async function getDriverCurrentCounter(db, memberId, counterBaseline) {
  const latestCounter = await db.prepare(`
    SELECT id, order_counter_end
    FROM dispatches
    WHERE member_id=? AND order_counter_end IS NOT NULL
    ORDER BY id DESC LIMIT 1
  `).bind(memberId).first();
  const base = counterBaseline ?? 0;
  const anchor = Math.max(base, latestCounter?.order_counter_end ?? 0);
  const afterId = latestCounter?.id ?? 0;
  const manualRow = await db.prepare(`
    SELECT COALESCE(SUM(run_count), 0) AS extra_runs
    FROM dispatches
    WHERE member_id=? AND id > ? AND order_counter_end IS NULL AND verification != 'rejected'
  `).bind(memberId, afterId).first();
  return anchor + (manualRow?.extra_runs ?? 0);
}

export async function deviceConfig(db, request, now = new Date(), env = {}) {
  const auth = await authenticateDevice(db, request);
  if (!auth) return { status: 401, body: { error: "Yetkisiz veya iptal edilmiş cihaz anahtarı." } };
  await db.prepare("UPDATE devices SET last_seen_at=? WHERE id=?").bind(now.toISOString(), auth.device_id).run();
  const vehicles = (await db.prepare("SELECT vehicle_code, display_name, capacity_cartons, min_deliveries FROM vehicles WHERE active=1 ORDER BY capacity_cartons ASC").all()).results
    .map((v) => ({ ...v, eligible: true }));
  const companies = (await db.prepare("SELECT id, code, name FROM companies WHERE status='active' ORDER BY name ASC LIMIT 99").all()).results;
  return {
    status: 200,
    body: {
      driver: {
        id: auth.member_id,
        full_name: auth.full_name,
        discord_username: auth.discord_username,
        rank_name: auth.rank_name,
        counter_baseline: auth.counter_baseline,
        current_counter: 9999,
      },
      vehicles,
      companies,
      free_market_enabled: true,
      server_time: now.toISOString(),
      update_info: {
        latest_version: env?.LATEST_CLIENT_VERSION ?? null,
        min_version: env?.MIN_CLIENT_VERSION ?? null,
        download_url: env?.CLIENT_DOWNLOAD_URL ?? null,
      },
    },
  };
}

export async function deviceStats(db, request, now = new Date()) {
  const auth = await authenticateDevice(db, request);
  if (!auth) return { status: 401, body: { error: "Yetkisiz veya iptal edilmiş cihaz anahtarı." } };
  const trNow = toTrDate(now);
  const todayStart = new Date(Date.UTC(trNow.getUTCFullYear(), trNow.getUTCMonth(), trNow.getUTCDate(), 0, 0, 0) - TR_OFFSET_MS).toISOString();
  const weekRange = getPeriodRange("haftalik", now);

  const agg = await db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN delivered_cartons ELSE 0 END), 0) AS today_cartons,
      COALESCE(SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN run_count ELSE 0 END), 0) AS today_runs,
      SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN 1 ELSE 0 END) AS today_tours,
      COALESCE(SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN delivered_cartons ELSE 0 END), 0) AS week_cartons,
      COALESCE(SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN run_count ELSE 0 END), 0) AS week_runs,
      SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN 1 ELSE 0 END) AS week_tours
    FROM dispatches
    WHERE member_id=? AND status='completed' AND verification != 'rejected'
  `).bind(todayStart, todayStart, todayStart, weekRange.startIso, weekRange.startIso, weekRange.startIso, auth.member_id).first();

  const recent = (await db.prepare(`
    SELECT d.id, d.dispatch_type, d.company_name_snapshot, v.display_name AS vehicle_name,
           d.started_at, d.completed_at, d.delivered_cartons, d.run_count, d.canceled_count,
           d.status, d.verification
    FROM dispatches d
    JOIN vehicles v ON v.vehicle_code = d.vehicle_code
    WHERE d.member_id=? AND d.verification != 'rejected'
    ORDER BY COALESCE(d.completed_at, d.started_at) DESC
    LIMIT 99
  `).bind(auth.member_id).all()).results;

  return {
    status: 200,
    body: {
      current_counter: 9999,
      today: { cartons: agg?.today_cartons ?? 0, runs: agg?.today_runs ?? 0, tours: agg?.today_tours ?? 0 },
      week: { cartons: agg?.week_cartons ?? 0, runs: agg?.week_runs ?? 0, tours: agg?.week_tours ?? 0 },
      recent: recent.map((r) => ({ ...r, time_range_tr: formatTrRange(r.started_at, r.completed_at) })),
    },
  };
}

// ---------------------------------------------------------------- Sevkiyat gönderme & #sevkiyat-logları kutusu
export function shipmentMessage(d, extras = {}) {
  const warnings = Array.isArray(d.warnings) ? d.warnings : (() => { try { return JSON.parse(d.warnings || "[]"); } catch { return []; } })();
  const stateLabel = d.verification === "approved"
    ? (d.decided_by === "auto" ? "Otomatik İşlendi ✅" : "Onaylandı ✅")
    : d.verification === "rejected"
      ? "Geri Alındı / Reddedildi ❌"
      : "İnceleme bekliyor";
  const color = d.verification === "approved" ? (warnings.length ? 0xe67e22 : 0x2ecc71) : d.verification === "rejected" ? 0xe74c3c : 0xf1c40f;
  const companyText = d.dispatch_type === "free_market"
    ? `🌐 Serbest Piyasa: ${d.company_name_snapshot}`
    : `🏢 ${d.company_name_snapshot}${extras.channelId ? ` (<#${extras.channelId}>)` : ""}`;
  const cartonText = d.delivered_cartons != null ? `${d.delivered_cartons} koli` : "Bilinmiyor";
  const runsText = `${d.run_count} tamamlandı${d.canceled_count ? `, ${d.canceled_count} iptal` : ""}`;

  const fields = [
    { name: "Personel", value: d.discord_id ? `<@${d.discord_id}> (${d.full_name})` : d.full_name, inline: true },
    { name: "İşletme / Hedef", value: companyText, inline: true },
    { name: "Araç", value: `${d.vehicle_name} (maks ${d.capacity_cartons})`, inline: true },
    { name: "Teslim Edilen Koli", value: cartonText, inline: true },
    { name: "Koşu Sayısı", value: runsText, inline: true },
    { name: "Tarih ve Saat", value: formatTrRange(d.started_at, d.completed_at), inline: true },
  ];
  if (warnings.length) fields.push({ name: "⚠️ Uyarılar / Notlar", value: warnings.map((w) => `• ${w}`).join("\n").slice(0, 1000) });
  if (d.decided_by) {
    const who = d.decided_by === "auto" ? "Otomatik" : `<@${d.decided_by}>`;
    fields.push({ name: "İşlem", value: `${who} • <t:${Math.floor(Date.parse(d.decided_at) / 1000)}:f>` });
  }
  if (extras.editNote) fields.push({ name: "Son Düzenleme", value: extras.editNote });

  const components = [];
  if (d.verification === "needs_review" || d.verification === "unknown") {
    components.push({
      type: 1,
      components: [
        { type: 2, style: 3, label: "Onayla", custom_id: `disp:approve:${d.id}` },
        { type: 2, style: 4, label: "Reddet", custom_id: `disp:reject:${d.id}` },
        { type: 2, style: 1, label: "Düzenle", custom_id: `disp:edit:${d.id}` },
      ],
    });
  } else if (d.verification === "approved" && d.payment_status !== "paid") {
    components.push({
      type: 1,
      components: [
        { type: 2, style: 1, label: "✏️ Düzenle", custom_id: `disp:edit:${d.id}` },
        { type: 2, style: 4, label: "❌ Geri Al / Reddet", custom_id: `disp:reject:${d.id}` },
      ],
    });
  }

  return {
    embeds: [{
      title: `Sevkiyat Logu · ${stateLabel}`,
      color,
      fields,
      footer: { text: extras.footerNote ?? `Kaynak: ${d.source_kind ?? "velvet_driver"}` },
    }],
    components,
    allowed_mentions: { parse: [] },
  };
}

function partnerChannelMessage(d) {
  return {
    embeds: [{
      title: "📦 Teslimat Bilgilendirmesi",
      color: 0x2ecc71,
      fields: [
        { name: "Personel Adı", value: d.full_name, inline: true },
        { name: "Kullanılan Araç", value: d.vehicle_name, inline: true },
        { name: "Teslim Edilen Koli", value: d.delivered_cartons != null ? `${d.delivered_cartons} adet` : "Bilinmiyor", inline: true },
        { name: "Tarih ve Zaman", value: formatTrRange(d.started_at, d.completed_at), inline: false },
      ],
      footer: { text: "The Velvet Logistics • Doğrulanmış Sevkiyat Kaydı" },
    }],
    allowed_mentions: { parse: [] },
  };
}

const optInt = (v, min = 0, max = 10_000_000) => {
  if (v === null || v === undefined || v === "") return { ok: true, value: null };
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) return { ok: false };
  return { ok: true, value: n };
};

export async function submitDispatch(db, env, rest, request, now = new Date()) {
  const auth = await authenticateDevice(db, request);
  if (!auth) return { status: 401, body: { error: "Yetkisiz veya iptal edilmiş cihaz anahtarı." } };
  const text = await request.text();
  if (text.length > 16384) return { status: 413, body: { error: "Veri boyutu çok büyük." } };
  let p;
  try { p = JSON.parse(text); } catch { return { status: 400, body: { error: "Bozuk JSON." } }; }

  const dispatchId = String(p?.dispatch_id ?? "").trim();
  if (!dispatchId || dispatchId.length > 100) return { status: 400, body: { error: "Geçerli dispatch_id gerekli." } };

  const existingById = await db.prepare("SELECT id, verification FROM dispatches WHERE dispatch_id=?").bind(dispatchId).first();
  if (existingById) return { status: 200, body: { id: existingById.id, duplicate: true, verification: existingById.verification } };

  const sourceHash = p?.source_message_hash ? String(p.source_message_hash).trim().slice(0, 128) : null;
  if (sourceHash) {
    const existingByHash = await db.prepare("SELECT id, verification FROM dispatches WHERE source_message_hash=?").bind(sourceHash).first();
    if (existingByHash) return { status: 200, body: { id: existingByHash.id, duplicate: true, verification: existingByHash.verification } };
  }

  const dispatchType = p?.dispatch_type === "free_market" ? "free_market" : "partner";
  const vQuery = String(p?.vehicle_code ?? "").trim();
  const vehicle = await db.prepare("SELECT * FROM vehicles WHERE active=1 AND (vehicle_code=? OR lower(display_name)=lower(?))").bind(vQuery, vQuery).first();
  if (!vehicle) return { status: 400, body: { error: "Geçersiz veya pasif araç." } };

  let company = null;
  let companyNameSnapshot = "";
  if (dispatchType === "partner") {
    if (p?.company_id != null) company = await db.prepare("SELECT * FROM companies WHERE id=? AND status='active'").bind(Number(p.company_id)).first();
    else if (p?.company_code) company = await db.prepare("SELECT * FROM companies WHERE code=? AND status='active'").bind(String(p.company_code)).first();
    if (!company) return { status: 400, body: { error: "Aktif iş ortağı firma bulunamadı." } };
    companyNameSnapshot = company.name;
  } else {
    companyNameSnapshot = String(p?.destination_name ?? "").trim().replace(/\s+/g, " ");
    if (companyNameSnapshot.length < 2 || companyNameSnapshot.length > 80)
      return { status: 400, body: { error: "Serbest piyasa hedef işletme adı 2-80 karakter olmalı." } };
  }

  const startedMs = Date.parse(p?.started_at);
  const completedMs = p?.completed_at ? Date.parse(p.completed_at) : startedMs;
  if (Number.isNaN(startedMs) || Number.isNaN(completedMs) || completedMs < startedMs)
    return { status: 400, body: { error: "Başlangıç veya bitiş zamanı geçersiz." } };

  const status = ["completed", "canceled", "incomplete"].includes(p?.status) ? p.status : "completed";
  const loaded = optInt(p?.loaded_cartons, 0, 100000);
  const delivered = optInt(p?.delivered_cartons, 0, 100000);
  const runs = optInt(p?.run_count ?? 0, 0, 1000);
  const canceled = optInt(p?.canceled_count ?? 0, 0, 1000);
  const cStart = optInt(p?.order_counter_start);
  const cEnd = optInt(p?.order_counter_end);
  if (!loaded.ok || !delivered.ok || !runs.ok || !canceled.ok || !cStart.ok || !cEnd.ok || runs.value === null || canceled.value === null)
    return { status: 400, body: { error: "Koli veya sayaç alanları geçersiz." } };

  const warnings = [];
  if (loaded.value !== null && delivered.value !== null && loaded.value !== delivered.value) {
    warnings.push(`Yüklenen (${loaded.value}) ve boşaltılan (${delivered.value}) kasa eşit değil.`);
  }
  if (delivered.value !== null && runs.value > 0 && delivered.value > vehicle.capacity_cartons * runs.value) {
    warnings.push(`Teslim edilen (${delivered.value}), ${runs.value} koşuluk araç kapasitesini (${vehicle.capacity_cartons * runs.value}) aşıyor.`);
  }
  if (status === "completed" && delivered.value === null) {
    warnings.push("Teslim edilen koli miktarı belirlenemedi (kapasite varsayılmadı).");
  }
  if (runs.value > 0 && (completedMs - startedMs) < runs.value * 45000) {
    warnings.push("Koşu süresi olağandışı kısa görünüyor.");
  }
  if (dispatchType === "partner" && company) {
    const activeOrd = await db.prepare("SELECT id FROM orders WHERE company_id=? AND status='active'").bind(company.id).first();
    if (!activeOrd) warnings.push(`${companyNameSnapshot} için Discord'da açılmış aktif sipariş yok (yine de /hesap defterine işlendi).`);
  }

  const verification = "approved";
  const isoNow = now.toISOString();
  const ins = await db.prepare(`
    INSERT INTO dispatches (
      dispatch_id, source_message_hash, member_id, device_id, vehicle_code, company_id,
      company_name_snapshot, dispatch_type, started_at, completed_at, loaded_cartons, delivered_cartons,
      run_count, canceled_count, order_counter_start, order_counter_end, status, verification,
      source_kind, source_file_hash, source_line_number, minimal_source_excerpt, parser_version, warnings,
      decided_by, decided_at, received_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).bind(
    dispatchId, sourceHash, auth.member_id, auth.device_id, vehicle.vehicle_code, company?.id ?? null,
    companyNameSnapshot, dispatchType, new Date(startedMs).toISOString(), new Date(completedMs).toISOString(),
    loaded.value, delivered.value, runs.value, canceled.value, cStart.value, cEnd.value, status, verification,
    String(p?.source_kind ?? "velvet_driver").slice(0, 40),
    p?.source_file_hash ? String(p.source_file_hash).slice(0, 128) : null,
    Number.isInteger(p?.source_line_number) ? p.source_line_number : null,
    p?.minimal_source_excerpt ? String(p.minimal_source_excerpt).slice(0, 300) : null,
    p?.parser_version ? String(p.parser_version).slice(0, 40) : null,
    JSON.stringify(warnings), "auto", isoNow, isoNow
  ).run();
  const id = ins.meta.last_row_id;

  const view = {
    id,
    member_id: auth.member_id,
    company_id: company?.id ?? null,
    discord_id: auth.discord_id,
    full_name: auth.full_name,
    dispatch_type: dispatchType,
    company_name_snapshot: companyNameSnapshot,
    vehicle_name: vehicle.display_name,
    capacity_cartons: vehicle.capacity_cartons,
    delivered_cartons: delivered.value,
    run_count: runs.value,
    canceled_count: canceled.value,
    started_at: new Date(startedMs).toISOString(),
    completed_at: new Date(completedMs).toISOString(),
    verification,
    decided_by: "auto",
    decided_at: isoNow,
    payment_status: "unpaid",
    source_kind: String(p?.source_kind ?? "velvet_driver"),
    warnings,
  };

  if (status === "completed") {
    if (dispatchType === "partner" && company?.discord_channel_id && rest) {
      try {
        const sent = await rest("POST", `/channels/${company.discord_channel_id}/messages`, partnerChannelMessage(view));
        await db.prepare("UPDATE dispatches SET partner_message_id=? WHERE id=?").bind(sent?.id ?? null, id).run();
      } catch { }
    }
    await linkApprovedDispatchToOrder(db, rest, view, now);
  }

  const logChannel = await getSetting(db, "shipment_log_channel_id");
  if (logChannel && rest) {
    try {
      const msg = await rest("POST", `/channels/${logChannel}/messages`, shipmentMessage(view, { channelId: company?.discord_channel_id }));
      await db.prepare("UPDATE dispatches SET approval_message_id=? WHERE id=?").bind(msg?.id ?? null, id).run();
    } catch { }
  }

  return { status: 201, body: { id, duplicate: false, verification, warnings } };
}

// ---------------------------------------------------------------- Discord Düzenleme / Geri Alma
async function loadDispatchView(db, id) {
  return db.prepare(`
    SELECT d.*, m.full_name, m.discord_id, v.display_name AS vehicle_name, v.capacity_cartons,
           c.discord_channel_id AS company_channel_id
    FROM dispatches d
    JOIN members m ON m.id = d.member_id
    JOIN vehicles v ON v.vehicle_code = d.vehicle_code
    LEFT JOIN companies c ON c.id = d.company_id
    WHERE d.id=?
  `).bind(Number(id) || 0).first();
}

export async function handleDispatchButton(it, user, ctx, action, id) {
  const { db, rest, now } = ctx;
  if (!(await isShipmentReviewer(it, user, ctx))) return reply("Bu işlem için yetkin yok.");
  const d = await loadDispatchView(db, id);
  if (!d) return reply("Sevkiyat kaydı bulunamadı.");
  if (d.payment_status === "paid") return reply("Bu sevkiyatın ödemesi alınmış ve hesabı kapatılmış, değiştirilemez.");

  if (action === "edit") {
    if (!["needs_review", "unknown", "approved"].includes(d.verification)) return reply("Reddedilmiş sevkiyat düzenlenemez.");
    return {
      type: 9,
      data: {
        custom_id: `disp_edit:${d.id}`,
        title: "Sevkiyat Düzenle",
        components: [
          { type: 1, components: [{ type: 4, custom_id: "delivered_cartons", label: "Teslim Edilen Koli Sayısı", style: 1, required: false, value: d.delivered_cartons != null ? String(d.delivered_cartons) : "" }] },
          { type: 1, components: [{ type: 4, custom_id: "company_name", label: "Firma / Hedef İşletme Adı", style: 1, required: false, value: d.company_name_snapshot }] },
          { type: 1, components: [{ type: 4, custom_id: "reason", label: "Düzenleme Sebebi", style: 1, required: true, placeholder: "Örn: Şoför yanlış koli girmiş" }] },
        ],
      },
    };
  }

  if (!["approve", "reject"].includes(action)) return reply("Bilinmeyen işlem.");
  if (action === "approve" && d.verification === "approved") return reply("Bu sevkiyat zaten işlenmiş.");
  if (d.verification === "rejected") return reply("Bu sevkiyat zaten geri alınmış / reddedilmiş.");

  const state = action === "approve" ? "approved" : "rejected";
  const wasApproved = d.verification === "approved";
  const at = now();
  const upd = await db.prepare("UPDATE dispatches SET verification=?, decided_by=?, decided_at=? WHERE id=? AND verification != 'rejected'")
    .bind(state, String(user.id), at.toISOString(), d.id).run();
  if (upd.meta.changes !== 1) return reply("Bu kayıt başka biri tarafından karara bağlandı.");

  let footerNote;
  if (state === "approved" && !wasApproved) {
    if (d.dispatch_type === "partner" && d.company_channel_id && rest) {
      try {
        const sent = await rest("POST", `/channels/${d.company_channel_id}/messages`, partnerChannelMessage(d));
        await db.prepare("UPDATE dispatches SET partner_message_id=? WHERE id=?").bind(sent?.id ?? null, d.id).run();
      } catch {
        footerNote = "⚠️ Onaylandı fakat iş ortağı kanalına mesaj gönderilemedi (kanal iznini kontrol et).";
      }
    }
    await linkApprovedDispatchToOrder(db, rest, d, at);
  } else if (state === "rejected" && wasApproved) {
    if (d.order_id) {
      await adjustOrderCartons(db, rest, d.order_id, -(d.delivered_cartons ?? 0), at);
    }
    if (d.partner_message_id && d.company_channel_id && rest) {
      try {
        await rest("DELETE", `/channels/${d.company_channel_id}/messages/${d.partner_message_id}`);
      } catch { }
    }
  }

  await audit(db, at, user.id, `dispatch_${state}`, `dispatch:${d.id}`, { dispatch_type: d.dispatch_type, cartons: d.delivered_cartons, wasApproved });
  const updated = await loadDispatchView(db, d.id);
  return { type: 7, data: shipmentMessage(updated, { channelId: updated.company_channel_id, footerNote }) };
}

export async function handleDispatchModal(it, user, ctx) {
  const { db, rest, now } = ctx;
  if (!(await isShipmentReviewer(it, user, ctx))) return reply("Bu işlem için yetkin yok.");
  const [, id] = String(it.data?.custom_id ?? "").split(":");
  const d = await loadDispatchView(db, id);
  if (!d) return reply("Sevkiyat kaydı bulunamadı.");
  if (d.payment_status === "paid") return reply("Bu sevkiyatın ödemesi alınmış ve hesabı kapatılmış, değiştirilemez.");

  const fields = {};
  for (const row of it.data?.components ?? []) {
    for (const c of row.components ?? []) fields[c.custom_id] = String(c.value ?? "").trim();
  }
  const reason = fields.reason;
  if (!reason || reason.length < 2) return reply("Düzenleme sebebi girmelisin.");

  let newCartons = d.delivered_cartons;
  if (fields.delivered_cartons !== undefined && fields.delivered_cartons !== "") {
    const parsed = Number(fields.delivered_cartons);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100000) return reply("Koli sayısı 0-100.000 arası tam sayı olmalı.");
    newCartons = parsed;
  }

  let newCompanyId = d.company_id;
  let newCompanyName = d.company_name_snapshot;
  let newDispatchType = d.dispatch_type;
  let companyNote = "";
  if (fields.company_name && fields.company_name !== d.company_name_snapshot) {
    const activeComps = (await db.prepare("SELECT * FROM companies WHERE status='active'").all()).results;
    const fFold = foldSearch(fields.company_name);
    const matched = activeComps.find((c) => foldSearch(c.name) === fFold);
    if (matched) {
      newCompanyId = matched.id;
      newCompanyName = matched.name;
      newDispatchType = "partner";
    } else {
      newCompanyId = null;
      newCompanyName = fields.company_name.slice(0, 80);
      newDispatchType = "free_market";
      companyNote = " • Serbest Piyasa";
    }
  }

  const curNow = now();
  const iso = curNow.toISOString();
  if (newCartons !== d.delivered_cartons) {
    await db.prepare("INSERT INTO dispatch_edits (dispatch_id_fk, edited_by, edited_at, field_name, old_value, new_value, reason) VALUES (?,?,?,?,?,?,?)")
      .bind(d.id, String(user.id), iso, "delivered_cartons", d.delivered_cartons == null ? null : String(d.delivered_cartons), String(newCartons), reason).run();
  }
  if (newCompanyName !== d.company_name_snapshot) {
    await db.prepare("INSERT INTO dispatch_edits (dispatch_id_fk, edited_by, edited_at, field_name, old_value, new_value, reason) VALUES (?,?,?,?,?,?,?)")
      .bind(d.id, String(user.id), iso, "company_name", d.company_name_snapshot, newCompanyName, reason).run();
  }

  const companyChanged = newCompanyId !== d.company_id || newDispatchType !== d.dispatch_type;
  await db.prepare("UPDATE dispatches SET delivered_cartons=?, company_id=?, company_name_snapshot=?, dispatch_type=? WHERE id=?")
    .bind(newCartons, newCompanyId, newCompanyName, newDispatchType, d.id).run();
  await audit(db, curNow, user.id, "dispatch_edit", `dispatch:${d.id}`, { reason, newCartons, newCompanyName });

  let updated = await loadDispatchView(db, d.id);
  if (d.verification === "approved") {
    if (companyChanged) {
      if (d.order_id) {
        await adjustOrderCartons(db, rest, d.order_id, -(d.delivered_cartons ?? 0), curNow);
        await db.prepare("UPDATE dispatches SET order_id=NULL WHERE id=?").bind(d.id).run();
      }
      if (d.partner_message_id && d.company_channel_id && rest) {
        try { await rest("DELETE", `/channels/${d.company_channel_id}/messages/${d.partner_message_id}`); } catch { }
        await db.prepare("UPDATE dispatches SET partner_message_id=NULL WHERE id=?").bind(d.id).run();
      }
      if (updated.dispatch_type === "partner" && updated.company_channel_id && rest) {
        try {
          const sent = await rest("POST", `/channels/${updated.company_channel_id}/messages`, partnerChannelMessage(updated));
          await db.prepare("UPDATE dispatches SET partner_message_id=? WHERE id=?").bind(sent?.id ?? null, d.id).run();
        } catch { }
      }
      await linkApprovedDispatchToOrder(db, rest, updated, curNow);
    } else {
      if (d.order_id && newCartons !== d.delivered_cartons) {
        await adjustOrderCartons(db, rest, d.order_id, (newCartons ?? 0) - (d.delivered_cartons ?? 0), curNow);
      }
      if (d.partner_message_id && d.company_channel_id && rest) {
        try { await rest("PATCH", `/channels/${d.company_channel_id}/messages/${d.partner_message_id}`, partnerChannelMessage(updated)); } catch { }
      }
    }
    updated = await loadDispatchView(db, d.id);
  }

  return { type: 7, data: shipmentMessage(updated, { channelId: updated.company_channel_id, editNote: `<@${user.id}> (${reason}${companyNote})` }) };
}

// ---------------------------------------------------------------- Raporlar & Manuel Bildirim
async function cmdRapor(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu komutu yalnızca şirket yöneticileri kullanabilir.");
  const donem = opt(it, "donem") ?? "haftalik";
  const range = getPeriodRange(donem, now());
  const drivers = (await db.prepare("SELECT id, full_name FROM members WHERE status!='archived' ORDER BY full_name ASC").all()).results;
  const rows = (await db.prepare(`
    SELECT d.member_id, d.dispatch_type, d.company_name_snapshot, d.delivered_cartons, d.started_at, d.completed_at
    FROM dispatches d
    WHERE d.status='completed' AND d.verification='approved'
      AND COALESCE(d.completed_at, d.started_at) >= ? AND COALESCE(d.completed_at, d.started_at) <= ?
    ORDER BY COALESCE(d.completed_at, d.started_at) DESC
  `).bind(range.startIso, range.endIso).all()).results;

  const byDriver = new Map();
  for (const r of rows) {
    if (!byDriver.has(r.member_id)) byDriver.set(r.member_id, []);
    byDriver.get(r.member_id).push(r);
  }

  const enriched = drivers.map((drv) => {
    const list = byDriver.get(drv.id) ?? [];
    const total = list.reduce((s, r) => s + (r.delivered_cartons ?? 0), 0);
    return { drv, list, total };
  }).sort((a, b) => b.total - a.total || a.drv.full_name.localeCompare(b.drv.full_name, "tr"));

  const blocks = enriched.map(({ drv, list, total }) => {
    if (!list.length) return `**${drv.full_name}**\n${range.header}: BULUNAMADI\nTeslimat kaydı bulunamadı.`;
    const lines = list.map((r) => {
      const label = r.dispatch_type === "free_market" ? `Serbest Piyasa (${r.company_name_snapshot})` : r.company_name_snapshot;
      const qty = r.delivered_cartons != null ? r.delivered_cartons : "Bilinmiyor";
      return `• ${label}: ${qty} ${formatTrRange(r.started_at, r.completed_at)}`;
    });
    return `**${drv.full_name}**\n${range.header}: **${total} ADET**\n${lines.join("\n")}`;
  });

  const summaryLines = enriched.map(({ drv, list, total }) =>
    list.length ? `• **${drv.full_name}**: **${total} ADET** (${list.length} tur)` : `• **${drv.full_name}**: Kayıt yok`
  ).join("\n");

  return smartOutputResponse({
    title: range.title,
    color: 0x3498db,
    footer: `Toplam onaylı sevkiyat: ${rows.length} • Saat dilimi: Europe/Istanbul`,
    blocks,
    summaryFallback: summaryLines,
    emptyText: "Kayıtlı şoför bulunamadı.",
    filename: `velvet-rapor-${donem}.txt`,
    sep: "\n\n",
  });
}

function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function cmdRaporIndir(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const donem = opt(it, "donem") ?? "haftalik";
  const range = getPeriodRange(donem, now());
  const rows = (await db.prepare(`
    SELECT d.*, m.full_name, r.name AS rank_name, v.display_name AS vehicle_name
    FROM dispatches d
    JOIN members m ON m.id = d.member_id
    LEFT JOIN ranks r ON r.id = m.rank_id
    JOIN vehicles v ON v.vehicle_code = d.vehicle_code
    WHERE COALESCE(d.completed_at, d.started_at) >= ? AND COALESCE(d.completed_at, d.started_at) <= ?
    ORDER BY COALESCE(d.completed_at, d.started_at) DESC
  `).bind(range.startIso, range.endIso).all()).results;

  const header = ["Kayıt No", "Şoför", "Rütbe", "Tür", "Firma / Hedef", "Araç", "Yüklenen Koli", "Teslim Edilen Koli", "Koşu", "İptal", "Başlangıç (TR)", "Bitiş (TR)", "Durum", "Onay", "Ödeme", "Uyarılar"];
  const lines = [header.map(csvCell).join(";")];
  for (const r of rows) {
    lines.push([
      r.id, r.full_name, r.rank_name ?? "", r.dispatch_type === "free_market" ? "Serbest Piyasa" : "İş Ortağı",
      r.company_name_snapshot, r.vehicle_name, r.loaded_cartons ?? "", r.delivered_cartons ?? "",
      r.run_count, r.canceled_count, formatTrDateTime(r.started_at), formatTrDateTime(r.completed_at),
      r.status, r.verification, r.payment_status ?? "", r.warnings ?? "",
    ].map(csvCell).join(";"));
  }
  const csv = lines.join("\r\n");
  const filename = `velvet-rapor-${donem}.csv`;
  const fd = new FormData();
  fd.append("payload_json", JSON.stringify({
    type: 4,
    data: {
      content: `📊 **${range.title}** (${rows.length} kayıt) Excel uyumlu CSV olarak hazırlandı.`,
      flags: 0,
      attachments: [{ id: 0, filename }],
    },
  }));
  fd.append("files[0]", new Blob(["\uFEFF" + csv], { type: "text/csv; charset=utf-8" }), filename);
  return fd;
}

async function cmdSoforDetay(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu komutu yalnızca şirket yöneticileri kullanabilir.");
  const q = String(opt(it, "sofor") ?? "").trim();
  let m = null;
  if (/^\d+$/.test(q)) {
    m = await db.prepare("SELECT m.*, r.name AS rank_name FROM members m LEFT JOIN ranks r ON r.id=m.rank_id WHERE m.id=?").bind(Number(q)).first();
  } else {
    const qFold = foldSearch(q.replace(/^@/, ""));
    const allM = (await db.prepare("SELECT m.*, r.name AS rank_name FROM members m LEFT JOIN ranks r ON r.id=m.rank_id").all()).results;
    m = allM.find((x) => foldSearch(x.full_name) === qFold || foldSearch(x.discord_username ?? "") === qFold) ?? null;
  }
  if (!m) return reply("Şoför bulunamadı.");

  const curNow = now();
  const joinedMs = Date.parse(m.activated_at ?? m.created_at ?? curNow.toISOString());
  const tenureDays = Number.isNaN(joinedMs) ? 0 : Math.max(0, Math.floor((curNow.getTime() - joinedMs) / 86400000));
  const t7 = new Date(curNow.getTime() - 7 * 86400 * 1000).toISOString();
  const t30 = new Date(curNow.getTime() - 30 * 86400 * 1000).toISOString();

  const agg = await db.prepare(`
    SELECT
      COUNT(*) AS tot_cnt, COALESCE(SUM(delivered_cartons), 0) AS tot_cartons,
      SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN 1 ELSE 0 END) AS s30_cnt,
      COALESCE(SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN delivered_cartons ELSE 0 END), 0) AS s30_cartons,
      SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN 1 ELSE 0 END) AS s7_cnt,
      COALESCE(SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN delivered_cartons ELSE 0 END), 0) AS s7_cartons
    FROM dispatches
    WHERE member_id=? AND status='completed' AND verification='approved'
  `).bind(t30, t30, t7, t7, m.id).first();

  const recent = (await db.prepare(`
    SELECT d.*, v.display_name AS vehicle_name
    FROM dispatches d JOIN vehicles v ON v.vehicle_code=d.vehicle_code
    WHERE d.member_id=? AND d.status='completed' AND d.verification='approved'
    ORDER BY COALESCE(d.completed_at, d.started_at) DESC
    LIMIT 15
  `).bind(m.id).all()).results;

  const last = recent[0];
  const lastText = last ? `${last.company_name_snapshot} • ${last.delivered_cartons ?? "?"} koli (${last.vehicle_name}) ${formatTrRange(last.started_at, last.completed_at)}` : "Teslimat kaydı bulunamadı.";
  const hist = recent.slice(0, 10).map((r) => `• ${r.dispatch_type === "free_market" ? "🌐 " : ""}${r.company_name_snapshot}: ${r.delivered_cartons ?? "?"} ${formatTrRange(r.started_at, r.completed_at)}`).join("\n") || "Henüz onaylı teslimat yok.";

  return replyEmbed({
    title: `Şoför Profili: ${m.full_name}`,
    color: 0x1abc9c,
    fields: [
      { name: "Rütbe / Durum / Kıdem", value: `${m.rank_name ?? "Rütbesiz"} • ${m.status} • **${tenureDays} gün**`, inline: true },
      { name: "Toplam / Son 30 Gün / Son 7 Gün", value: `Toplam: ${agg?.tot_cnt ?? 0} tur (${agg?.tot_cartons ?? 0} koli)\n30 Gün: ${agg?.s30_cnt ?? 0} tur (${agg?.s30_cartons ?? 0} koli)\n7 Gün: ${agg?.s7_cnt ?? 0} tur (${agg?.s7_cartons ?? 0} koli)` },
      { name: "En Son Teslimat", value: lastText },
      { name: "Son Teslimatlar", value: hist.slice(0, 1000) },
    ],
  });
}

async function cmdSonTeslimatlar(it, user, ctx) {
  const { db, env } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu komutu yalnızca şirket yöneticileri kullanabilir.");
  const drivers = (await db.prepare("SELECT id, full_name FROM members WHERE status!='archived' ORDER BY full_name ASC").all()).results;
  const lastRows = (await db.prepare(`
    SELECT member_id, company_name_snapshot, dispatch_type, delivered_cartons, started_at, completed_at
    FROM (
      SELECT member_id, company_name_snapshot, dispatch_type, delivered_cartons, started_at, completed_at,
             ROW_NUMBER() OVER (PARTITION BY member_id ORDER BY COALESCE(completed_at, started_at) DESC, id DESC) AS rn
      FROM dispatches
      WHERE status='completed' AND verification='approved'
    )
    WHERE rn = 1
  `).all()).results;
  const lastByDriver = new Map(lastRows.map((r) => [r.member_id, r]));
  const blocks = drivers.map((drv) => {
    const r = lastByDriver.get(drv.id);
    if (!r) return `• **${drv.full_name}**: Teslimat kaydı bulunamadı.`;
    const tag = r.dispatch_type === "free_market" ? `Serbest Piyasa (${r.company_name_snapshot})` : r.company_name_snapshot;
    return `• **${drv.full_name}**: ${tag} (${r.delivered_cartons ?? "?"} koli) ${formatTrRange(r.started_at, r.completed_at)}`;
  });
  return smartOutputResponse({
    title: "Son Onaylı Teslimatlar",
    color: 0x9b59b6,
    blocks,
    emptyText: "Kayıt yok.",
    filename: "velvet-son-teslimatlar.txt",
  });
}

async function cmdVeriDurumu(it, user, ctx) {
  const { db, env } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const counts = await db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN verification='approved' THEN 1 ELSE 0 END) AS approved,
      SUM(CASE WHEN verification IN ('needs_review','unknown') THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN verification='rejected' THEN 1 ELSE 0 END) AS rejected,
      SUM(CASE WHEN dispatch_type='free_market' AND verification='approved' THEN 1 ELSE 0 END) AS free_market,
      SUM(CASE WHEN status='canceled' THEN 1 ELSE 0 END) AS canceled
    FROM dispatches
  `).first();
  return replyEmbed({
    title: "Veri Doğrulama ve Kapsama Durumu",
    color: 0x34495e,
    fields: [
      { name: "Toplam Sevkiyat", value: String(counts.total ?? 0), inline: true },
      { name: "Onaylı", value: String(counts.approved ?? 0), inline: true },
      { name: "İnceleme Bekleyen", value: String(counts.pending ?? 0), inline: true },
      { name: "Reddedilen", value: String(counts.rejected ?? 0), inline: true },
      { name: "Serbest Piyasa (Onaylı)", value: String(counts.free_market ?? 0), inline: true },
      { name: "İptal Edilen Koşular", value: String(counts.canceled ?? 0), inline: true },
    ],
  });
}

async function cmdTeslimatInceleme(it, user, ctx) {
  const { db } = ctx;
  if (!(await isShipmentReviewer(it, user, ctx))) return reply("Bu işlem için yetkin yok.");
  const rows = (await db.prepare(`
    SELECT d.id, m.full_name, d.company_name_snapshot, d.delivered_cartons, d.started_at, d.completed_at
    FROM dispatches d JOIN members m ON m.id=d.member_id
    WHERE d.verification IN ('needs_review','unknown')
    ORDER BY d.received_at ASC LIMIT 99
  `).all()).results;
  const blocks = rows.map((r) => `• **#${r.id}** — ${r.full_name} → ${r.company_name_snapshot} (${r.delivered_cartons ?? "?"} koli) ${formatTrRange(r.started_at, r.completed_at)}`);
  return smartOutputResponse({
    title: `İnceleme Bekleyen Sevkiyatlar (${rows.length})`,
    color: 0xf39c12,
    blocks,
    emptyText: "İnceleme bekleyen sevkiyat yok ✅",
    filename: "velvet-inceleme.txt",
  });
}

async function cmdPasifler(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu komutu yalnızca şirket yöneticileri kullanabilir.");

  const sessizGun = opt(it, "sessiz_gun") ?? 5;
  const donemGun = opt(it, "donem_gun") ?? 14;
  const minKoli = opt(it, "min_koli") ?? 1000;
  if (!Number.isInteger(sessizGun) || sessizGun < 1 || sessizGun > 365) return reply("sessiz_gun 1-365 arası olmalı.");
  if (!Number.isInteger(donemGun) || donemGun < 1 || donemGun > 365) return reply("donem_gun 1-365 arası olmalı.");
  if (!Number.isInteger(minKoli) || minKoli < 1 || minKoli > 1_000_000) return reply("min_koli 1 ile 1.000.000 arası olmalı.");

  const curNow = now();
  const nowMs = curNow.getTime();
  const windowStartIso = new Date(nowMs - donemGun * 86400000).toISOString();

  const members = (await db.prepare(`
    SELECT m.id, m.full_name, m.created_at, m.activated_at, r.name AS rank_name
    FROM members m
    LEFT JOIN ranks r ON r.id = m.rank_id
    WHERE m.status != 'archived'
    ORDER BY m.full_name ASC
  `).all()).results;

  const statsRows = (await db.prepare(`
    SELECT member_id,
           COALESCE(SUM(CASE WHEN COALESCE(completed_at, started_at) >= ? THEN delivered_cartons ELSE 0 END), 0) AS window_cartons,
           MAX(COALESCE(completed_at, started_at)) AS last_at
    FROM dispatches
    WHERE status='completed' AND verification='approved'
    GROUP BY member_id
  `).bind(windowStartIso).all()).results;
  const statMap = new Map(statsRows.map((s) => [s.member_id, s]));

  const newDrivers = [];
  const silentDrivers = [];
  const lowDrivers = [];

  for (const m of members) {
    if (String(m.rank_name ?? "").toLowerCase() === "business partner") continue;
    const st = statMap.get(m.id);
    const windowCartons = st?.window_cartons ?? 0;
    const lastMs = st?.last_at ? Date.parse(st.last_at) : NaN;
    const daysSinceLast = Number.isNaN(lastMs) ? null : Math.max(0, Math.floor((nowMs - lastMs) / 86400000));
    const joinedMs = Date.parse(m.activated_at ?? m.created_at ?? curNow.toISOString());
    const tenureDays = Number.isNaN(joinedMs) ? 0 : Math.max(0, Math.floor((nowMs - joinedMs) / 86400000));

    if (tenureDays < sessizGun) {
      if (windowCartons < minKoli) {
        newDrivers.push(`• **${m.full_name}** (${tenureDays} günlük) — ${windowCartons} koli`);
      }
      continue;
    }

    if (daysSinceLast === null || daysSinceLast >= sessizGun) {
      const lastTxt = daysSinceLast === null ? "Hiç yok" : `${daysSinceLast} gün önce`;
      silentDrivers.push(`• **${m.full_name}** (${tenureDays} günlük) — Son: **${lastTxt}** • ${donemGun}g: ${windowCartons} koli`);
    } else if (windowCartons < minKoli) {
      const lastTxt = daysSinceLast === 0 ? "Bugün" : `${daysSinceLast} gün önce`;
      lowDrivers.push(`• **${m.full_name}** (${tenureDays} günlük) — **${windowCartons} / ${minKoli} koli** • Son: ${lastTxt}`);
    }
  }

  const blocks = [];
  if (silentDrivers.length) blocks.push(`🔴 **${sessizGun}+ Gündür Teslimat Yapmayanlar (${silentDrivers.length})**\n${silentDrivers.join("\n")}`);
  if (lowDrivers.length) blocks.push(`🟡 **Son ${donemGun} Günde ${minKoli} Koli Altında Kalanlar (${lowDrivers.length})**\n${lowDrivers.join("\n")}`);
  if (newDrivers.length) blocks.push(`🆕 **Yeni Kadro — İlk ${sessizGun} Gün Deneme (${newDrivers.length})**\n${newDrivers.join("\n")}`);

  return smartOutputResponse({
    title: `Pasif & Kota Altı Şoförler (${sessizGun}g sessiz • ${donemGun}g/${minKoli} koli)`,
    color: silentDrivers.length ? 0xe74c3c : lowDrivers.length ? 0xf1c40f : 0x2ecc71,
    footer: "Anlaşmalı iş ortakları + Serbest Piyasa toplamları dahildir.",
    blocks,
    emptyText: `Tüm kadro aktif ve son ${donemGun} günde ${minKoli}+ koli barajını geçmiş ✅`,
    filename: "velvet-pasifler.txt",
    sep: "\n\n",
  });
}

function parseTrClockInput(raw, fallbackTrDate) {
  const s = String(raw ?? "").trim();
  const full = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2})\s*[:.;-]\s*(\d{2})$/.exec(s);
  if (full) {
    const [, dd, mm, yyyy, hh, mi] = full.map(Number);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || hh > 23 || mi > 59) return null;
    return { ms: Date.UTC(yyyy, mm - 1, dd, hh, mi, 0) - TR_OFFSET_MS, hasDate: true };
  }
  const hm = /^(\d{1,2})\s*[:.;-]\s*(\d{2})$/.exec(s);
  if (hm) {
    const hh = Number(hm[1]);
    const mi = Number(hm[2]);
    if (hh > 23 || mi > 59) return null;
    return { ms: Date.UTC(fallbackTrDate.getUTCFullYear(), fallbackTrDate.getUTCMonth(), fallbackTrDate.getUTCDate(), hh, mi, 0) - TR_OFFSET_MS, hasDate: false };
  }
  return null;
}

export async function createManualDispatch(db, rest, member, actorDiscordId, params, curNow = new Date()) {
  const vq = String(params?.arac ?? "").replace(/\s*\(.*$/, "").trim();
  const vehicle = await db.prepare("SELECT * FROM vehicles WHERE active=1 AND (vehicle_code=? OR lower(display_name)=lower(?))").bind(vq, vq).first();
  if (!vehicle) return { ok: false, message: "Geçersiz veya pasif araç." };

  const hedef = String(params?.hedef ?? "").replace(/^🏢\s*/u, "").trim().replace(/\s+/g, " ");
  if (hedef.length < 1 || hedef.length > 80) return { ok: false, message: "Hedef firma/işletme adı geçersiz." };

  let comp = null;
  if (/^\d+$/.test(hedef)) {
    comp = await db.prepare("SELECT * FROM companies WHERE id=? AND status='active'").bind(Number(hedef)).first();
  } else {
    const activeComps = (await db.prepare("SELECT * FROM companies WHERE status='active'").all()).results;
    const hFold = foldSearch(hedef);
    comp = activeComps.find((c) => foldSearch(c.name) === hFold) ?? null;
  }

  const dispatchType = comp ? "partner" : "free_market";
  const companyName = comp ? comp.name : hedef;
  if (!comp && hedef.length < 2) return { ok: false, message: "Serbest piyasa işletme adı en az 2 karakter olmalı." };

  const koli = Number(params?.koli);
  if (!Number.isInteger(koli) || koli < 1 || koli > 100000) return { ok: false, message: "Koli sayısı 1 ile 100.000 arasında tam sayı olmalı." };

  const runCount = Math.max(1, Math.ceil(koli / vehicle.capacity_cartons));
  const trToday = toTrDate(curNow);
  const startParsed = parseTrClockInput(params?.baslangic_saati, trToday);
  if (!startParsed) return { ok: false, message: "Başlangıç saati geçersiz. Örnek: `21:02` veya `21.02`" };
  let startMs = startParsed.ms;
  if (!startParsed.hasDate && startMs > curNow.getTime() + 15 * 60000) startMs -= 86400 * 1000;

  const endParsed = parseTrClockInput(params?.bitis_saati, toTrDate(new Date(startMs)));
  if (!endParsed) return { ok: false, message: "Bitiş saati geçersiz. Örnek: `21:15` veya `21.15`" };
  let endMs = endParsed.ms;
  if (!endParsed.hasDate && endMs < startMs) endMs += 86400 * 1000;
  if (endMs < startMs) return { ok: false, message: "Bitiş zamanı başlangıçtan önce olamaz." };

  const warnings = [];
  if (dispatchType === "partner" && comp) {
    const activeOrd = await db.prepare("SELECT id FROM orders WHERE company_id=? AND status='active'").bind(comp.id).first();
    if (!activeOrd) warnings.push(`${companyName} için Discord'da açılmış aktif sipariş yok (yine de /hesap defterine işlendi).`);
  }

  const dispatchId = `manuel-${crypto.randomUUID()}`;
  const isoNow = curNow.toISOString();
  const ins = await db.prepare(`
    INSERT INTO dispatches (
      dispatch_id, member_id, vehicle_code, company_id, company_name_snapshot, dispatch_type,
      started_at, completed_at, loaded_cartons, delivered_cartons, run_count, canceled_count,
      status, verification, source_kind, warnings, decided_by, decided_at, received_at
    ) VALUES (?,?,?,?,?,?,?, ?,?,?,?,?, 'completed','approved','manuel_discord',?,?,?,?)
  `).bind(
    dispatchId, member.id, vehicle.vehicle_code, comp?.id ?? null, companyName, dispatchType,
    new Date(startMs).toISOString(), new Date(endMs).toISOString(), koli, koli, runCount, 0,
    JSON.stringify(warnings), "auto", isoNow, isoNow
  ).run();
  const id = ins.meta.last_row_id;

  const view = {
    id,
    member_id: member.id,
    company_id: comp?.id ?? null,
    discord_id: member.discord_id ?? actorDiscordId,
    full_name: member.full_name,
    dispatch_type: dispatchType,
    company_name_snapshot: companyName,
    vehicle_name: vehicle.display_name,
    capacity_cartons: vehicle.capacity_cartons,
    delivered_cartons: koli,
    run_count: runCount,
    canceled_count: 0,
    started_at: new Date(startMs).toISOString(),
    completed_at: new Date(endMs).toISOString(),
    verification: "approved",
    decided_by: "auto",
    decided_at: isoNow,
    payment_status: "unpaid",
    source_kind: "manuel_discord",
    warnings,
  };

  if (dispatchType === "partner" && comp?.discord_channel_id && rest) {
    try {
      const sent = await rest("POST", `/channels/${comp.discord_channel_id}/messages`, partnerChannelMessage(view));
      await db.prepare("UPDATE dispatches SET partner_message_id=? WHERE id=?").bind(sent?.id ?? null, id).run();
    } catch { }
  }
  await linkApprovedDispatchToOrder(db, rest, view, curNow);

  const logChannel = await getSetting(db, "shipment_log_channel_id");
  if (logChannel && rest) {
    try {
      const msg = await rest("POST", `/channels/${logChannel}/messages`, shipmentMessage(view, { channelId: comp?.discord_channel_id }));
      await db.prepare("UPDATE dispatches SET approval_message_id=? WHERE id=?").bind(msg?.id ?? null, id).run();
    } catch { }
  }
  return { ok: true, id, message: `✅ Bildirimin işlendi ve kayda geçti! (${companyName} • ${koli} koli)` };
}

async function cmdManuelSevkiyat(it, user, ctx) {
  const { db, rest, now } = ctx;
  const curNow = now();
  const found = await findOrAutoRegisterDriver(it, user, ctx);
  if (found.error) return reply(found.error);

  const res = await createManualDispatch(db, rest, found.member, String(user.id), {
    arac: opt(it, "arac"),
    hedef: opt(it, "hedef"),
    koli: opt(it, "koli"),
    baslangic_saati: opt(it, "baslangic_saati"),
    bitis_saati: opt(it, "bitis_saati"),
  }, curNow);
  return reply(res.message);
}

export async function handleDispatchCommand(it, user, ctx) {
  switch (it.data?.name) {
    case "rapor": return cmdRapor(it, user, ctx);
    case "rapor-indir": return cmdRaporIndir(it, user, ctx);
    case "sofor": return cmdSoforDetay(it, user, ctx);
    case "son-teslimatlar": return cmdSonTeslimatlar(it, user, ctx);
    case "veri-durumu": return cmdVeriDurumu(it, user, ctx);
    case "teslimat-inceleme": return cmdTeslimatInceleme(it, user, ctx);
    case "log": return cmdManuelSevkiyat(it, user, ctx);
    case "pasifler": return cmdPasifler(it, user, ctx);
    default: return null;
  }
}
