// Yönetim komutları: yetki (sahip + max 3 yönetici), kadro, rütbe, 99 firma ve taşmasız listeler.
const MAX_MANAGERS = 3;

export const ADMIN_COMMANDS = [
  {
    name: "yonetici-ekle", type: 1, description: "(Sahip) Yönetici yetkisi ver (en fazla 3 kişi)",
    options: [{ type: 6, name: "kullanici", description: "Yönetici yapılacak Discord kullanıcısı", required: true }],
  },
  {
    name: "yonetici-cikar", type: 1, description: "(Sahip) Yönetici yetkisini geri al",
    options: [{ type: 6, name: "kullanici", description: "Yetkisi alınacak kişi", required: true }],
  },
  { name: "yoneticiler", type: 1, description: "(Sahip) Sahip ve yöneticileri listele" },
  {
    name: "sofor-ekle", type: 1, description: "(Yönetim) Kadroya yeni şoför ekle",
    options: [
      { type: 3, name: "ad_soyad", description: "Örn: Alex Smith", required: true },
      { type: 6, name: "kullanici", description: "Discord kullanıcısı (varsa seç)", required: false },
      { type: 3, name: "kullanici_adi", description: "Discord kullanıcı adı (kullanıcı seçilmediyse)", required: false },
      { type: 3, name: "rutbe", description: "Başlangıç rütbesi (varsayılan: Driver)", required: false, autocomplete: true },
    ],
  },
  {
    name: "sofor-duzenle", type: 1, description: "(Yönetim) Mevcut şoför bilgilerini düzenle",
    options: [
      { type: 3, name: "sofor", description: "Şoför seç", required: true, autocomplete: true },
      { type: 3, name: "yeni_ad", description: "Yeni ad soyad", required: false },
      { type: 6, name: "kullanici", description: "Yeni Discord kullanıcısı", required: false },
      { type: 3, name: "kullanici_adi", description: "Yeni Discord kullanıcı adı", required: false },
    ],
  },
  {
    name: "sofor-rutbe", type: 1, description: "(Yönetim) Şoförün sistem rütbesini değiştir",
    options: [
      { type: 3, name: "sofor", description: "Şoför seç", required: true, autocomplete: true },
      { type: 3, name: "rutbe", description: "Yeni rütbe seç", required: true, autocomplete: true },
    ],
  },
  {
    name: "sofor-arsivle", type: 1, description: "(Yönetim) Şoförü arşivle (geçmiş teslimatlar silinmez)",
    options: [
      { type: 3, name: "sofor", description: "Arşivlenecek şoför", required: true, autocomplete: true },
      { type: 3, name: "sebep", description: "Arşivleme sebebi (isteğe bağlı)", required: false },
    ],
  },
  {
    name: "sofor-aktiflestir", type: 1, description: "(Yönetim) Arşivlenmiş şoförü tekrar kadroya al",
    options: [{ type: 3, name: "sofor", description: "Aktifleştirilecek şoför", required: true, autocomplete: true }],
  },
  {
    name: "cihaz-iptal", type: 1, description: "(Yönetim) Şoförün uygulama cihaz anahtarını iptal et",
    options: [{ type: 3, name: "sofor", description: "Cihazı iptal edilecek şoför", required: true, autocomplete: true }],
  },
  {
    name: "soforler", type: 1, description: "(Yönetim) Şoför kadrosunu listele",
    options: [{
      type: 3, name: "durum", description: "Filtre", required: false,
      choices: [
        { name: "Aktif ve Kadro", value: "active_all" },
        { name: "Yalnızca Onaylı Aktif", value: "active" },
        { name: "Arşivlenmiş", value: "archived" },
      ],
    }],
  },
  {
    name: "rutbe-ekle", type: 1, description: "(Yönetim) Yeni şirket rütbesi ekle",
    options: [
      { type: 3, name: "ad", description: "Rütbe adı", required: true },
      { type: 4, name: "sira", description: "Hiyerarşi sırası (1 en üst)", required: true },
    ],
  },
  {
    name: "rutbe-sil", type: 1, description: "(Yönetim) Kullanılmayan rütbeyi sil",
    options: [{ type: 3, name: "rutbe", description: "Silinecek rütbe", required: true, autocomplete: true }],
  },
  { name: "araclar", type: 1, description: "Şirket araçlarını ve maksimum kapasitelerini göster" },
  {
    name: "arac-ekle", type: 1, description: "(Yönetim) Sisteme yeni araç ekle",
    options: [
      { type: 3, name: "ad", description: "Araç adı (örn: Packer)", required: true },
      { type: 4, name: "kapasite", description: "Maksimum kasa/koli kapasitesi", required: true },
    ],
  },
  {
    name: "arac-kaldir", type: 1, description: "(Yönetim) Aracı kullanımdan kaldır (geçmiş silinmez)",
    options: [{ type: 3, name: "arac", description: "Kaldırılacak araç", required: true, autocomplete: true }],
  },
  {
    name: "sirket-ekle", type: 1, description: "(Yönetim) İş ortağı firma, kanal ve sözleşme komisyonunu tanımla",
    options: [
      { type: 3, name: "ad", description: "Örn: Torque Garage", required: true },
      { type: 7, name: "kanal", description: "İş ortağı kalıcı metin kanalı", required: true, channel_types: [0] },
      { type: 6, name: "ortak_kullanici", description: "Partner yetkilisinin Discord hesabı (isteğe bağlı)", required: false },
      { type: 8, name: "ortak_rolu", description: "Firmaya özel ayrı Discord rolü varsa (isteğe bağlı)", required: false },
      { type: 3, name: "isletme_sahibi", description: "İşletme sahibi adı (isteğe bağlı)", required: false },
      {
        type: 3, name: "komisyon_turu", description: "Komisyon türü (varsayılan: Yüzde)", required: false,
        choices: [{ name: "Yüzde ($500 üzerinden %)", value: "percent" }, { name: "Koli Başı Sabit ($)", value: "per_carton" }],
      },
      { type: 10, name: "komisyon", description: "Komisyon oranı/tutarı (örn: 15 veya 100)", required: false },
    ],
  },
  {
    name: "sirket-duzenle", type: 1, description: "(Yönetim) İş ortağının yetkili, komisyon veya kanal bilgilerini güncelle",
    options: [
      { type: 3, name: "sirket", description: "İş ortağı seç", required: true, autocomplete: true },
      { type: 3, name: "yeni_ad", description: "Yeni firma adı", required: false },
      { type: 7, name: "kanal", description: "Yeni kalıcı kanal", required: false, channel_types: [0] },
      { type: 6, name: "ortak_kullanici", description: "Partner yetkilisinin Discord hesabı", required: false },
      { type: 8, name: "ortak_rolu", description: "Firmaya özel ayrı Discord rolü", required: false },
      { type: 3, name: "isletme_sahibi", description: "İşletme sahibi adı", required: false },
      {
        type: 3, name: "komisyon_turu", description: "Komisyon türü", required: false,
        choices: [{ name: "Yüzde ($500 üzerinden %)", value: "percent" }, { name: "Koli Başı Sabit ($)", value: "per_carton" }],
      },
      { type: 10, name: "komisyon", description: "Yeni komisyon değeri", required: false },
    ],
  },
  {
    name: "sirket-arsivle", type: 1, description: "(Yönetim) İş ortağını arşivle (uygulama listesinden kaldırır)",
    options: [{ type: 3, name: "sirket", description: "Arşivlenecek iş ortağı", required: true, autocomplete: true }],
  },
  {
    name: "sirket-aktiflestir", type: 1, description: "(Yönetim) Arşivlenmiş iş ortağını tekrar aktifleştir",
    options: [{ type: 3, name: "sirket", description: "Aktifleştirilecek iş ortağı", required: true, autocomplete: true }],
  },
  { name: "sirketler", type: 1, description: "Kayıtlı iş ortaklarını, kanallarını ve komisyonlarını listele" },
  {
    name: "kategori-ayarla", type: 1, description: "(Sahip) Eski kategori ayarı",
    options: [
      {
        type: 3, name: "amac", description: "Kategori amacı", required: true,
        choices: [
          { name: "Aktif Sevkiyatlar kategorisi", value: "aktif_kategori" },
          { name: "Tamamlanmış Sevkiyatlar kategorisi", value: "tamamlanan_kategori" },
        ],
      },
      { type: 7, name: "kategori", description: "Discord kategorisi seç", required: true, channel_types: [4] },
    ],
  },
];

const reply = (content) => ({ type: 4, data: { content, flags: 64 } });
const replyEmbed = (embed, ephemeral = false) => ({ type: 4, data: { embeds: [embed], flags: ephemeral ? 64 : 0, allowed_mentions: { parse: [] } } });
const opt = (it, name) => it.data?.options?.find((o) => o.name === name)?.value;
const normUsername = (s) => String(s ?? "").trim().replace(/^@/, "").toLowerCase();
const foldSearch = (s) => String(s ?? "").trim().toLocaleLowerCase("tr").replace(/ı/g, "i");
const isOwner = (env, id) => String(id) === String(env.OWNER_DISCORD_ID);

async function isApprover(db, env, id) {
  if (isOwner(env, id)) return true;
  return !!(await db.prepare("SELECT 1 AS x FROM managers WHERE discord_id=?").bind(String(id)).first());
}

async function audit(db, now, actor, action, target, details) {
  await db.prepare("INSERT INTO audit_log (ts, actor, action, target, details) VALUES (?,?,?,?,?)")
    .bind(now.toISOString(), String(actor), action, target ?? null, details ? JSON.stringify(details) : null).run();
}

async function setSetting(db, now, key, value) {
  await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(key, value, now.toISOString()).run();
}

function smartListResponse({ title, color, footer, lines, plainLines, emptyText, filename }) {
  if (!lines.length) {
    return replyEmbed({ title, description: emptyText, color, ...(footer ? { footer: { text: footer } } : {}) });
  }
  const chunks = [];
  let cur = "";
  for (const l of lines) {
    if ((cur ? `${cur}\n${l}` : l).length > 3800) {
      chunks.push(cur);
      cur = l;
    } else {
      cur = cur ? `${cur}\n${l}` : l;
    }
  }
  if (cur) chunks.push(cur);

  if (chunks.length === 1) {
    return replyEmbed({ title, description: chunks[0], color, ...(footer ? { footer: { text: footer } } : {}) });
  }
  if (chunks.length === 2 && (title.length * 2 + chunks[0].length + chunks[1].length) <= 5400) {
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
  const fullText = `${title}\n${"=".repeat(40)}\n\n${(plainLines ?? lines).join("\n")}`;
  const fd = new FormData();
  fd.append("payload_json", JSON.stringify({
    type: 4,
    data: {
      embeds: [{
        title,
        description: `${chunks[0].slice(0, 1800)}\n\n📎 **Liste uzun olduğu için tamamı ekteki \`${filename}\` dosyasında!**`,
        color,
        ...(footer ? { footer: { text: footer } } : {}),
      }],
      attachments: [{ id: 0, filename }],
      flags: 0,
      allowed_mentions: { parse: [] },
    },
  }));
  fd.append("files[0]", new Blob([fullText], { type: "text/plain; charset=utf-8" }), filename);
  return fd;
}

function validateFullName(raw) {
  const name = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > 60 || !/^[\p{L}][\p{L} .'-]*$/u.test(name))
    return { ok: false, error: "Ad soyad 3-60 karakter olmalı ve yalnızca harf içermeli." };
  if (!name.includes(" ")) return { ok: false, error: "Ad ve soyadı birlikte yazın." };
  return { ok: true, value: name };
}

function slugCode(name) {
  const tr = { ç: "c", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", Ö: "o", Ş: "s", Ü: "u" };
  return String(name ?? "").replace(/[çğıİöşüÇĞÖŞÜ]/g, (c) => tr[c] ?? c).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
}

async function findMember(db, input, includeArchived = false) {
  let q = String(input ?? "").trim();
  if (!q) return { error: "Şoför belirtilmedi." };
  const mentionId = q.match(/^<@!?(\d+)>$/)?.[1];
  if (mentionId) q = mentionId;

  const statusCond = includeArchived ? "status='archived'" : "status!='archived'";
  if (/^\d+$/.test(q)) {
    const m = await db.prepare(`SELECT * FROM members WHERE (id=? OR discord_id=?) AND ${statusCond}`).bind(Number(q), q).first();
    if (m) return { member: m };
    const other = await db.prepare("SELECT status FROM members WHERE id=? OR discord_id=?").bind(Number(q), q).first();
    if (other) return { error: other.status === "archived" ? "Bu şoför zaten arşivlenmiş." : "Bu şoför arşivli değil." };
    return { error: "Şoför bulunamadı." };
  }

  const cleaned = q.replace(/\s*\(@[^)]*\)\s*$/, "").trim();
  const qFold = foldSearch(cleaned);
  const qUser = normUsername(cleaned);
  const rows = (await db.prepare(`SELECT * FROM members WHERE ${statusCond}`).all()).results;

  const exact = rows.filter((m) => foldSearch(m.full_name) === qFold || (m.discord_username && normUsername(m.discord_username) === qUser));
  if (exact.length === 1) return { member: exact[0] };

  const like = rows.filter((m) => foldSearch(m.full_name).includes(qFold) || (m.discord_username && normUsername(m.discord_username).includes(qUser)));
  if (like.length === 1) return { member: like[0] };
  if (like.length > 1) return { error: `Birden fazla şoför eşleşti (${like.map((x) => x.full_name).slice(0, 5).join(", ")}). Listeden seç.` };

  const allAny = (await db.prepare("SELECT full_name, status FROM members").all()).results;
  const inOther = allAny.find((m) => foldSearch(m.full_name) === qFold);
  if (inOther) return { error: inOther.status === "archived" ? "Bu şoför zaten arşivlenmiş." : "Bu şoför arşivli değil." };
  return { error: "Şoför bulunamadı." };
}

async function findRank(db, input) {
  const q = String(input ?? "").trim();
  if (!q) return null;
  if (/^\d+$/.test(q)) return db.prepare("SELECT * FROM ranks WHERE id=? AND archived=0").bind(Number(q)).first();
  const qFold = foldSearch(q);
  const rows = (await db.prepare("SELECT * FROM ranks WHERE archived=0").all()).results;
  return rows.find((r) => foldSearch(r.name) === qFold) ?? null;
}

async function findCompany(db, input, archivedOnly = false) {
  const q = String(input ?? "").trim();
  if (!q) return null;
  const cond = archivedOnly ? "status='archived'" : "status!='archived'";
  if (/^\d+$/.test(q)) return db.prepare(`SELECT * FROM companies WHERE id=? AND ${cond}`).bind(Number(q)).first();
  const qFold = foldSearch(q);
  const qSlug = slugCode(q);
  const rows = (await db.prepare(`SELECT * FROM companies WHERE ${cond}`).all()).results;
  return rows.find((c) => foldSearch(c.name) === qFold || c.code === qSlug) ?? null;
}

// ---------------------------------------------------------------- Autocomplete
export async function handleAutocomplete(it, ctx) {
  const { db } = ctx;
  const cmdName = it.data?.name;
  const focused = it.data?.options?.find((o) => o.focused);
  if (!focused) return { type: 8, data: { choices: [] } };
  const qFold = foldSearch(focused.value ?? "");

  if (focused.name === "sofor") {
    const cond = cmdName === "sofor-aktiflestir" ? "status='archived'" : "status!='archived'";
    const rows = (await db.prepare(`SELECT id, full_name, discord_username FROM members WHERE ${cond} ORDER BY full_name`).all()).results
      .filter((m) => !qFold || foldSearch(m.full_name).includes(qFold) || foldSearch(m.discord_username ?? "").includes(qFold))
      .slice(0, 25);
    return {
      type: 8,
      data: { choices: rows.map((m) => ({ name: `${m.full_name}${m.discord_username ? ` (@${m.discord_username})` : ""}`.slice(0, 100), value: String(m.id) })) },
    };
  }
  if (focused.name === "rutbe") {
    const rows = (await db.prepare("SELECT id, name, position FROM ranks WHERE archived=0 ORDER BY position, name").all()).results
      .filter((r) => !qFold || foldSearch(r.name).includes(qFold))
      .slice(0, 25);
    return { type: 8, data: { choices: rows.map((r) => ({ name: `${r.position}. ${r.name}`.slice(0, 100), value: String(r.id) })) } };
  }
  if (focused.name === "sirket") {
    const uid = (it.member?.user ?? it.user)?.id;
    let canPickAny = await isApprover(db, ctx.env, uid);
    if (!canPickAny && cmdName === "siparis-ac") {
      const m = await db.prepare("SELECT 1 FROM members m JOIN ranks r ON r.id=m.rank_id WHERE m.discord_id=? AND m.status!='archived' AND lower(r.name) IN ('chief driver','head driver','warehouse manager','vice president','president','founder')").bind(String(uid)).first();
      canPickAny = !!m;
    }
    if (cmdName === "siparis-ac" && !canPickAny) {
      const own = await db.prepare("SELECT id, name FROM companies WHERE discord_channel_id=? AND status!='archived'")
        .bind(String(it.channel_id ?? "")).all();
      return { type: 8, data: { choices: own.results.map((c) => ({ name: c.name.slice(0, 100), value: String(c.id) })) } };
    }
    const cond = cmdName === "sirket-aktiflestir" ? "status='archived'" : "status!='archived'";
    const rows = (await db.prepare(`SELECT id, name, code FROM companies WHERE ${cond} ORDER BY name LIMIT 99`).all()).results
      .filter((c) => !qFold || foldSearch(c.name).includes(qFold) || c.code.includes(qFold))
      .slice(0, 25);
    return { type: 8, data: { choices: rows.map((c) => ({ name: c.name.slice(0, 100), value: String(c.id) })) } };
  }
  if (focused.name === "hedef") {
    const rows = (await db.prepare("SELECT id, name, code FROM companies WHERE status='active' ORDER BY name LIMIT 99").all()).results
      .filter((c) => !qFold || foldSearch(c.name).includes(qFold) || c.code.includes(qFold))
      .slice(0, 25);
    return {
      type: 8,
      data: { choices: rows.map((c) => ({ name: `🏢 ${c.name}`.slice(0, 100), value: String(c.id) })) },
    };
  }
  if (focused.name === "siparis") {
    const rows = (await db.prepare("SELECT id, company_name_snapshot, delivered_cartons, requested_cartons FROM orders WHERE status='active' ORDER BY id DESC LIMIT 99").all()).results
      .filter((o) => !qFold || foldSearch(o.company_name_snapshot).includes(qFold))
      .slice(0, 25);
    return {
      type: 8,
      data: { choices: rows.map((o) => ({ name: `#${o.id} ${o.company_name_snapshot} (${o.delivered_cartons}/${o.requested_cartons ?? "?"})`.slice(0, 100), value: String(o.id) })) },
    };
  }
  if (focused.name === "arac") {
    const rows = (await db.prepare("SELECT vehicle_code, display_name, capacity_cartons FROM vehicles WHERE active=1 ORDER BY capacity_cartons, display_name").all()).results
      .filter((v) => !qFold || foldSearch(v.display_name).includes(qFold) || v.vehicle_code.includes(qFold))
      .slice(0, 25);
    return {
      type: 8,
      data: { choices: rows.map((v) => ({ name: `${v.display_name} (${v.capacity_cartons} koli)`.slice(0, 100), value: v.vehicle_code })) },
    };
  }
  return { type: 8, data: { choices: [] } };
}

// ---------------------------------------------------------------- Komut işleyicileri
async function cmdYoneticiEkle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!isOwner(env, user.id)) return reply("Bu komutu yalnızca sunucu sahibi kullanabilir.");
  const targetId = String(opt(it, "kullanici") ?? "");
  if (!targetId) return reply("Kullanıcı seçilmedi.");
  if (isOwner(env, targetId)) return reply("Zaten sunucu sahibisin.");
  const exists = await db.prepare("SELECT 1 FROM managers WHERE discord_id=?").bind(targetId).first();
  if (exists) return reply(`<@${targetId}> zaten yönetici.`);
  const count = await db.prepare("SELECT COUNT(*) AS n FROM managers").first();
  if (count.n >= MAX_MANAGERS) return reply(`En fazla ${MAX_MANAGERS} yönetici olabilir. Önce birini /yonetici-cikar ile kaldır.`);
  await db.prepare("INSERT INTO managers (discord_id, added_by, added_at) VALUES (?,?,?)").bind(targetId, String(user.id), now().toISOString()).run();
  await audit(db, now(), user.id, "manager_add", `user:${targetId}`, null);
  return reply(`<@${targetId}> yönetici olarak eklendi (${count.n + 1}/${MAX_MANAGERS}) ✅`);
}

async function cmdYoneticiCikar(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!isOwner(env, user.id)) return reply("Bu komutu yalnızca sunucu sahibi kullanabilir.");
  const targetId = String(opt(it, "kullanici") ?? "");
  const r = await db.prepare("DELETE FROM managers WHERE discord_id=?").bind(targetId).run();
  if (r.meta.changes === 0) return reply(`<@${targetId}> yönetici listesinde değil.`);
  await audit(db, now(), user.id, "manager_remove", `user:${targetId}`, null);
  return reply(`<@${targetId}> yönetici listesinden çıkarıldı ✅`);
}

async function cmdYoneticiler(it, user, ctx) {
  const { db, env } = ctx;
  if (!isOwner(env, user.id)) return reply("Bu komutu yalnızca sunucu sahibi kullanabilir.");
  const rows = (await db.prepare("SELECT discord_id, added_at FROM managers ORDER BY added_at").all()).results;
  const list = rows.length ? rows.map((r, i) => `${i + 1}. <@${r.discord_id}>`).join("\n") : "Henüz ek yönetici atanmamış.";
  return replyEmbed({
    title: "Sistem Yetkilileri",
    color: 0x3498db,
    fields: [
      { name: "Sahip (Tam Yetki)", value: `<@${env.OWNER_DISCORD_ID}>` },
      { name: `Yönetim Yetkilileri (${rows.length}/${MAX_MANAGERS})`, value: list },
    ],
  }, true);
}

async function cmdSoforEkle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const fn = validateFullName(opt(it, "ad_soyad"));
  if (!fn.ok) return reply(fn.error);

  const targetUid = opt(it, "kullanici") ? String(opt(it, "kullanici")) : null;
  const resolvedUser = targetUid ? it.data?.resolved?.users?.[targetUid] : null;
  const rawUsername = resolvedUser?.username ?? opt(it, "kullanici_adi");
  const username = rawUsername ? normUsername(rawUsername) : null;
  if (!targetUid && !username) return reply("Discord kullanıcısı seç veya kullanıcı adı yaz.");
  if (username && !/^[a-z0-9_.]{2,32}$/.test(username)) return reply("Discord kullanıcı adı geçersiz.");

  const rankInput = opt(it, "rutbe");
  let rank = rankInput ? await findRank(db, rankInput) : await db.prepare("SELECT * FROM ranks WHERE name='Driver' AND archived=0").first();
  if (rankInput && !rank) return reply("Seçilen rütbe bulunamadı.");

  if (targetUid) {
    const dupId = await db.prepare("SELECT full_name FROM members WHERE discord_id=?").bind(targetUid).first();
    if (dupId) return reply(`Bu Discord hesabı zaten **${dupId.full_name}** adına kayıtlı.`);
  }
  if (username) {
    const dupUser = await db.prepare("SELECT full_name FROM members WHERE lower(discord_username)=?").bind(username).first();
    if (dupUser) return reply(`@${username} kullanıcı adı zaten **${dupUser.full_name}** adına kayıtlı.`);
  }

  const iso = now().toISOString();
  const status = targetUid ? "active" : "roster";
  const r = await db.prepare("INSERT INTO members (full_name, discord_username, discord_id, rank_id, status, counter_baseline, created_at, activated_at) VALUES (?,?,?,?,?,0,?,?)")
    .bind(fn.value, username, targetUid, rank?.id ?? null, status, iso, targetUid ? iso : null).run();
  await audit(db, now(), user.id, "member_add", `member:${r.meta.last_row_id}`, { full_name: fn.value, username, targetUid, rank: rank?.name });
  return reply(`**${fn.value}** kadroya eklendi ✅ (Rütbe: ${rank?.name ?? "-"})`);
}

async function cmdSoforDuzenle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const found = await findMember(db, opt(it, "sofor"), false);
  if (found.error) return reply(found.error);
  const m = found.member;

  const yeniAdRaw = opt(it, "yeni_ad");
  const targetUid = opt(it, "kullanici") ? String(opt(it, "kullanici")) : null;
  const resolvedUser = targetUid ? it.data?.resolved?.users?.[targetUid] : null;
  const rawUname = resolvedUser?.username ?? opt(it, "kullanici_adi");

  if (!yeniAdRaw && !targetUid && !rawUname)
    return reply("En az bir değişiklik alanı girmelisin (yeni_ad, kullanici veya kullanici_adi).");

  let newName = m.full_name;
  if (yeniAdRaw) {
    const fn = validateFullName(yeniAdRaw);
    if (!fn.ok) return reply(fn.error);
    newName = fn.value;
  }
  const newDiscordId = targetUid ?? m.discord_id;
  const newUsername = rawUname ? normUsername(rawUname) : m.discord_username;
  if (rawUname && !/^[a-z0-9_.]{2,32}$/.test(newUsername)) return reply("Discord kullanıcı adı geçersiz.");

  if (targetUid && targetUid !== m.discord_id) {
    const dup = await db.prepare("SELECT full_name FROM members WHERE discord_id=? AND id!=?").bind(targetUid, m.id).first();
    if (dup) return reply(`Bu Discord hesabı zaten **${dup.full_name}** adına kayıtlı.`);
  }
  if (newUsername && newUsername !== m.discord_username) {
    const dupU = await db.prepare("SELECT full_name FROM members WHERE lower(discord_username)=? AND id!=?").bind(newUsername, m.id).first();
    if (dupU) return reply(`@${newUsername} zaten **${dupU.full_name}** adına kayıtlı.`);
  }

  const newStatus = m.status === "roster" && newDiscordId ? "active" : m.status;
  const iso = now().toISOString();
  await db.prepare("UPDATE members SET full_name=?, discord_id=?, discord_username=?, status=?, activated_at=COALESCE(activated_at, ?) WHERE id=?")
    .bind(newName, newDiscordId, newUsername, newStatus, newDiscordId ? iso : null, m.id).run();
  await audit(db, now(), user.id, "member_edit", `member:${m.id}`, {
    old: { full_name: m.full_name, discord_id: m.discord_id, discord_username: m.discord_username },
    new: { full_name: newName, discord_id: newDiscordId, discord_username: newUsername },
  });
  return reply(`**${newName}** bilgileri güncellendi ✅`);
}

async function cmdSoforRutbe(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const found = await findMember(db, opt(it, "sofor"), false);
  if (found.error) return reply(found.error);
  const rank = await findRank(db, opt(it, "rutbe"));
  if (!rank) return reply("Rütbe bulunamadı.");
  await db.prepare("UPDATE members SET rank_id=? WHERE id=?").bind(rank.id, found.member.id).run();
  await audit(db, now(), user.id, "member_rank", `member:${found.member.id}`, { old_rank_id: found.member.rank_id, new_rank_id: rank.id, rank_name: rank.name });
  return reply(`**${found.member.full_name}** rütbesi **${rank.name}** olarak güncellendi ✅`);
}

async function cmdSoforArsivle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const found = await findMember(db, opt(it, "sofor"), false);
  if (found.error) return reply(found.error);
  const reason = String(opt(it, "sebep") ?? "").trim().slice(0, 200) || null;
  const iso = now().toISOString();
  await db.prepare("UPDATE members SET status='archived', archived_at=?, archive_reason=? WHERE id=?").bind(iso, reason, found.member.id).run();
  await db.prepare("UPDATE devices SET revoked_at=? WHERE member_id=? AND revoked_at IS NULL").bind(iso, found.member.id).run();
  await audit(db, now(), user.id, "member_archive", `member:${found.member.id}`, { reason });
  return reply(`**${found.member.full_name}** arşivlendi ✅ (Geçmiş teslimat kayıtları korundu.)`);
}

async function cmdSoforAktiflestir(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const found = await findMember(db, opt(it, "sofor"), true);
  if (found.error) return reply(found.error);
  const m = found.member;
  const newStatus = m.discord_id ? "active" : "roster";
  await db.prepare("UPDATE members SET status=?, archived_at=NULL, archive_reason=NULL WHERE id=?").bind(newStatus, m.id).run();
  await audit(db, now(), user.id, "member_unarchive", `member:${m.id}`, { status: newStatus });

  let roleNote = "";
  const guildId = it.guild_id ?? env.GUILD_ID;
  if (m.discord_id && guildId && rest) {
    try {
      const rank = m.rank_id ? await db.prepare("SELECT name FROM ranks WHERE id=?").bind(m.rank_id).first() : null;
      const targetNames = [rank?.name?.trim().toLowerCase(), "driver"].filter(Boolean);
      const guildRoles = await rest("GET", `/guilds/${guildId}/roles`);
      if (Array.isArray(guildRoles)) {
        let role = null;
        for (const tn of targetNames) {
          role = guildRoles.find((r) => String(r.name ?? "").trim().toLowerCase() === tn);
          if (role) break;
        }
        if (role) {
          await rest("PUT", `/guilds/${guildId}/members/${m.discord_id}/roles/${role.id}`);
          roleNote = ` Discord'da **${role.name}** rolü verildi.`;
        }
      }
    } catch {
      roleNote = " (Not: Discord rolü verilemedi — kişi sunucuda olmayabilir veya bot rolü aşağıda.)";
    }
  }
  return reply(`**${m.full_name}** tekrar kadroya alındı ✅${roleNote}`);
}

async function cmdCihazIptal(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const found = await findMember(db, opt(it, "sofor"), false);
  if (found.error) return reply(found.error);
  const res = await db.prepare("UPDATE devices SET revoked_at=? WHERE member_id=? AND revoked_at IS NULL")
    .bind(now().toISOString(), found.member.id).run();
  await audit(db, now(), user.id, "device_revoke", `member:${found.member.id}`, { revoked_count: res.meta.changes });
  if (res.meta.changes === 0) return reply(`**${found.member.full_name}** için aktif cihaz anahtarı bulunamadı.`);
  return reply(`**${found.member.full_name}** için ${res.meta.changes} aktif cihaz anahtarı iptal edildi ✅`);
}

async function cmdSoforler(it, user, ctx) {
  const { db, env } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu komutu yalnızca şirket yöneticileri kullanabilir.");
  const filter = opt(it, "durum") ?? "active_all";
  const where = filter === "active" ? "m.status='active'" : filter === "archived" ? "m.status='archived'" : "m.status!='archived'";
  const rows = (await db.prepare(`SELECT m.full_name, m.discord_username, m.discord_id, m.status, r.name AS rank_name FROM members m LEFT JOIN ranks r ON r.id=m.rank_id WHERE ${where} ORDER BY COALESCE(r.position,999), m.full_name`).all()).results;
  const badge = { active: "🟢", roster: "🟡", archived: "📦" };
  const lines = rows.map((m, i) => {
    const who = m.discord_id ? `<@${m.discord_id}>` : m.discord_username ? `@${m.discord_username}` : "-";
    return `${i + 1}. ${badge[m.status] ?? ""} **${m.full_name}** • ${m.rank_name ?? "Rütbesiz"} • ${who}`;
  });
  const plainLines = rows.map((m, i) => `${i + 1}. ${m.full_name} | ${m.rank_name ?? "Rütbesiz"} | ${m.discord_username ? "@" + m.discord_username : m.discord_id ?? "-"} | ${m.status}`);
  return smartListResponse({
    title: `Velvet Logistics Kadrosu (${rows.length})`,
    color: 0x2b7de9,
    footer: "🟢 Uygulama onaylı • 🟡 Kayıt bekliyor • 📦 Arşiv",
    lines,
    plainLines,
    emptyText: "Bu listede şoför bulunmuyor.",
    filename: "velvet-soforler.txt",
  });
}

async function cmdRutbeEkle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const name = String(opt(it, "ad") ?? "").trim().replace(/\s+/g, " ");
  const pos = opt(it, "sira");
  if (name.length < 2 || name.length > 40) return reply("Rütbe adı 2-40 karakter olmalı.");
  if (!Number.isInteger(pos) || pos < 1 || pos > 99) return reply("Sıra 1-99 arası tam sayı olmalı.");

  const existing = await db.prepare("SELECT * FROM ranks WHERE lower(name)=lower(?)").bind(name).first();
  if (existing && existing.archived === 0) return reply(`**${existing.name}** rütbesi zaten mevcut.`);
  if (existing && existing.archived === 1) {
    await db.prepare("UPDATE ranks SET name=?, position=?, archived=0 WHERE id=?").bind(name, pos, existing.id).run();
  } else {
    await db.prepare("INSERT INTO ranks (name, position, archived) VALUES (?,?,0)").bind(name, pos).run();
  }
  await audit(db, now(), user.id, "rank_add", name, { position: pos });
  return reply(`**${name}** rütbesi (${pos}. sıra) eklendi ✅`);
}

async function cmdRutbeSil(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const rank = await findRank(db, opt(it, "rutbe"));
  if (!rank) return reply("Rütbe bulunamadı.");
  const activeUsing = await db.prepare("SELECT COUNT(*) AS n FROM members WHERE rank_id=? AND status!='archived'").bind(rank.id).first();
  if (activeUsing.n > 0) return reply(`Bu rütbede şu an ${activeUsing.n} personel bulunuyor. Önce /sofor-rutbe ile onların rütbesini değiştir.`);
  const anyUsing = await db.prepare("SELECT COUNT(*) AS n FROM members WHERE rank_id=?").bind(rank.id).first();
  if (anyUsing.n > 0) await db.prepare("UPDATE ranks SET archived=1 WHERE id=?").bind(rank.id).run();
  else await db.prepare("DELETE FROM ranks WHERE id=?").bind(rank.id).run();
  await audit(db, now(), user.id, "rank_remove", rank.name, null);
  return reply(`**${rank.name}** rütbesi kaldırıldı ✅`);
}

async function cmdAraclar(it, user, ctx) {
  const rows = (await ctx.db.prepare("SELECT display_name, capacity_cartons FROM vehicles WHERE active=1 ORDER BY capacity_cartons ASC, display_name ASC").all()).results;
  const desc = rows.map((v) => `• **${v.display_name}** — Maks. kapasite: **${v.capacity_cartons} koli**`).join("\n");
  return replyEmbed({
    title: "Velvet Logistics Araç Kataloğu",
    description: desc || "Araç tanımlı değil.",
    color: 0xe67e22,
  });
}

async function cmdAracEkle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const name = String(opt(it, "ad") ?? "").trim().replace(/\s+/g, " ");
  const capacity = opt(it, "kapasite");
  const code = slugCode(name);
  if (name.length < 2 || name.length > 40 || !code) return reply("Geçerli bir araç adı yaz (2-40 karakter).");
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) return reply("Kapasite 1 ile 500 arasında tam sayı olmalı.");

  const existing = await db.prepare("SELECT * FROM vehicles WHERE vehicle_code=? OR lower(display_name)=lower(?)").bind(code, name).first();
  if (existing && existing.active === 1) return reply(`**${existing.display_name}** zaten aktif araç listesinde.`);
  if (existing && existing.active === 0) {
    await db.prepare("UPDATE vehicles SET display_name=?, capacity_cartons=?, min_deliveries=0, active=1 WHERE vehicle_code=?")
      .bind(name, capacity, existing.vehicle_code).run();
  } else {
    await db.prepare("INSERT INTO vehicles (vehicle_code, display_name, capacity_cartons, min_deliveries, active) VALUES (?,?,?,0,1)")
      .bind(code, name, capacity).run();
  }
  await audit(db, now(), user.id, "vehicle_add", code, { name, capacity });
  return reply(`**${name}** eklendi ✅ (Kapasite: ${capacity} koli)`);
}

async function cmdAracKaldir(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const q = String(opt(it, "arac") ?? "").trim();
  const v = await db.prepare("SELECT * FROM vehicles WHERE active=1 AND (vehicle_code=? OR lower(display_name)=lower(?))").bind(q, q).first();
  if (!v) return reply("Aktif araç bulunamadı.");
  await db.prepare("UPDATE vehicles SET active=0 WHERE vehicle_code=?").bind(v.vehicle_code).run();
  await audit(db, now(), user.id, "vehicle_disable", v.vehicle_code, { name: v.display_name });
  return reply(`**${v.display_name}** aktif araç listesinden kaldırıldı ✅ (Geçmiş teslimat kayıtları korundu.)`);
}

async function cmdSirketEkle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const name = String(opt(it, "ad") ?? "").trim().replace(/\s+/g, " ");
  const channelId = String(opt(it, "kanal") ?? "");
  const partnerUserId = opt(it, "ortak_kullanici") ? String(opt(it, "ortak_kullanici")) : null;
  const partnerRoleId = opt(it, "ortak_rolu") ? String(opt(it, "ortak_rolu")) : null;
  const ownerName = String(opt(it, "isletme_sahibi") ?? "").trim().slice(0, 60) || null;
  const commType = opt(it, "komisyon_turu") ?? "percent";
  const commVal = opt(it, "komisyon") ?? 0;
  const code = slugCode(name);
  if (name.length < 2 || name.length > 60 || !code) return reply("Geçerli bir iş ortağı adı yaz (2-60 karakter).");
  if (!channelId) return reply("Kanal seçilmedi.");
  if (typeof commVal !== "number" || commVal < 0 || commVal > 1_000_000) return reply("Komisyon geçersiz.");

  const dupName = await db.prepare("SELECT id, name FROM companies WHERE code=? OR lower(name)=lower(?)").bind(code, name).first();
  if (dupName) return reply(`**${dupName.name}** zaten kayıtlı (güncellemek için /sirket-duzenle kullan).`);
  const dupChan = await db.prepare("SELECT name FROM companies WHERE discord_channel_id=?").bind(channelId).first();
  if (dupChan) return reply(`<#${channelId}> kanalı zaten **${dupChan.name}** firmasına bağlı.`);

  const ins = await db.prepare("INSERT INTO companies (code, name, discord_channel_id, partner_role_id, owner_name, commission_type, commission_value, status, created_by, created_at) VALUES (?,?,?,?,?,?,?,'active',?,?)")
    .bind(code, name, channelId, partnerRoleId, ownerName, commType, commVal, String(user.id), now().toISOString()).run();
  if (partnerUserId) {
    await setSetting(db, now(), `company_partner_user:${ins.meta.last_row_id}`, partnerUserId);
  }
  await audit(db, now(), user.id, "company_add", code, { name, channel_id: channelId, partnerUserId, partnerRoleId, ownerName, commType, commVal });
  const commTxt = commType === "per_carton" ? `$${commVal}/koli` : `%${commVal}`;
  return reply(`**${name}** iş ortağı olarak eklendi (<#${channelId}> • Komisyon: ${commTxt}) ✅`);
}

async function cmdSirketDuzenle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const comp = await findCompany(db, opt(it, "sirket"), false);
  if (!comp) return reply("İş ortağı bulunamadı.");

  const newNameRaw = opt(it, "yeni_ad");
  const newChannel = opt(it, "kanal") ? String(opt(it, "kanal")) : null;
  const newPartnerUser = opt(it, "ortak_kullanici") ? String(opt(it, "ortak_kullanici")) : null;
  const newPartnerRole = opt(it, "ortak_rolu") ? String(opt(it, "ortak_rolu")) : null;
  const newOwner = opt(it, "isletme_sahibi");
  const newCommType = opt(it, "komisyon_turu");
  const newCommVal = opt(it, "komisyon");

  if (!newNameRaw && !newChannel && !newPartnerUser && !newPartnerRole && newOwner === undefined && !newCommType && newCommVal === undefined)
    return reply("Güncellemek için en az bir alan seç.");

  const name = newNameRaw ? String(newNameRaw).trim().replace(/\s+/g, " ") : comp.name;
  const code = newNameRaw ? slugCode(name) : comp.code;
  const channelId = newChannel ?? comp.discord_channel_id;
  const partnerRoleId = newPartnerRole ?? comp.partner_role_id;
  const ownerName = newOwner !== undefined ? (String(newOwner).trim().slice(0, 60) || null) : comp.owner_name;
  const commType = newCommType ?? comp.commission_type ?? "percent";
  const commVal = newCommVal !== undefined ? newCommVal : (comp.commission_value ?? 0);

  if (newNameRaw && (name.length < 2 || name.length > 60 || !code)) return reply("Geçerli bir firma adı yaz.");
  if (typeof commVal !== "number" || commVal < 0 || commVal > 1_000_000) return reply("Komisyon geçersiz.");
  if (newChannel && newChannel !== comp.discord_channel_id) {
    const dupChan = await db.prepare("SELECT name FROM companies WHERE discord_channel_id=? AND id!=?").bind(newChannel, comp.id).first();
    if (dupChan) return reply(`<#${newChannel}> kanalı zaten **${dupChan.name}** firmasına bağlı.`);
  }

  await db.prepare("UPDATE companies SET code=?, name=?, discord_channel_id=?, partner_role_id=?, owner_name=?, commission_type=?, commission_value=? WHERE id=?")
    .bind(code, name, channelId, partnerRoleId, ownerName, commType, commVal, comp.id).run();
  if (newPartnerUser) {
    await setSetting(db, now(), `company_partner_user:${comp.id}`, newPartnerUser);
  }
  await audit(db, now(), user.id, "company_edit", code, { name, channelId, newPartnerUser, partnerRoleId, ownerName, commType, commVal });
  const commTxt = commType === "per_carton" ? `$${commVal}/koli` : `%${commVal}`;
  return reply(`**${name}** güncellendi ✅ (Sahip: ${ownerName ?? "-"} • Komisyon: ${commTxt})`);
}

async function cmdSirketArsivle(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const comp = await findCompany(db, opt(it, "sirket"), false);
  if (!comp) return reply("İş ortağı bulunamadı.");
  await db.prepare("UPDATE companies SET status='archived', completed_at=? WHERE id=?").bind(now().toISOString(), comp.id).run();
  await audit(db, now(), user.id, "company_archive", comp.code, { name: comp.name });
  return reply(`**${comp.name}** arşivlendi ✅ (Uygulama listesinden kaldırıldı; geçmiş teslimatlar korundu.)`);
}

async function cmdSirketAktiflestir(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const comp = await findCompany(db, opt(it, "sirket"), true);
  if (!comp) return reply("Arşivlenmiş iş ortağı bulunamadı.");
  await db.prepare("UPDATE companies SET status='active', completed_at=NULL WHERE id=?").bind(comp.id).run();
  await audit(db, now(), user.id, "company_activate", comp.code, { name: comp.name });
  return reply(`**${comp.name}** tekrar aktif iş ortağı yapıldı ✅`);
}

async function cmdSirketler(it, user, ctx) {
  const rows = (await ctx.db.prepare("SELECT name, discord_channel_id, owner_name, commission_type, commission_value FROM companies WHERE status='active' ORDER BY name ASC LIMIT 99").all()).results;
  const lines = rows.map((c, i) => {
    const comm = c.commission_value ? (c.commission_type === "per_carton" ? ` • $${c.commission_value}/koli` : ` • %${c.commission_value}`) : "";
    const owner = c.owner_name ? ` (${c.owner_name})` : "";
    return `${i + 1}. 🟢 **${c.name}**${owner} → ${c.discord_channel_id ? `<#${c.discord_channel_id}>` : "-"}${comm}`;
  });
  const plainLines = rows.map((c, i) => {
    const comm = c.commission_value ? (c.commission_type === "per_carton" ? `$${c.commission_value}/koli` : `%${c.commission_value}`) : "-";
    return `${i + 1}. ${c.name} | Sahip: ${c.owner_name ?? "-"} | Komisyon: ${comm}`;
  });
  return smartListResponse({
    title: `Anlaşmalı İş Ortakları (${rows.length})`,
    color: 0x2ecc71,
    lines,
    plainLines,
    emptyText: "Henüz eklenmemiş (/sirket-ekle ile ekle).",
    filename: "velvet-sirketler.txt",
  });
}

async function cmdKategoriAyarla(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!isOwner(env, user.id)) return reply("Bu komutu yalnızca sunucu sahibi kullanabilir.");
  const amac = opt(it, "amac");
  const catId = String(opt(it, "kategori") ?? "");
  const keyByPurpose = { aktif_kategori: "active_category_id", tamamlanan_kategori: "completed_category_id" };
  const key = keyByPurpose[amac];
  if (!key || !catId) return reply("Geçersiz kategori seçimi.");
  await setSetting(db, now(), key, catId);
  await audit(db, now(), user.id, "setting_category", key, { category_id: catId });
  return reply(`<#${catId}> kategorisi ayarlandı ✅`);
}

export async function handleAdminCommand(it, user, ctx) {
  switch (it.data?.name) {
    case "yonetici-ekle": return cmdYoneticiEkle(it, user, ctx);
    case "yonetici-cikar": return cmdYoneticiCikar(it, user, ctx);
    case "yoneticiler": return cmdYoneticiler(it, user, ctx);
    case "sofor-ekle": return cmdSoforEkle(it, user, ctx);
    case "sofor-duzenle": return cmdSoforDuzenle(it, user, ctx);
    case "sofor-rutbe": return cmdSoforRutbe(it, user, ctx);
    case "sofor-arsivle": return cmdSoforArsivle(it, user, ctx);
    case "sofor-aktiflestir": return cmdSoforAktiflestir(it, user, ctx);
    case "cihaz-iptal": return cmdCihazIptal(it, user, ctx);
    case "soforler": return cmdSoforler(it, user, ctx);
    case "rutbe-ekle": return cmdRutbeEkle(it, user, ctx);
    case "rutbe-sil": return cmdRutbeSil(it, user, ctx);
    case "araclar": return cmdAraclar(it, user, ctx);
    case "arac-ekle": return cmdAracEkle(it, user, ctx);
    case "arac-kaldir": return cmdAracKaldir(it, user, ctx);
    case "sirket-ekle": return cmdSirketEkle(it, user, ctx);
    case "sirket-duzenle": return cmdSirketDuzenle(it, user, ctx);
    case "sirket-arsivle": return cmdSirketArsivle(it, user, ctx);
    case "sirket-aktiflestir": return cmdSirketAktiflestir(it, user, ctx);
    case "sirketler": return cmdSirketler(it, user, ctx);
    case "kategori-ayarla": return cmdKategoriAyarla(it, user, ctx);
    default: return null;
  }
}
