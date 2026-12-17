// Canlı sevkiyat panosu, ek kanalsız sipariş takibi ve haftalık /hesap tahsilat defteri.
const TR_OFFSET_MS = 3 * 3600 * 1000;
const pad2 = (n) => String(n).padStart(2, "0");
const toTr = (isoOrDate) => new Date((isoOrDate instanceof Date ? isoOrDate.getTime() : Date.parse(isoOrDate)) + TR_OFFSET_MS);

function fmtTrDateTime(iso) {
  if (!iso) return "-";
  const d = toTr(iso);
  return `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

export const ORDER_COMMANDS = [
  {
    name: "sevkiyat-ac", type: 1, description: "İş ortağı için aktif sevkiyat başlat (Canlı Panoya ekler)",
    options: [
      { type: 3, name: "sirket", description: "İş ortağı seç (kendi kanalında boş bırakılabilir)", required: false, autocomplete: true },
      { type: 4, name: "miktar", description: "Temsili sipariş koli sayısı (isteğe bağlı)", required: false },
      { type: 3, name: "isletme_sahibi", description: "İşletme sahibi adı (isteğe bağlı)", required: false },
      {
        type: 3, name: "komisyon_turu", description: "Komisyon türü (isteğe bağlı)", required: false,
        choices: [{ name: "Yüzde ($500 üzerinden %)", value: "percent" }, { name: "Koli Başı Sabit ($)", value: "per_carton" }],
      },
      { type: 10, name: "komisyon", description: "Komisyon değeri (isteğe bağlı)", required: false },
    ],
  },
  {
    name: "sevkiyat-tamamla", type: 1, description: "(Yönetim) Aktif sevkiyatı kapat (Panodan kaldırır, /hesap defteri açık kalır)",
    options: [{ type: 3, name: "sevkiyat", description: "Kapatılacak aktif sevkiyat", required: true, autocomplete: true }],
  },
  {
    name: "sevkiyat-iptal", type: 1, description: "(Yönetim) Açık sevkiyatı iptal et (Panodan kaldırır)",
    options: [{ type: 3, name: "sevkiyat", description: "İptal edilecek sevkiyat", required: true, autocomplete: true }],
  },
  { name: "sevkiyatlar", type: 1, description: "(Yönetim) Açık aktif sevkiyatları listele" },
  {
    name: "hesap", type: 1, description: "(Yönetim) Haftalık tahsilat defteri — firmalardan alınacak koli ve komisyon",
    options: [{ type: 3, name: "sirket", description: "Tek bir firma seç (boş bırakılırsa tüm borçlular)", required: false, autocomplete: true }],
  },
  { name: "pano-yenile", type: 1, description: "(Yönetim) #teslimat-bildir kanalındaki Canlı Sevkiyat Panosunu yenile" },
];

const reply = (content) => ({ type: 4, data: { content, flags: 64 } });
const replyEmbed = (embed) => ({ type: 4, data: { embeds: [embed], flags: 0, allowed_mentions: { parse: [] } } });
const opt = (it, name) => it.data?.options?.find((o) => o.name === name)?.value;
const isOwner = (env, id) => String(id) === String(env.OWNER_DISCORD_ID);

async function isApprover(db, env, id) {
  if (isOwner(env, id)) return true;
  return !!(await db.prepare("SELECT 1 AS x FROM managers WHERE discord_id=?").bind(String(id)).first());
}

const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value ?? null;
async function setSetting(db, now, key, value) {
  await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(key, value, now.toISOString()).run();
}

async function audit(db, now, actor, action, target, details) {
  await db.prepare("INSERT INTO audit_log (ts, actor, action, target, details) VALUES (?,?,?,?,?)")
    .bind(now.toISOString(), String(actor), action, target ?? null, details ? JSON.stringify(details) : null).run();
}

export function calcOrderFinancials(cartons, commType, commVal) {
  const c = Math.max(0, Number(cartons) || 0);
  const v = Math.max(0, Number(commVal) || 0);
  const baseTotal = c * 500;
  const totalFee = commType === "per_carton" ? Math.round(c * v) : Math.round(baseTotal * (v / 100));
  const commLabel = commType === "per_carton" ? `$${v} / koli` : `%${v} ($500 üzerinden)`;
  return { baseTotal, totalFee, commLabel };
}

export async function renderLiveBoardPayload(db) {
  const active = (await db.prepare("SELECT * FROM orders WHERE status='active' ORDER BY id ASC").all()).results;
  const lines = active.length
    ? active.map((o) => {
        const prog = o.requested_cartons ? `${o.delivered_cartons} / ${o.requested_cartons} koli (Temsili)` : `${o.delivered_cartons} koli (Açık sipariş)`;
        return `🟢 **${o.company_name_snapshot}** — Teslim edilen: **${prog}**`;
      }).join("\n")
    : "⚪ Şu an açık iş ortağı siparişi bulunmuyor. **Serbest Piyasa** teslimat yapabilirsiniz.";

  return {
    embeds: [{
      title: "🚚 Velvet Logistics — Canlı Sevkiyat Panosu",
      description: `${lines}\n\n📱 **ELD Tableti Kullananlar:** Uygulamadan aracını ve firmayı seçip **Turu Başlat**'a bas.\n📝 **Program Kullanmayanlar:** Aşağıdaki **Teslimat Bildir** butonuna bas.`,
      color: active.length ? 0x2ecc71 : 0x64748b,
      footer: { text: "Ekstra kanala gitmene gerek yok • Tüm işlemler bu panodan takip edilir." },
    }],
    components: [{
      type: 1,
      components: [
        { type: 2, style: 3, label: "📦 Teslimat Bildir", custom_id: "board:report" },
        { type: 2, style: 2, label: "❓ Nasıl Çalışır?", custom_id: "board:help" },
      ],
    }],
    allowed_mentions: { parse: [] },
  };
}

export async function refreshLiveBoard(db, rest, now = new Date()) {
  if (!rest) return null;
  const chanId = await getSetting(db, "board_channel_id");
  if (!chanId) return null;
  const msgId = await getSetting(db, "board_message_id");
  const payload = await renderLiveBoardPayload(db);

  if (msgId) {
    try {
      await rest("PATCH", `/channels/${chanId}/messages/${msgId}`, payload);
      return msgId;
    } catch { }
  }
  try {
    const posted = await rest("POST", `/channels/${chanId}/messages`, payload);
    if (posted?.id) await setSetting(db, now, "board_message_id", String(posted.id));
    return posted?.id ?? null;
  } catch {
    return null;
  }
}

async function cmdSevkiyatAc(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  const approver = await isApprover(db, env, user.id);
  const q = String(opt(it, "sirket") ?? "").trim();
  const chanComp = await db.prepare("SELECT * FROM companies WHERE discord_channel_id=? AND status!='archived'").bind(String(it.channel_id ?? "")).first();

  let comp = null;
  if (!approver) {
    if (!chanComp) return reply("Bu komutu yalnızca kendi iş ortağı kanalının içinden kullanabilirsin.");
    if (q) {
      const picked = /^\d+$/.test(q)
        ? await db.prepare("SELECT * FROM companies WHERE id=? AND status!='archived'").bind(Number(q)).first()
        : await db.prepare("SELECT * FROM companies WHERE status!='archived' AND lower(name)=lower(?)").bind(q).first();
      if (!picked || picked.id !== chanComp.id) return reply(`Bu kanaldan yalnızca **${chanComp.name}** adına sevkiyat açabilirsin.`);
    }
    comp = chanComp;
  } else if (q) {
    comp = /^\d+$/.test(q)
      ? await db.prepare("SELECT * FROM companies WHERE id=? AND status!='archived'").bind(Number(q)).first()
      : await db.prepare("SELECT * FROM companies WHERE status!='archived' AND lower(name)=lower(?)").bind(q).first();
  } else {
    comp = chanComp;
  }
  if (!comp) return reply("İş ortağı bulunamadı.");

  const existing = await db.prepare("SELECT id FROM orders WHERE company_id=? AND status='active'").bind(comp.id).first();
  if (existing) return reply(`**${comp.name}** için zaten açık bir sevkiyat bulunuyor.`);

  const miktar = opt(it, "miktar");
  if (miktar !== undefined && (!Number.isInteger(miktar) || miktar < 1 || miktar > 1_000_000))
    return reply("Miktar 1 ile 1.000.000 arasında tam sayı olmalı.");

  const ownerName = approver
    ? (String(opt(it, "isletme_sahibi") ?? comp.owner_name ?? "").trim() || null)
    : (comp.owner_name ?? null);
  const commType = approver ? (opt(it, "komisyon_turu") ?? comp.commission_type ?? "percent") : (comp.commission_type ?? "percent");
  const commVal = approver ? (opt(it, "komisyon") ?? comp.commission_value ?? 0) : (comp.commission_value ?? 0);
  if (typeof commVal !== "number" || commVal < 0 || commVal > 1_000_000) return reply("Komisyon değeri geçersiz.");

  const curNow = now();
  const ins = await db.prepare(`
    INSERT INTO orders (company_id, company_name_snapshot, owner_name_snapshot, commission_type, commission_value, requested_cartons, delivered_cartons, discord_channel_id, status, payment_status, started_at, created_by)
    VALUES (?,?,?,?,?,?,0,?,'active','pending',?,?)
  `).bind(comp.id, comp.name, ownerName, commType, commVal, miktar ?? null, comp.discord_channel_id ?? null, curNow.toISOString(), String(user.id)).run();
  const orderId = ins.meta.last_row_id;

  await refreshLiveBoard(db, rest, curNow);

  const boardChan = await getSetting(db, "board_channel_id");
  const guildId = it.guild_id ?? env.GUILD_ID;
  if (boardChan && rest && guildId) {
    const roleIds = [];
    try {
      const guildRoles = await rest("GET", `/guilds/${guildId}/roles`);
      if (Array.isArray(guildRoles)) {
        for (const r of guildRoles) {
          const rn = String(r.name ?? "").trim().toLowerCase();
          if (rn === "driver" || rn === "chief driver") roleIds.push(String(r.id));
        }
      }
    } catch { }
    const mention = roleIds.length ? `${roleIds.map((id) => `<@&${id}>`).join(" ")} ` : "";
    const qtyNote = miktar ? ` (Hedef: ${miktar} koli)` : "";
    try {
      await rest("POST", `/channels/${boardChan}/messages`, {
        content: `${mention}🚚 **${comp.name}** için yeni aktif sevkiyat açıldı!${qtyNote}`,
        allowed_mentions: { roles: roleIds },
      });
    } catch { }
  }

  if (!approver && rest) {
    const shipChan = await getSetting(db, "shipment_log_channel_id");
    if (shipChan) {
      try {
        await rest("POST", `/channels/${shipChan}/messages`, {
          content: `📢 **${comp.name}** kendi kanalından yeni aktif sevkiyat başlattı (<@${user.id}>).`,
          allowed_mentions: { parse: [] },
        });
      } catch { }
    }
  }

  await audit(db, curNow, user.id, "order_open", `order:${orderId}`, { company: comp.name, miktar });
  return reply(`**${comp.name}** için aktif sevkiyat başlatıldı ve Canlı Panoya eklendi ✅`);
}

async function cmdSevkiyatTamamla(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");

  const q = String(opt(it, "sevkiyat") ?? "").trim();
  const order = /^\d+$/.test(q)
    ? await db.prepare("SELECT * FROM orders WHERE id=? AND status='active'").bind(Number(q)).first()
    : await db.prepare("SELECT * FROM orders WHERE status='active' AND lower(company_name_snapshot)=lower(?)").bind(q).first();
  if (!order) return reply("Aktif sevkiyat bulunamadı.");

  const curNow = now();
  await db.prepare("UPDATE orders SET status='completed', completed_at=? WHERE id=?").bind(curNow.toISOString(), order.id).run();
  await refreshLiveBoard(db, rest, curNow);

  const comp = await db.prepare("SELECT * FROM companies WHERE id=?").bind(order.company_id).first();
  if (comp?.discord_channel_id && rest) {
    try {
      await rest("POST", `/channels/${comp.discord_channel_id}/messages`, {
        embeds: [{
          title: `📦 Sevkiyat Dönemi Tamamlandı — ${order.company_name_snapshot}`,
          color: 0x3498db,
          description: `Bu sevkiyat dönemi kapatıldı. Dönem boyunca toplam **${order.delivered_cartons} koli** teslim edildi.\n*(Haftalık tahsilat hesabı yönetimde kayıt altındadır.)*`,
          footer: { text: `${fmtTrDateTime(order.started_at)} → ${fmtTrDateTime(curNow.toISOString())}` },
        }],
        allowed_mentions: { parse: [] },
      });
    } catch { }
  }

  await audit(db, curNow, user.id, "order_complete", `order:${order.id}`, { cartons: order.delivered_cartons });
  return reply(`**${order.company_name_snapshot}** sevkiyatı kapatıldı ve Canlı Panodan kaldırıldı ✅ (${order.delivered_cartons} koli • Ödeme hesabı /hesap üzerinde birikmeye devam eder.)`);
}

async function cmdSevkiyatIptal(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const q = String(opt(it, "sevkiyat") ?? "").trim();
  const order = /^\d+$/.test(q)
    ? await db.prepare("SELECT * FROM orders WHERE id=? AND status='active'").bind(Number(q)).first()
    : await db.prepare("SELECT * FROM orders WHERE status='active' AND lower(company_name_snapshot)=lower(?)").bind(q).first();
  if (!order) return reply("Aktif sevkiyat bulunamadı.");

  const curNow = now();
  await db.prepare("UPDATE orders SET status='canceled', completed_at=? WHERE id=?").bind(curNow.toISOString(), order.id).run();
  await refreshLiveBoard(db, rest, curNow);
  await audit(db, curNow, user.id, "order_cancel", `order:${order.id}`, null);
  return reply(`**${order.company_name_snapshot}** aktif sevkiyatı iptal edildi ve Canlı Panodan kaldırıldı ✅`);
}

async function cmdSevkiyatlar(it, user, ctx) {
  const { db, env } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const active = (await db.prepare("SELECT * FROM orders WHERE status='active' ORDER BY id DESC").all()).results;
  const activeText = active.length
    ? active.map((o) => `🟢 **${o.company_name_snapshot}** — ${o.delivered_cartons}/${o.requested_cartons ?? "?"} koli`).join("\n")
    : "Açık sevkiyat yok.";
  return replyEmbed({
    title: `Aktif Sevkiyatlar (${active.length})`,
    description: activeText,
    color: 0x2ecc71,
    footer: { text: "Tahsilat bekleyen tutarlar için /hesap komutunu kullan." },
  });
}

function buildLedgerEmbed(comp, rows, paidBy = null, paidAt = null) {
  const cartons = rows.reduce((s, r) => s + (r.delivered_cartons ?? 0), 0);
  const { baseTotal, totalFee, commLabel } = calcOrderFinancials(cartons, comp.commission_type, comp.commission_value);
  const paid = Boolean(paidBy);
  const lines = rows.slice(0, 12).map((r) => `• ${r.full_name}: **${r.delivered_cartons ?? 0} koli** (${fmtTrDateTime(r.completed_at ?? r.started_at)})`);
  if (rows.length > 12) lines.push(`... ve ${rows.length - 12} kayıt daha`);

  return {
    embeds: [{
      title: `📒 Tahsilat Defteri — ${comp.name}`,
      color: paid ? 0x2ecc71 : 0xf1c40f,
      fields: [
        { name: "İşletme Sahibi", value: comp.owner_name || "Belirtilmedi", inline: true },
        { name: "Sözleşme Komisyonu", value: commLabel, inline: true },
        { name: "Toplam Koli", value: `**${cartons} koli** (${rows.length} tur)`, inline: true },
        { name: "Teslimat Hacmi / Ödenecek Komisyon", value: `Teslimat tutarı: $${baseTotal.toLocaleString("en-US")}\n**Alınacak Komisyon: $${totalFee.toLocaleString("en-US")}**`, inline: false },
        { name: "Kayıtlar", value: lines.join("\n") || "-" },
        { name: "Ödeme Durumu", value: paid ? `🟢 **ÖDEME ALINDI** (<@${paidBy}> • ${fmtTrDateTime(paidAt)})` : "🟡 **ÖDEME BEKLENİYOR**" },
      ],
      footer: { text: "The Velvet Logistics • Haftalık Tahsilat Defteri" },
    }],
    components: paid ? [] : [{
      type: 1,
      components: [{ type: 2, style: 3, label: "💰 Ödeme Alındı (Hesabı Kapat)", custom_id: `hesap:paid:${comp.id}` }],
    }],
    flags: 0,
    allowed_mentions: { parse: [] },
  };
}

async function buildLedgerSummaryPayload(db) {
  const summaries = (await db.prepare(`
    SELECT c.id, c.name, c.commission_type, c.commission_value,
           COUNT(d.id) AS cnt, COALESCE(SUM(d.delivered_cartons), 0) AS cartons,
           MAX(COALESCE(d.completed_at, d.started_at)) AS last_at
    FROM companies c
    JOIN dispatches d ON d.company_id = c.id
    WHERE d.dispatch_type='partner' AND d.status='completed' AND d.verification='approved' AND d.payment_status='unpaid'
    GROUP BY c.id
    HAVING cartons > 0
    ORDER BY cartons DESC, c.name ASC
  `).all()).results;

  if (!summaries.length) {
    return {
      embeds: [{ title: "📒 Haftalık Tahsilat Defteri", description: "Tüm firmaların ödemesi alınmış, açık alacak yok ✅", color: 0x2ecc71 }],
      components: [],
      flags: 0,
      allowed_mentions: { parse: [] },
    };
  }

  let grandTotal = 0;
  let grandCartons = 0;
  const pickOptions = [];
  const lines = summaries.map((s) => {
    const { totalFee, commLabel } = calcOrderFinancials(s.cartons, s.commission_type, s.commission_value);
    grandTotal += totalFee;
    grandCartons += s.cartons;
    if (pickOptions.length < 25) {
      pickOptions.push({
        label: `${s.name} — ${s.cartons} koli ($${totalFee.toLocaleString("en-US")})`.slice(0, 100),
        description: `${s.cnt} tur • ${commLabel}`.slice(0, 100),
        value: String(s.id),
      });
    }
    return `• **${s.name}**: **${s.cartons} koli** (${s.cnt} tur) → **$${totalFee.toLocaleString("en-US")}** *(${commLabel})* • Son: ${fmtTrDateTime(s.last_at)}`;
  });

  return {
    embeds: [{
      title: "📒 Haftalık Tahsilat Defteri (Ödeme Bekleyenler)",
      description: `${lines.join("\n").slice(0, 3500)}\n\n💰 **TOPLAM ALACAK: $${grandTotal.toLocaleString("en-US")} (${grandCartons} koli)**`,
      color: 0xf1c40f,
      footer: { text: "Ödeme almak için aşağıdan firmayı seçin." },
    }],
    components: [{
      type: 1,
      components: [{ type: 3, custom_id: "hesap:pick", placeholder: "Ödeme almak / detay görmek için firma seç...", options: pickOptions }],
    }],
    flags: 0,
    allowed_mentions: { parse: [] },
  };
}

async function cmdHesap(it, user, ctx) {
  const { db, env } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const q = String(opt(it, "sirket") ?? "").trim();

  if (!q) {
    return { type: 4, data: await buildLedgerSummaryPayload(db) };
  }

  const comp = /^\d+$/.test(q)
    ? await db.prepare("SELECT * FROM companies WHERE id=?").bind(Number(q)).first()
    : await db.prepare("SELECT * FROM companies WHERE lower(name)=lower(?)").bind(q).first();
  if (!comp) return reply("Firma bulunamadı.");

  const rows = (await db.prepare(`
    SELECT d.*, m.full_name
    FROM dispatches d JOIN members m ON m.id = d.member_id
    WHERE d.company_id=? AND d.dispatch_type='partner' AND d.status='completed' AND d.verification='approved' AND d.payment_status='unpaid'
    ORDER BY COALESCE(d.completed_at, d.started_at) DESC
  `).bind(comp.id).all()).results;
  if (!rows.length) return replyEmbed({ title: `📒 ${comp.name}`, description: "Ödeme bekleyen açık borcu yok ✅", color: 0x2ecc71 });
  return { type: 4, data: buildLedgerEmbed(comp, rows) };
}

  const summaries = (await db.prepare(`
    SELECT c.id, c.name, c.commission_type, c.commission_value,
           COUNT(d.id) AS cnt, COALESCE(SUM(d.delivered_cartons), 0) AS cartons,
           MAX(COALESCE(d.completed_at, d.started_at)) AS last_at
    FROM companies c
    JOIN dispatches d ON d.company_id = c.id
    WHERE d.dispatch_type='partner' AND d.status='completed' AND d.verification='approved' AND d.payment_status='unpaid'
    GROUP BY c.id
    HAVING cartons > 0
    ORDER BY cartons DESC, c.name ASC
  `).all()).results;

  if (!summaries.length) {
    return replyEmbed({ title: "📒 Haftalık Tahsilat Defteri", description: "Tüm firmaların ödemesi alınmış, açık alacak yok ✅", color: 0x2ecc71 });
  }

  let grandTotal = 0;
  let grandCartons = 0;
  const lines = summaries.map((s) => {
    const { totalFee, commLabel } = calcOrderFinancials(s.cartons, s.commission_type, s.commission_value);
    grandTotal += totalFee;
    grandCartons += s.cartons;
    return `• **${s.name}**: **${s.cartons} koli** (${s.cnt} tur) → **$${totalFee.toLocaleString("en-US")}** *(${commLabel})* • Son: ${fmtTrDateTime(s.last_at)}`;
  });

  return replyEmbed({
    title: "📒 Haftalık Tahsilat Defteri (Ödeme Bekleyenler)",
    description: `${lines.join("\n").slice(0, 3500)}\n\n💰 **TOPLAM ALACAK: $${grandTotal.toLocaleString("en-US")} (${grandCartons} koli)**`,
    color: 0xf1c40f,
    footer: { text: "Ödeme almak ve tek firmanın hesabını kapatmak için: /hesap sirket:<firma>" },
  });
}

async function cmdPanoYenile(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const chan = await getSetting(db, "board_channel_id");
  if (!chan) return reply("Önce #teslimat-bildir kanalında `/kanal-ayarla amac:Teslimat Bildir & Canlı Pano` çalıştır.");
  await refreshLiveBoard(db, rest, now());
  return reply("Canlı Sevkiyat Panosu yenilendi ✅");
}

export async function handleOrderCommand(it, user, ctx) {
  switch (it.data?.name) {
    case "sevkiyat-ac": return cmdSevkiyatAc(it, user, ctx);
    case "sevkiyat-tamamla": return cmdSevkiyatTamamla(it, user, ctx);
    case "sevkiyat-iptal": return cmdSevkiyatIptal(it, user, ctx);
    case "sevkiyatlar": return cmdSevkiyatlar(it, user, ctx);
    case "hesap": return cmdHesap(it, user, ctx);
    case "pano-yenile": return cmdPanoYenile(it, user, ctx);
    default: return null;
  }
}

export async function handleOrderButton(it, user, ctx, action, id) {
  const { db, env, rest, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");

  if (action === "list") {
    return { type: 4, data: await buildLedgerSummaryPayload(db) };
  }

  if (action === "pick") {
    const pickedId = Number(it.data?.values?.[0] ?? 0);
    const comp = await db.prepare("SELECT * FROM companies WHERE id=?").bind(pickedId).first();
    if (!comp) return reply("Firma bulunamadı.");
    const rows = (await db.prepare(`
      SELECT d.*, m.full_name
      FROM dispatches d JOIN members m ON m.id = d.member_id
      WHERE d.company_id=? AND d.dispatch_type='partner' AND d.status='completed' AND d.verification='approved' AND d.payment_status='unpaid'
      ORDER BY COALESCE(d.completed_at, d.started_at) DESC
    `).bind(comp.id).all()).results;
    if (!rows.length) return reply("Bu firmanın ödenmemiş borcu kalmamış.");
    return { type: 4, data: buildLedgerEmbed(comp, rows) };
  }

  if (action !== "paid") return reply("Bilinmeyen işlem.");

  const comp = await db.prepare("SELECT * FROM companies WHERE id=?").bind(Number(id) || 0).first();
  if (!comp) return reply("Firma bulunamadı.");

  const rows = (await db.prepare(`
    SELECT d.*, m.full_name
    FROM dispatches d JOIN members m ON m.id = d.member_id
    WHERE d.company_id=? AND d.dispatch_type='partner' AND d.status='completed' AND d.verification='approved' AND d.payment_status='unpaid'
    ORDER BY COALESCE(d.completed_at, d.started_at) DESC
  `).bind(comp.id).all()).results;
  if (!rows.length) return reply("Bu firmanın ödenmemiş borcu kalmamış.");

  const at = now();
  await db.prepare(`
    UPDATE dispatches SET payment_status='paid', paid_by=?, paid_at=?
    WHERE company_id=? AND dispatch_type='partner' AND status='completed' AND verification='approved' AND payment_status='unpaid'
  `).bind(String(user.id), at.toISOString(), comp.id).run();

  await db.prepare(`
    UPDATE orders SET payment_status='paid', paid_by=?, paid_at=?
    WHERE company_id=? AND status='completed' AND payment_status='pending'
  `).bind(String(user.id), at.toISOString(), comp.id).run();

  await audit(db, at, user.id, "company_payment_settled", `company:${comp.id}`, { company: comp.name, count: rows.length });
  const settledData = buildLedgerEmbed(comp, rows, user.id, at.toISOString());

  // 1) İş ortağı kanalına ödeme makbuzu gönder
  if (comp.discord_channel_id && rest) {
    const cartons = rows.reduce((s, r) => s + (r.delivered_cartons ?? 0), 0);
    const { totalFee, commLabel } = calcOrderFinancials(cartons, comp.commission_type, comp.commission_value);
    try {
      await rest("POST", `/channels/${comp.discord_channel_id}/messages`, {
        embeds: [{
          title: `✅ Ödeme Alındı — ${comp.name}`,
          color: 0x2ecc71,
          fields: [
            { name: "Dönem Toplamı", value: `${cartons} koli (${rows.length} tur)`, inline: true },
            { name: "Sözleşme Komisyonu", value: commLabel, inline: true },
            { name: "Tahsil Edilen Tutar", value: `**$${totalFee.toLocaleString("en-US")}**`, inline: true },
            { name: "Onaylayan ve Tarih", value: `<@${user.id}> • ${fmtTrDateTime(at.toISOString())}`, inline: false },
          ],
          footer: { text: "The Velvet Logistics • Tahsilat Makbuzu" },
        }],
        allowed_mentions: { parse: [] },
      });
    } catch { }
  }

  // 2) Başka kanaldan basıldıysa #tahsilat-defteri kanalına da kopya bırak
  const ledgerChan = await getSetting(db, "ledger_channel_id");
  if (ledgerChan && String(it.channel_id ?? "") !== String(ledgerChan) && rest) {
    try {
      await rest("POST", `/channels/${ledgerChan}/messages`, { embeds: settledData.embeds, allowed_mentions: { parse: [] } });
    } catch { }
  }

  return { type: 7, data: settledData };
}

export async function linkApprovedDispatchToOrder(db, rest, dispatch, now = new Date()) {
  if (dispatch.dispatch_type !== "partner" || !dispatch.company_id) return null;
  const order = await db.prepare("SELECT * FROM orders WHERE company_id=? AND status='active' ORDER BY id DESC LIMIT 1")
    .bind(dispatch.company_id).first();
  if (!order) return null;

  const added = dispatch.delivered_cartons ?? 0;
  await db.prepare("UPDATE dispatches SET order_id=? WHERE id=?").bind(order.id, dispatch.id).run();
  await db.prepare("UPDATE orders SET delivered_cartons = delivered_cartons + ? WHERE id=?").bind(added, order.id).run();
  await refreshLiveBoard(db, rest, now);
  return order.id;
}
