// Sipariş, komisyon ve ödeme takibi (#firma-miktar -> #firma-GG-AA-YYYY + Ödeme Alındı).
const TR_OFFSET_MS = 3 * 3600 * 1000;
const pad2 = (n) => String(n).padStart(2, "0");
const toTr = (isoOrDate) => new Date((isoOrDate instanceof Date ? isoOrDate.getTime() : Date.parse(isoOrDate)) + TR_OFFSET_MS);

function fmtTrDateTime(iso) {
  if (!iso) return "-";
  const d = toTr(iso);
  return `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function fmtTrChannelDate(date) {
  const d = toTr(date);
  return `${pad2(d.getUTCDate())}-${pad2(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
}

function slugChannel(name) {
  const tr = { ç: "c", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", Ö: "o", Ş: "s", Ü: "u" };
  return String(name ?? "").replace(/[çğıİöşüÇĞÖŞÜ]/g, (c) => tr[c] ?? c).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

export const ORDER_COMMANDS = [
  {
    name: "sevkiyat-ac", type: 1, description: "(Sahip) İş ortağı için aktif sevkiyat siparişi başlat",
    options: [
      { type: 3, name: "sirket", description: "İş ortağı seç", required: true, autocomplete: true },
      { type: 4, name: "miktar", description: "Temsili sipariş koli sayısı (isteğe bağlı)", required: false },
      { type: 3, name: "isletme_sahibi", description: "İşletme sahibi (kayıtlıyı ezmek için, isteğe bağlı)", required: false },
      {
        type: 3, name: "komisyon_turu", description: "Komisyon türü (isteğe bağlı)", required: false,
        choices: [{ name: "Yüzde ($500 üzerinden %)", value: "percent" }, { name: "Koli Başı Sabit ($)", value: "per_carton" }],
      },
      { type: 10, name: "komisyon", description: "Komisyon değeri (örn: 15 veya 100)", required: false },
    ],
  },
  {
    name: "sevkiyat-tamamla", type: 1, description: "(Sahip) Aktif sevkiyatı kapat, tamamlananlara taşı ve ödeme kartı çıkar",
    options: [
      { type: 3, name: "sevkiyat", description: "Tamamlanacak aktif sevkiyat", required: true, autocomplete: true },
      { type: 4, name: "teslim_edilen", description: "Toplam teslim edilen koli (boş bırakılırsa otomatik hesaplanır)", required: false },
      {
        type: 3, name: "komisyon_turu", description: "Komisyon türünü değiştir (isteğe bağlı)", required: false,
        choices: [{ name: "Yüzde ($500 üzerinden %)", value: "percent" }, { name: "Koli Başı Sabit ($)", value: "per_carton" }],
      },
      { type: 10, name: "komisyon", description: "Komisyon değerini değiştir (isteğe bağlı)", required: false },
    ],
  },
  {
    name: "sevkiyat-iptal", type: 1, description: "(Sahip) Açık sevkiyat siparişini iptal et",
    options: [{ type: 3, name: "sevkiyat", description: "İptal edilecek sevkiyat", required: true, autocomplete: true }],
  },
  { name: "sevkiyatlar", type: 1, description: "(Yönetim) Açık ve ödeme bekleyen sevkiyat siparişlerini listele" },
];

const reply = (content) => ({ type: 4, data: { content, flags: 64 } });
const replyEmbed = (embed) => ({ type: 4, data: { embeds: [embed], flags: 64, allowed_mentions: { parse: [] } } });
const opt = (it, name) => it.data?.options?.find((o) => o.name === name)?.value;
const isOwner = (env, id) => String(id) === String(env.OWNER_DISCORD_ID);

async function isApprover(db, env, id) {
  if (isOwner(env, id)) return true;
  return !!(await db.prepare("SELECT 1 AS x FROM managers WHERE discord_id=?").bind(String(id)).first());
}

const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value ?? null;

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

export function activeOrderMessage(o) {
  const { commLabel } = calcOrderFinancials(o.delivered_cartons, o.commission_type, o.commission_value);
  const targetText = o.requested_cartons ? `${o.delivered_cartons} / ${o.requested_cartons} koli (Temsili)` : `${o.delivered_cartons} koli (Açık sipariş)`;
  return {
    embeds: [{
      title: `🚚 Aktif Sevkiyat #${o.id} — ${o.company_name_snapshot}`,
      color: 0x3498db,
      fields: [
        { name: "İşletme Ünvanı", value: o.company_name_snapshot, inline: true },
        { name: "İşletme Sahibi", value: o.owner_name_snapshot || "Belirtilmedi", inline: true },
        { name: "Sözleşme Komisyonu", value: commLabel, inline: true },
        { name: "Sipariş İlerlemesi", value: targetText, inline: true },
        { name: "Başlangıç Zamanı", value: fmtTrDateTime(o.started_at), inline: true },
      ],
      footer: { text: "Onaylanan sevkiyatlar bu sayaca otomatik eklenir." },
    }],
    allowed_mentions: { parse: [] },
  };
}

export function completedOrderMessage(o) {
  const { baseTotal, totalFee, commLabel } = calcOrderFinancials(o.delivered_cartons, o.commission_type, o.commission_value);
  const paid = o.payment_status === "paid";
  const reqText = o.requested_cartons ? `${o.requested_cartons} koli (Temsili)` : "Belirtilmedi";
  const payLine = paid
    ? `🟢 **ÖDEME ALINDI** (<@${o.paid_by}> • ${fmtTrDateTime(o.paid_at)})`
    : "🟡 **ÖDEME BEKLENİYOR**";

  return {
    embeds: [{
      title: `📦 Sevkiyat Özeti #${o.id} — ${o.company_name_snapshot}`,
      color: paid ? 0x2ecc71 : 0xf1c40f,
      fields: [
        { name: "İşletme Ünvanı", value: o.company_name_snapshot, inline: true },
        { name: "İşletme Sahibi", value: o.owner_name_snapshot || "Belirtilmedi", inline: true },
        { name: "İşletme Komisyonu", value: commLabel, inline: true },
        { name: "Sipariş Miktarı", value: reqText, inline: true },
        { name: "Başlangıç - Bitiş", value: `${fmtTrDateTime(o.started_at)} → ${fmtTrDateTime(o.completed_at)}`, inline: false },
        { name: "Sevkiyatı Yapılan Koli ve Toplam Ödenecek Ücret", value: `**${o.delivered_cartons} koli** (Teslimat tutarı: $${baseTotal.toLocaleString("en-US")})\n**Ödenecek Komisyon: $${totalFee.toLocaleString("en-US")}**`, inline: false },
        { name: "Ödeme Durumu", value: payLine, inline: false },
      ],
      footer: { text: "The Velvet Logistics • Tahsilat Takibi" },
    }],
    components: paid ? [] : [{
      type: 1,
      components: [{ type: 2, style: 3, label: "Ödeme Alındı", custom_id: `order:paid:${o.id}` }],
    }],
    allowed_mentions: { parse: [] },
  };
}

async function cmdSevkiyatAc(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (!isOwner(env, user.id)) return reply("Bu komutu yalnızca sunucu sahibi kullanabilir.");

  const q = String(opt(it, "sirket") ?? "").trim();
  const comp = /^\d+$/.test(q)
    ? await db.prepare("SELECT * FROM companies WHERE id=? AND status!='archived'").bind(Number(q)).first()
    : await db.prepare("SELECT * FROM companies WHERE status!='archived' AND lower(name)=lower(?)").bind(q).first();
  if (!comp) return reply("İş ortağı bulunamadı.");

  const existing = await db.prepare("SELECT id FROM orders WHERE company_id=? AND status='active'").bind(comp.id).first();
  if (existing) return reply(`**${comp.name}** için zaten açık bir sevkiyat (#${existing.id}) bulunuyor. Önce onu /sevkiyat-tamamla ile kapat.`);

  const miktar = opt(it, "miktar");
  if (miktar !== undefined && (!Number.isInteger(miktar) || miktar < 1 || miktar > 1_000_000))
    return reply("Miktar 1 ile 1.000.000 arasında tam sayı olmalı.");

  const ownerName = String(opt(it, "isletme_sahibi") ?? comp.owner_name ?? "").trim() || null;
  const commType = opt(it, "komisyon_turu") ?? comp.commission_type ?? "percent";
  const commVal = opt(it, "komisyon") ?? comp.commission_value ?? 0;
  if (typeof commVal !== "number" || commVal < 0 || commVal > 1_000_000) return reply("Komisyon değeri geçersiz.");

  const startedAt = now().toISOString();
  const ins = await db.prepare(`
    INSERT INTO orders (company_id, company_name_snapshot, owner_name_snapshot, commission_type, commission_value, requested_cartons, delivered_cartons, status, payment_status, started_at, created_by)
    VALUES (?,?,?,?,?,?,0,'active','pending',?,?)
  `).bind(comp.id, comp.name, ownerName, commType, commVal, miktar ?? null, startedAt, String(user.id)).run();
  const orderId = ins.meta.last_row_id;

  const order = await db.prepare("SELECT * FROM orders WHERE id=?").bind(orderId).first();
  const activeCat = await getSetting(db, "active_category_id");
  const guildId = it.guild_id ?? env.GUILD_ID;
  let channelNote = "";

  if (activeCat && rest && guildId) {
    const chName = `${slugChannel(comp.name)}${miktar ? `-${miktar}` : ""}`;
    try {
      const created = await rest("POST", `/guilds/${guildId}/channels`, { name: chName, type: 0, parent_id: activeCat });
      const msg = await rest("POST", `/channels/${created.id}/messages`, activeOrderMessage(order));
      await db.prepare("UPDATE orders SET discord_channel_id=?, summary_message_id=? WHERE id=?")
        .bind(created.id, msg?.id ?? null, orderId).run();
      channelNote = ` Kanal açıldı: <#${created.id}>`;
    } catch {
      channelNote = " (Not: Kanal açılamadı — botun 'Kanalları Yönet' iznini ve kategori ayarını kontrol et.)";
    }
  } else {
    channelNote = " (Otomatik kanal için /kategori-ayarla ile Aktif Sevkiyatlar kategorisini seçebilirsin.)";
  }

  await audit(db, now(), user.id, "order_open", `order:${orderId}`, { company: comp.name, miktar, commType, commVal });
  return reply(`**${comp.name}** için aktif sevkiyat #${orderId} başlatıldı ✅${channelNote}`);
}

async function cmdSevkiyatTamamla(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (!isOwner(env, user.id)) return reply("Bu komutu yalnızca sunucu sahibi kullanabilir.");

  const q = String(opt(it, "sevkiyat") ?? "").trim();
  const order = /^\d+$/.test(q)
    ? await db.prepare("SELECT * FROM orders WHERE id=? AND status='active'").bind(Number(q)).first()
    : await db.prepare("SELECT * FROM orders WHERE status='active' AND lower(company_name_snapshot)=lower(?)").bind(q).first();
  if (!order) return reply("Aktif sevkiyat bulunamadı.");

  const overrideCartons = opt(it, "teslim_edilen");
  if (overrideCartons !== undefined && (!Number.isInteger(overrideCartons) || overrideCartons < 0 || overrideCartons > 10_000_000))
    return reply("Teslim edilen koli 0 veya daha büyük tam sayı olmalı.");

  const commType = opt(it, "komisyon_turu") ?? order.commission_type;
  const commVal = opt(it, "komisyon") ?? order.commission_value;
  if (typeof commVal !== "number" || commVal < 0 || commVal > 1_000_000) return reply("Komisyon değeri geçersiz.");

  const cartons = overrideCartons ?? order.delivered_cartons;
  const at = now();
  await db.prepare("UPDATE orders SET status='completed', delivered_cartons=?, commission_type=?, commission_value=?, completed_at=? WHERE id=?")
    .bind(cartons, commType, commVal, at.toISOString(), order.id).run();

  const updated = await db.prepare("SELECT * FROM orders WHERE id=?").bind(order.id).first();
  const completedCat = await getSetting(db, "completed_category_id");
  let channelNote = "";

  if (updated.discord_channel_id && rest) {
    try {
      const newName = `${slugChannel(updated.company_name_snapshot)}-${fmtTrChannelDate(at)}`;
      await rest("PATCH", `/channels/${updated.discord_channel_id}`, {
        name: newName,
        ...(completedCat ? { parent_id: completedCat } : {}),
      });
      await rest("POST", `/channels/${updated.discord_channel_id}/messages`, completedOrderMessage(updated));
      channelNote = ` <#${updated.discord_channel_id}> tamamlananlara taşındı ve ödeme kartı gönderildi.`;
    } catch {
      channelNote = " (Not: Kanal taşınamadı veya mesaj atılamadı — botun 'Kanalları Yönet' iznini kontrol et.)";
    }
  }

  await audit(db, at, user.id, "order_complete", `order:${updated.id}`, { cartons, commType, commVal });
  const { totalFee } = calcOrderFinancials(cartons, commType, commVal);
  return reply(`**${updated.company_name_snapshot}** sevkiyat #${updated.id} tamamlandı ✅ (${cartons} koli • Ödenecek Komisyon: $${totalFee.toLocaleString("en-US")})${channelNote}`);
}

async function cmdSevkiyatIptal(it, user, ctx) {
  const { db, env, now } = ctx;
  if (!isOwner(env, user.id)) return reply("Bu komutu yalnızca sunucu sahibi kullanabilir.");
  const q = String(opt(it, "sevkiyat") ?? "").trim();
  const order = await db.prepare("SELECT * FROM orders WHERE id=? AND status='active'").bind(Number(q) || 0).first();
  if (!order) return reply("Aktif sevkiyat bulunamadı.");
  await db.prepare("UPDATE orders SET status='canceled', completed_at=? WHERE id=?").bind(now().toISOString(), order.id).run();
  await audit(db, now(), user.id, "order_cancel", `order:${order.id}`, null);
  return reply(`Sevkiyat #${order.id} (**${order.company_name_snapshot}**) iptal edildi ✅`);
}

async function cmdSevkiyatlar(it, user, ctx) {
  const { db, env } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const active = (await db.prepare("SELECT * FROM orders WHERE status='active' ORDER BY id DESC").all()).results;
  const unpaid = (await db.prepare("SELECT * FROM orders WHERE status='completed' AND payment_status='pending' ORDER BY id DESC LIMIT 15").all()).results;

  const activeText = active.length
    ? active.map((o) => `🚚 **#${o.id} ${o.company_name_snapshot}** — ${o.delivered_cartons}/${o.requested_cartons ?? "?"} koli ${o.discord_channel_id ? `(<#${o.discord_channel_id}>)` : ""}`).join("\n")
    : "Açık sevkiyat yok.";
  const unpaidText = unpaid.length
    ? unpaid.map((o) => {
        const { totalFee } = calcOrderFinancials(o.delivered_cartons, o.commission_type, o.commission_value);
        return `🟡 **#${o.id} ${o.company_name_snapshot}** — ${o.delivered_cartons} koli • **$${totalFee.toLocaleString("en-US")}** ${o.discord_channel_id ? `(<#${o.discord_channel_id}>)` : ""}`;
      }).join("\n")
    : "Ödeme bekleyen tamamlanmış sevkiyat yok.";

  return replyEmbed({
    title: "Sevkiyat Siparişleri ve Tahsilat",
    color: 0xe67e22,
    fields: [
      { name: `Aktif Sevkiyatlar (${active.length})`, value: activeText.slice(0, 1000) },
      { name: `Ödeme Bekleyenler (${unpaid.length})`, value: unpaidText.slice(0, 1000) },
    ],
  });
}

export async function handleOrderCommand(it, user, ctx) {
  switch (it.data?.name) {
    case "sevkiyat-ac": return cmdSevkiyatAc(it, user, ctx);
    case "sevkiyat-tamamla": return cmdSevkiyatTamamla(it, user, ctx);
    case "sevkiyat-iptal": return cmdSevkiyatIptal(it, user, ctx);
    case "sevkiyatlar": return cmdSevkiyatlar(it, user, ctx);
    default: return null;
  }
}

export async function handleOrderButton(it, user, ctx, action, id) {
  const { db, env, now } = ctx;
  if (!isOwner(env, user.id)) return reply("Ödeme durumunu yalnızca sunucu sahibi onaylayabilir.");
  if (action !== "paid") return reply("Bilinmeyen işlem.");

  const order = await db.prepare("SELECT * FROM orders WHERE id=?").bind(Number(id) || 0).first();
  if (!order) return reply("Sevkiyat siparişi bulunamadı.");
  if (order.payment_status === "paid") return reply("Bu sevkiyatın ödemesi zaten alınmış.");

  const at = now();
  await db.prepare("UPDATE orders SET payment_status='paid', paid_by=?, paid_at=? WHERE id=?").bind(String(user.id), at.toISOString(), order.id).run();
  await audit(db, at, user.id, "order_paid", `order:${order.id}`, null);
  const updated = await db.prepare("SELECT * FROM orders WHERE id=?").bind(order.id).first();
  return { type: 7, data: completedOrderMessage(updated) };
}

export async function linkApprovedDispatchToOrder(db, rest, dispatch) {
  if (dispatch.dispatch_type !== "partner" || !dispatch.company_id) return;
  const order = await db.prepare("SELECT * FROM orders WHERE company_id=? AND status='active' ORDER BY id DESC LIMIT 1")
    .bind(dispatch.company_id).first();
  if (!order) return;

  const added = dispatch.delivered_cartons ?? 0;
  await db.prepare("UPDATE dispatches SET order_id=? WHERE id=?").bind(order.id, dispatch.id).run();
  await db.prepare("UPDATE orders SET delivered_cartons = delivered_cartons + ? WHERE id=?").bind(added, order.id).run();

  if (order.discord_channel_id && order.summary_message_id && rest) {
    const updated = await db.prepare("SELECT * FROM orders WHERE id=?").bind(order.id).first();
    try {
      await rest("PATCH", `/channels/${order.discord_channel_id}/messages/${order.summary_message_id}`, activeOrderMessage(updated));
    } catch { }
  }
}
