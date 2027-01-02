// Canlı sevkiyat panosu (öncelik & gecikme uyarılı), /siparis-*, /siparis-oncelik, firma paneli ve /hesap.
const TR_OFFSET_MS = 3 * 3600 * 1000;
const LEDGER_PAGE_SIZE = 20;
const pad2 = (n) => String(n).padStart(2, "0");
const toTr = (isoOrDate) => new Date((isoOrDate instanceof Date ? isoOrDate.getTime() : Date.parse(isoOrDate)) + TR_OFFSET_MS);
const foldSearch = (s) => String(s ?? "").trim().toLocaleLowerCase("tr").replace(/ı/g, "i");

function fmtTrDateTime(iso) {
  if (!iso) return "-";
  const d = toTr(iso);
  return `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

const PRIORITY_CHOICES = [
  { name: "🔥 Acil / 1. Sıra", value: 10 },
  { name: "⭐ Yüksek Öncelik", value: 5 },
  { name: "Normal", value: 0 },
];

export const ORDER_COMMANDS = [
  {
    name: "siparis-ac", type: 1, description: "İş ortağı için aktif sipariş başlat (Canlı Panoya ekler)",
    options: [
      { type: 3, name: "sirket", description: "İş ortağı seç (kendi kanalında boş bırakılabilir)", required: false, autocomplete: true },
      { type: 4, name: "miktar", description: "Temsili sipariş koli sayısı (isteğe bağlı)", required: false },
      { type: 4, name: "oncelik", description: "Sipariş önceliği (isteğe bağlı)", required: false, choices: PRIORITY_CHOICES },
      { type: 3, name: "isletme_sahibi", description: "İşletme sahibi adı (isteğe bağlı)", required: false },
      {
        type: 3, name: "komisyon_turu", description: "Komisyon türü (isteğe bağlı)", required: false,
        choices: [{ name: "Yüzde ($500 üzerinden %)", value: "percent" }, { name: "Koli Başı Sabit ($)", value: "per_carton" }],
      },
      { type: 10, name: "komisyon", description: "Komisyon değeri (isteğe bağlı)", required: false },
    ],
  },
  {
    name: "siparis-oncelik", type: 1, description: "(Yönetim / Chief Driver) Açık siparişin öncelik sırasını değiştir",
    options: [
      { type: 3, name: "siparis", description: "Önceliği değişecek aktif sipariş", required: true, autocomplete: true },
      { type: 4, name: "oncelik", description: "Yeni öncelik seviyesi", required: true, choices: PRIORITY_CHOICES },
    ],
  },
  {
    name: "siparis-kapat", type: 1, description: "(Yönetim / Chief Driver) Aktif siparişi kapat (Panodan kaldırır)",
    options: [{ type: 3, name: "siparis", description: "Kapatılacak aktif sipariş", required: true, autocomplete: true }],
  },
  {
    name: "siparis-iptal", type: 1, description: "(Yönetim / Chief Driver) Açık siparişi iptal et (Panodan kaldırır)",
    options: [{ type: 3, name: "siparis", description: "İptal edilecek sipariş", required: true, autocomplete: true }],
  },
  { name: "siparisler", type: 1, description: "(Yönetim / Chief Driver) Açık aktif siparişleri listele" },
  { name: "hesap", type: 1, description: "(Yönetim) Haftalık tahsilat defteri — ödenmemiş alacakları listele" },
  {
    name: "hesap-kapat", type: 1, description: "(Yönetim) Bir firmanın açık hesabını kapat ve ödeme alındı bildirimi gönder",
    options: [{ type: 3, name: "sirket", description: "Hesabı kapatılacak firma", required: true, autocomplete: true }],
  },
  { name: "pano-yenile", type: 1, description: "(Yönetim) #teslimat-bildir kanalındaki Canlı Panoyu yenile ve en alta taşı" },
  {
    name: "siparis-paneli", type: 1, description: "(Yönetim) İş ortağı kanallarına Sipariş Başlat/Durum kartı ve başlık linki ekle",
    options: [{ type: 3, name: "sirket", description: "Tek firma seç (boş bırakılırsa eksik firmalara sırayla kurar)", required: false, autocomplete: true }],
  },
];

const reply = (content) => ({ type: 4, data: { content, flags: 64 } });
const replyEmbed = (embed) => ({ type: 4, data: { embeds: [embed], flags: 0, allowed_mentions: { parse: [] } } });
const opt = (it, name) => it.data?.options?.find((o) => o.name === name)?.value;
const isOwner = (env, id) => String(id) === String(env.OWNER_DISCORD_ID);

async function isApprover(db, env, id) {
  if (isOwner(env, id)) return true;
  return !!(await db.prepare("SELECT 1 AS x FROM managers WHERE discord_id=?").bind(String(id)).first());
}

const OPERATOR_RANKS = new Set(["chief driver", "head driver", "warehouse manager", "vice president", "president", "founder"]);

async function isOperatorOrApprover(it, user, ctx) {
  const { db, env, rest } = ctx;
  if (await isApprover(db, env, user.id)) return true;

  const member = await db.prepare(`
    SELECT r.name AS rank_name
    FROM members m
    JOIN ranks r ON r.id = m.rank_id
    WHERE m.discord_id = ? AND m.status != 'archived' AND r.archived = 0
  `).bind(String(user.id)).first();
  if (member?.rank_name && OPERATOR_RANKS.has(member.rank_name.trim().toLowerCase())) return true;

  const memberRoles = Array.isArray(it.member?.roles) ? it.member.roles.map(String) : [];
  const guildId = it.guild_id ?? env.GUILD_ID;
  if (memberRoles.length > 0 && guildId && rest) {
    try {
      const guildRoles = await rest("GET", `/guilds/${guildId}/roles`);
      if (Array.isArray(guildRoles)) {
        const roleSet = new Set(memberRoles);
        if (guildRoles.some((r) => roleSet.has(String(r.id)) && OPERATOR_RANKS.has(String(r.name ?? "").trim().toLowerCase()))) return true;
      }
    } catch { }
  }
  return false;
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

async function resolveCompany(db, query, allowArchived = true) {
  const q = String(query ?? "").trim();
  if (!q) return null;
  const cond = allowArchived ? "1=1" : "status!='archived'";
  if (/^\d+$/.test(q)) return db.prepare(`SELECT * FROM companies WHERE id=? AND ${cond}`).bind(Number(q)).first();
  const qFold = foldSearch(q);
  const rows = (await db.prepare(`SELECT * FROM companies WHERE ${cond}`).all()).results;
  return rows.find((c) => foldSearch(c.name) === qFold || c.code === qFold) ?? null;
}

export function calcOrderFinancials(cartons, commType, commVal) {
  const c = Math.max(0, Number(cartons) || 0);
  const v = Math.max(0, Number(commVal) || 0);
  const baseTotal = c * 500;
  const totalFee = commType === "per_carton" ? Math.round(c * v) : Math.round((baseTotal * v) / 100);
  const commLabel = commType === "per_carton" ? `$${v} / koli` : `%${v} ($500 üzerinden)`;
  return { baseTotal, totalFee, commLabel };
}

export async function renderLiveBoardPayload(db, now = new Date()) {
  const active = (await db.prepare("SELECT * FROM orders WHERE status='active' ORDER BY COALESCE(priority,0) DESC, started_at ASC, id ASC").all()).results;
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);

  let bodyText = "";
  let color = 0x64748b;

  if (!active.length) {
    bodyText = "⚪ Discord üzerinden bildirilmiş aktif sipariş yok. Oyunda anlaşmalı firma siparişi görüyorsanız onu seçebilir, yoksa **Serbest Piyasa** teslimat yapabilirsiniz.";
  } else {
    let hasDelayed = false;
    let hasUrgent = false;
    const delayedNames = [];

    const formatted = active.map((o, idx) => {
      const startedMs = Date.parse(o.started_at);
      const hours = Number.isNaN(startedMs) ? 0 : Math.floor(Math.max(0, nowMs - startedMs) / 3600000);
      const waitTxt = hours < 1 ? "Yeni" : `${hours} sa`;
      const prio = Number(o.priority ?? 0);

      let badge = `📦 [${waitTxt}]`;
      if (hours >= 20) {
        badge = `🚨 [GECİKMİŞ • ${waitTxt}]`;
        hasDelayed = true;
      } else if (hours >= 12 || prio >= 10) {
        badge = `🔥 [ACİL • ${waitTxt}]`;
        hasUrgent = true;
      } else if (prio >= 5) {
        badge = `⭐ [ÖNCELİKLİ • ${waitTxt}]`;
        hasUrgent = true;
      }

      if (hours >= 18) delayedNames.push(o.company_name_snapshot);
      const prog = o.requested_cartons ? `${o.delivered_cartons} / ${o.requested_cartons} koli` : `${o.delivered_cartons} koli`;
      return `${idx + 1}. ${badge} **${o.company_name_snapshot}** — **${prog}**`;
    });

    const first = formatted[0];
    const restLines = formatted.slice(1);
    bodyText = `🎯 **İLK HEDEF (ÖNCELİK #1):**\n${first}`;
    if (restLines.length > 0) {
      bodyText += `\n\n📋 **SIRADAKİ AÇIK SİPARİŞLER:**\n${restLines.join("\n")}`;
    }
    if (delayedNames.length > 0) {
      bodyText += `\n\n⚠️ **GECİKME UYARISI:** ${delayedNames.length} sipariş 18+ saattir bekliyor (${delayedNames.slice(0, 5).join(", ")}) — **Lütfen önce 1. sıradan başlayın!**`;
    }
    color = hasDelayed ? 0xe74c3c : hasUrgent ? 0xe67e22 : 0x2ecc71;
  }

  return {
    embeds: [{
      title: "Velvet Logistics — Canlı Sevkiyat Panosu",
      description: `${bodyText.slice(0, 3850)}\n\nTeslimat yapmak için aşağıdaki **Teslimat Bildir** butonunu veya ELD tabletini kullanabilirsiniz.`,
      color,
    }],
    components: [{
      type: 1,
      components: [
        { type: 2, style: 3, label: "Teslimat Bildir", custom_id: "board:report" },
        { type: 2, style: 2, label: "Nasıl Çalışır?", custom_id: "board:help" },
      ],
    }],
    allowed_mentions: { parse: [] },
  };
}

export async function refreshLiveBoard(db, rest, now = new Date(), repostToBottom = false) {
  if (!rest) return null;
  const chanId = await getSetting(db, "board_channel_id");
  if (!chanId) return null;
  const msgId = await getSetting(db, "board_message_id");
  const payload = await renderLiveBoardPayload(db, now);

  if (msgId && !repostToBottom) {
    try {
      await rest("PATCH", `/channels/${chanId}/messages/${msgId}`, payload);
      return msgId;
    } catch { }
  }
  if (msgId && repostToBottom) {
    try { await rest("DELETE", `/channels/${chanId}/messages/${msgId}`); } catch { }
  }
  try {
    const posted = await rest("POST", `/channels/${chanId}/messages`, payload);
    if (posted?.id) await setSetting(db, now, "board_message_id", String(posted.id));
    return posted?.id ?? null;
  } catch {
    return null;
  }
}

async function deleteOrderPing(db, rest, order) {
  if (!rest || !order?.summary_message_id) return;
  const boardChan = await getSetting(db, "board_channel_id");
  if (!boardChan) return;
  try { await rest("DELETE", `/channels/${boardChan}/messages/${order.summary_message_id}`); } catch { }
  const lastPing = await getSetting(db, "board_ping_message_id");
  if (lastPing === String(order.summary_message_id)) {
    await db.prepare("DELETE FROM settings WHERE key='board_ping_message_id'").run();
  }
}

async function openCompanyOrder(db, env, rest, comp, actorId, opts, curNow, guildId, waitUntil = null) {
  const existing = await db.prepare("SELECT id FROM orders WHERE company_id=? AND status='active'").bind(comp.id).first();
  if (existing) return { ok: false, message: `**${comp.name}** için zaten Canlı Panoda açık bir sipariş bulunuyor.` };

  const miktar = opts.miktar;
  if (miktar !== undefined && miktar !== null && (!Number.isInteger(miktar) || miktar < 1 || miktar > 1_000_000))
    return { ok: false, message: "Miktar 1 ile 1.000.000 arasında tam sayı olmalı." };

  const priority = Number.isInteger(opts.priority) ? opts.priority : 0;
  const ownerName = opts.ownerName ?? comp.owner_name ?? null;
  const commType = opts.commType ?? comp.commission_type ?? "percent";
  const commVal = opts.commVal ?? comp.commission_value ?? 0;
  if (typeof commVal !== "number" || commVal < 0 || commVal > 1_000_000) return { ok: false, message: "Komisyon değeri geçersiz." };

  const ins = await db.prepare(`
    INSERT INTO orders (company_id, company_name_snapshot, owner_name_snapshot, commission_type, commission_value, requested_cartons, priority, delivered_cartons, discord_channel_id, status, payment_status, started_at, created_by)
    VALUES (?,?,?,?,?,?,?,0,?,'active','pending',?,?)
  `).bind(comp.id, comp.name, ownerName, commType, commVal, miktar ?? null, priority, comp.discord_channel_id ?? null, curNow.toISOString(), String(actorId)).run();
  const orderId = ins.meta.last_row_id;

  const bg = (async () => {
    const boardChan = await getSetting(db, "board_channel_id");
    if (boardChan && rest && guildId) {
      const oldPingId = await getSetting(db, "board_ping_message_id");
      if (oldPingId) {
        try { await rest("DELETE", `/channels/${boardChan}/messages/${oldPingId}`); } catch { }
      }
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
      const prioTag = priority >= 10 ? "🔥 [ACİL] " : priority >= 5 ? "⭐ [ÖNCELİKLİ] " : "";
      try {
        const pingMsg = await rest("POST", `/channels/${boardChan}/messages`, {
          content: `${mention}🚚 ${prioTag}**${comp.name}** için yeni aktif sipariş açıldı!${qtyNote}`,
          allowed_mentions: { roles: roleIds },
        });
        if (pingMsg?.id) {
          await db.prepare("UPDATE orders SET summary_message_id=? WHERE id=?").bind(String(pingMsg.id), orderId).run();
          await setSetting(db, curNow, "board_ping_message_id", String(pingMsg.id));
        }
      } catch { }
    }

    await refreshLiveBoard(db, rest, curNow, true);

    if (opts.notifyPartnerOpened && rest) {
      const shipChan = await getSetting(db, "shipment_log_channel_id");
      if (shipChan) {
        try {
          await rest("POST", `/channels/${shipChan}/messages`, {
            content: `📢 **${comp.name}** kendi kanalından yeni aktif sipariş başlattı (<@${actorId}>).`,
            allowed_mentions: { parse: [] },
          });
        } catch { }
      }
    }
    await audit(db, curNow, actorId, "order_open", `order:${orderId}`, { company: comp.name, miktar, priority });
  })();

  if (waitUntil) waitUntil(bg);
  else await bg;

  return { ok: true, orderId, message: `**${comp.name}** için aktif sipariş başlatıldı ve Canlı Panoya eklendi ✅` };
}

async function closeCompanyOrder(db, rest, order, actorId, curNow, waitUntil = null) {
  await db.prepare("UPDATE orders SET status='completed', completed_at=? WHERE id=?").bind(curNow.toISOString(), order.id).run();
  const bg = (async () => {
    await deleteOrderPing(db, rest, order);
    await refreshLiveBoard(db, rest, curNow);
    const comp = await db.prepare("SELECT * FROM companies WHERE id=?").bind(order.company_id).first();
    if (comp?.discord_channel_id && rest) {
      try {
        await rest("POST", `/channels/${comp.discord_channel_id}/messages`, {
          embeds: [{
            title: `📦 Sipariş Dönemi Tamamlandı — ${order.company_name_snapshot}`,
            color: 0x3498db,
            description: `Bu sipariş kapatıldı. Dönem boyunca toplam **${order.delivered_cartons} koli** teslim edildi.\n*(Haftalık tahsilat hesabı yönetimde kayıt altındadır.)*`,
            footer: { text: `${fmtTrDateTime(order.started_at)} → ${fmtTrDateTime(curNow.toISOString())}` },
          }],
          allowed_mentions: { parse: [] },
        });
      } catch { }
    }
    await audit(db, curNow, actorId, "order_complete", `order:${order.id}`, { cartons: order.delivered_cartons });
  })();
  if (waitUntil) waitUntil(bg);
  else await bg;
  return `**${order.company_name_snapshot}** siparişi kapatıldı ve Canlı Panodan kaldırıldı ✅ (${order.delivered_cartons} koli)`;
}

async function cmdSiparisAc(it, user, ctx) {
  const { db, env, rest, now, waitUntil } = ctx;
  const isOp = await isOperatorOrApprover(it, user, ctx);
  const q = String(opt(it, "sirket") ?? "").trim();
  const chanComp = await db.prepare("SELECT * FROM companies WHERE discord_channel_id=? AND status!='archived'").bind(String(it.channel_id ?? "")).first();

  let comp = null;
  if (!isOp) {
    if (!chanComp) return reply("Bu komutu yalnızca kendi iş ortağı kanalının içinden veya yetkili rolden kullanabilirsin.");
    if (q) {
      const picked = await resolveCompany(db, q, false);
      if (!picked || picked.id !== chanComp.id) return reply(`Bu kanaldan yalnızca **${chanComp.name}** adına sipariş açabilirsin.`);
    }
    comp = chanComp;
  } else if (q) {
    comp = await resolveCompany(db, q, false);
  } else {
    comp = chanComp;
  }
  if (!comp) return reply("İş ortağı bulunamadı.");

  const res = await openCompanyOrder(db, env, rest, comp, user.id, {
    miktar: opt(it, "miktar"),
    priority: isOp ? (opt(it, "oncelik") ?? 0) : 0,
    ownerName: isOp ? (String(opt(it, "isletme_sahibi") ?? comp.owner_name ?? "").trim() || null) : undefined,
    commType: isOp ? opt(it, "komisyon_turu") : undefined,
    commVal: isOp ? opt(it, "komisyon") : undefined,
    notifyPartnerOpened: !isOp,
  }, now(), it.guild_id ?? env.GUILD_ID, waitUntil);

  return reply(res.message);
}

async function findActiveOrder(db, query) {
  const q = String(query ?? "").trim();
  if (!q) return null;
  if (/^\d+$/.test(q)) return db.prepare("SELECT * FROM orders WHERE id=? AND status='active'").bind(Number(q)).first();
  const qFold = foldSearch(q);
  const rows = (await db.prepare("SELECT * FROM orders WHERE status='active'").all()).results;
  return rows.find((o) => foldSearch(o.company_name_snapshot) === qFold) ?? null;
}

async function cmdSiparisOncelik(it, user, ctx) {
  const { db, rest, now, waitUntil } = ctx;
  if (!(await isOperatorOrApprover(it, user, ctx))) return reply("Bu işlem için yetkin yok.");
  const order = await findActiveOrder(db, opt(it, "siparis"));
  if (!order) return reply("Aktif sipariş bulunamadı.");

  const priority = Number(opt(it, "oncelik") ?? 0);
  const curNow = now();
  await db.prepare("UPDATE orders SET priority=? WHERE id=?").bind(priority, order.id).run();
  const bg = (async () => {
    await refreshLiveBoard(db, rest, curNow);
    await audit(db, curNow, user.id, "order_priority", `order:${order.id}`, { company: order.company_name_snapshot, priority });
  })();
  if (waitUntil) waitUntil(bg);
  else await bg;

  const label = priority >= 10 ? "🔥 Acil / 1. Sıra" : priority >= 5 ? "⭐ Yüksek Öncelik" : "Normal";
  return reply(`**${order.company_name_snapshot}** sipariş önceliği **${label}** olarak güncellendi ve Canlı Pano yenilendi ✅`);
}

async function cmdSiparisKapat(it, user, ctx) {
  const { db, rest, now, waitUntil } = ctx;
  if (!(await isOperatorOrApprover(it, user, ctx))) return reply("Bu işlem için yetkin yok.");
  const order = await findActiveOrder(db, opt(it, "siparis"));
  if (!order) return reply("Aktif sipariş bulunamadı.");
  return reply(await closeCompanyOrder(db, rest, order, user.id, now(), waitUntil));
}

async function cmdSiparisIptal(it, user, ctx) {
  const { db, rest, now, waitUntil } = ctx;
  if (!(await isOperatorOrApprover(it, user, ctx))) return reply("Bu işlem için yetkin yok.");
  const order = await findActiveOrder(db, opt(it, "siparis"));
  if (!order) return reply("Aktif sipariş bulunamadı.");

  const curNow = now();
  await db.prepare("UPDATE orders SET status='canceled', completed_at=? WHERE id=?").bind(curNow.toISOString(), order.id).run();
  const bg = (async () => {
    await deleteOrderPing(db, rest, order);
    await refreshLiveBoard(db, rest, curNow);
    await audit(db, curNow, user.id, "order_cancel", `order:${order.id}`, null);
  })();
  if (waitUntil) waitUntil(bg);
  else await bg;
  return reply(`**${order.company_name_snapshot}** aktif siparişi iptal edildi ve Canlı Panodan kaldırıldı ✅`);
}

async function cmdSiparisler(it, user, ctx) {
  const { db, now } = ctx;
  if (!(await isOperatorOrApprover(it, user, ctx))) return reply("Bu işlem için yetkin yok.");
  const active = (await db.prepare("SELECT * FROM orders WHERE status='active' ORDER BY COALESCE(priority,0) DESC, started_at ASC, id ASC LIMIT 99").all()).results;
  const nowMs = now().getTime();
  const activeText = active.length
    ? active.map((o, i) => {
        const hrs = Math.floor(Math.max(0, nowMs - Date.parse(o.started_at)) / 3600000);
        const tag = hrs >= 20 ? "🚨 " : (hrs >= 12 || (o.priority ?? 0) >= 10) ? "🔥 " : (o.priority ?? 0) >= 5 ? "⭐ " : "🟢 ";
        return `${i + 1}. ${tag}**${o.company_name_snapshot}** — ${o.delivered_cartons}/${o.requested_cartons ?? "?"} koli *(${hrs} sa)*`;
      }).join("\n").slice(0, 3800)
    : "Açık sipariş yok.";
  return replyEmbed({
    title: `Aktif Siparişler (${active.length})`,
    description: activeText,
    color: 0x2ecc71,
    footer: { text: "Öncelik değiştirmek için /siparis-oncelik • Alacaklar için /hesap" },
  });
}

// ---------------------------------------------------------------- Firma Kanalı Buton Paneli
function partnerPanelPayload(comp) {
  return {
    embeds: [{
      title: `🏢 ${comp.name} — Sipariş Kontrol Paneli`,
      description: "Aşağıdaki butonları kullanarak doğrudan sipariş başlatabilir, açık sipariş durumunu kontrol edebilir veya siparişinizi kapatabilirsiniz.",
      color: 0xe5b84b,
      footer: { text: "The Velvet Logistics • İş Ortağı Kontrol Paneli" },
    }],
    components: [{
      type: 1,
      components: [
        { type: 2, style: 3, label: "🚚 Sipariş Başlat", custom_id: `partner:open:${comp.id}` },
        { type: 2, style: 1, label: "📊 Sipariş Durumu", custom_id: `partner:status:${comp.id}` },
        { type: 2, style: 4, label: "⏹ Siparişi Kapat", custom_id: `partner:close:${comp.id}` },
      ],
    }],
    allowed_mentions: { parse: [] },
  };
}

async function installPartnerPanel(db, rest, guildId, comp, curNow) {
  if (!comp?.discord_channel_id || !rest) return false;
  const chId = String(comp.discord_channel_id);
  const oldMsgId = await getSetting(db, `partner_panel_msg:${comp.id}`);
  if (oldMsgId) {
    try { await rest("DELETE", `/channels/${chId}/messages/${oldMsgId}`); } catch { }
  }
  const posted = await rest("POST", `/channels/${chId}/messages`, partnerPanelPayload(comp));
  if (!posted?.id) return false;
  await setSetting(db, curNow, `partner_panel_msg:${comp.id}`, String(posted.id));
  try { await rest("PUT", `/channels/${chId}/pins/${posted.id}`); } catch { }
  if (guildId) {
    const jumpUrl = `https://discord.com/channels/${guildId}/${chId}/${posted.id}`;
    try {
      await rest("PATCH", `/channels/${chId}`, {
        topic: `🚚 Sipariş oluşturmak ve sipariş durumunu kontrol etmek için tıkla: ${jumpUrl}`.slice(0, 1024),
      });
    } catch { }
  }
  return true;
}

async function cmdSiparisPaneli(it, user, ctx) {
  const { db, env, rest, now, waitUntil } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const q = String(opt(it, "sirket") ?? "").trim();
  const guildId = it.guild_id ?? env.GUILD_ID;
  const curNow = now();

  if (q) {
    const comp = await resolveCompany(db, q, false);
    if (!comp || !comp.discord_channel_id) return reply("Aktif firma veya bağlı kanalı bulunamadı.");
    const runOne = installPartnerPanel(db, rest, guildId, comp, curNow).catch(() => {});
    if (waitUntil) waitUntil(runOne);
    else await runOne;
    return reply(`**${comp.name}** (<#${comp.discord_channel_id}>) kanalına sipariş paneli kuruldu ve kanal başlığına bağlantı eklendi ✅`);
  }

  const all = (await db.prepare("SELECT * FROM companies WHERE status='active' AND discord_channel_id IS NOT NULL ORDER BY name ASC LIMIT 99").all()).results;
  const pending = [];
  for (const c of all) {
    const has = await getSetting(db, `partner_panel_msg:${c.id}`);
    if (!has) pending.push(c);
  }
  const batch = pending.slice(0, 12);
  if (!batch.length) return reply("Tüm aktif firma kanallarında sipariş paneli zaten kurulu ✅ (Tek birini yenilemek için `sirket:` seçebilirsin.)");

  const runBatch = (async () => {
    for (const c of batch) {
      try { await installPartnerPanel(db, rest, guildId, c, curNow); } catch { }
    }
  })();
  if (waitUntil) waitUntil(runBatch);
  else await runBatch;

  const rem = pending.length - batch.length;
  return reply(rem > 0
    ? `${batch.length} firmanın kanalına sipariş paneli kuruluyor ✅ (Kalan ${rem} firma için \`/siparis-paneli\` komutunu tekrar çalıştır.)`
    : `Kalan tüm ${batch.length} firmanın kanalına sipariş paneli kuruluyor ✅`);
}

export async function handlePartnerButton(it, user, ctx, action, id) {
  const { db, env, rest, now, waitUntil } = ctx;
  const comp = await db.prepare("SELECT * FROM companies WHERE id=? AND status='active'").bind(Number(id) || 0).first();
  if (!comp) return reply("Bu firma artık aktif değil.");

  const isOp = await isOperatorOrApprover(it, user, ctx);
  if (!isOp && String(it.channel_id ?? "") !== String(comp.discord_channel_id ?? "")) {
    return reply("Bu buton yalnızca ilgili firmanın kendi kanalında kullanılabilir.");
  }

  if (action === "status") {
    const active = await db.prepare("SELECT * FROM orders WHERE company_id=? AND status='active' ORDER BY id DESC LIMIT 1").bind(comp.id).first();
    const unpaid = await db.prepare(`
      SELECT COALESCE(SUM(delivered_cartons), 0) AS cartons,
             SUM(CASE WHEN delivered_cartons IS NULL THEN 1 ELSE 0 END) AS null_cnt
      FROM dispatches
      WHERE company_id=? AND dispatch_type='partner' AND status='completed' AND verification='approved' AND payment_status='unpaid'
    `).bind(comp.id).first();

    const unpaidCartons = unpaid?.cartons ?? 0;
    const { totalFee, commLabel } = calcOrderFinancials(unpaidCartons, comp.commission_type, comp.commission_value);
    const nullNote = (unpaid?.null_cnt ?? 0) > 0 ? `\n⚠️ *(${unpaid.null_cnt} kayıtta koli miktarı eksik görünüyor)*` : "";

    const activeLine = active
      ? `🟢 **Açık Sipariş Var:** ${active.requested_cartons ? `${active.delivered_cartons} / ${active.requested_cartons} koli (Temsili)` : `${active.delivered_cartons} koli teslim edildi`}\nBaşlangıç: ${fmtTrDateTime(active.started_at)}`
      : "⚪ Şu an Canlı Panoda açık sipariş yok.";

    return {
      type: 4,
      data: {
        embeds: [{
          title: `📊 ${comp.name} — Sipariş Durumu`,
          color: active ? 0x2ecc71 : 0x64748b,
          fields: [
            { name: "Aktif Sipariş", value: activeLine },
            { name: "Ödenmemiş Dönem Toplamı", value: `**${unpaidCartons} koli** • Ödenecek Komisyon: **$${totalFee.toLocaleString("en-US")}** *(${commLabel})*${nullNote}` },
          ],
        }],
        flags: 64,
        allowed_mentions: { parse: [] },
      },
    };
  }

  if (action === "open") {
    const existing = await db.prepare("SELECT id FROM orders WHERE company_id=? AND status='active'").bind(comp.id).first();
    if (existing) return reply(`**${comp.name}** için zaten Canlı Panoda açık sipariş bulunuyor.`);
    return {
      type: 9,
      data: {
        custom_id: `partner_open:${comp.id}`,
        title: `${comp.name} — Sipariş Başlat`,
        components: [{
          type: 1,
          components: [{
            type: 4,
            custom_id: "miktar",
            label: "Tahmini Koli Miktarı (İsteğe Bağlı)",
            style: 1,
            required: false,
            placeholder: "Belli değilse boş bırakabilirsiniz (örn: 1500)",
          }],
        }],
      },
    };
  }

  if (action === "close") {
    const order = await db.prepare("SELECT * FROM orders WHERE company_id=? AND status='active' ORDER BY id DESC LIMIT 1").bind(comp.id).first();
    if (!order) return reply("Şu an kapatılacak açık bir sipariş yok.");
    return reply(await closeCompanyOrder(db, rest, order, user.id, now(), waitUntil));
  }

  return reply("Bilinmeyen işlem.");
}

export async function handlePartnerModal(it, user, ctx) {
  const { db, env, rest, now, waitUntil } = ctx;
  const [, id] = String(it.data?.custom_id ?? "").split(":");
  const comp = await db.prepare("SELECT * FROM companies WHERE id=? AND status='active'").bind(Number(id) || 0).first();
  if (!comp) return reply("Firma bulunamadı.");

  const isOp = await isOperatorOrApprover(it, user, ctx);
  if (!isOp && String(it.channel_id ?? "") !== String(comp.discord_channel_id ?? "")) {
    return reply("Bu işlem yalnızca ilgili firmanın kanalında yapılabilir.");
  }

  let rawQty = "";
  for (const row of it.data?.components ?? []) {
    for (const c of row.components ?? []) {
      if (c.custom_id === "miktar") rawQty = String(c.value ?? "").trim();
    }
  }

  let miktar = undefined;
  if (rawQty !== "") {
    const n = Number(rawQty);
    if (!Number.isInteger(n) || n < 1 || n > 1_000_000) return reply("Miktar boş bırakılabilir veya 1 ile 1.000.000 arasında tam sayı olmalı.");
    miktar = n;
  }

  const res = await openCompanyOrder(db, env, rest, comp, user.id, {
    miktar,
    notifyPartnerOpened: !isOp,
  }, now(), it.guild_id ?? env.GUILD_ID, waitUntil);

  return reply(res.message);
}

// ---------------------------------------------------------------- Haftalık Tahsilat Defteri (/hesap & /hesap-kapat)
function buildLedgerEmbed(comp, rows, paidBy = null, paidAt = null) {
  const cartons = rows.reduce((s, r) => s + (r.delivered_cartons ?? 0), 0);
  const nullCount = rows.filter((r) => r.delivered_cartons === null || r.delivered_cartons === undefined).length;
  const { baseTotal, totalFee, commLabel } = calcOrderFinancials(cartons, comp.commission_type, comp.commission_value);
  const paid = Boolean(paidBy);

  const visibleRows = rows.slice(0, 99);
  const descLines = [];
  let len = 0;
  for (const r of visibleRows) {
    const line = `• ${r.full_name}: **${r.delivered_cartons != null ? `${r.delivered_cartons} koli` : "Bilinmiyor"}** (${fmtTrDateTime(r.completed_at ?? r.started_at)})`;
    if (len + line.length + 1 > 3400) break;
    descLines.push(line);
    len += line.length + 1;
  }
  if (rows.length > descLines.length) {
    descLines.push(`... ve ${rows.length - descLines.length} kayıt daha (toplamda tümü dahil)`);
  }
  const nullWarn = nullCount > 0 ? `\n⚠️ **Uyarı:** ${nullCount} kayıtta koli miktarı eksik (0 sayıldı).` : "";

  return {
    embeds: [{
      title: `📒 Tahsilat Defteri — ${comp.name}`,
      description: `${descLines.join("\n") || "-"}${nullWarn}`,
      color: paid ? 0x2ecc71 : 0xf1c40f,
      fields: [
        { name: "İşletme Sahibi", value: comp.owner_name || "Belirtilmedi", inline: true },
        { name: "Sözleşme Komisyonu", value: commLabel, inline: true },
        { name: "Toplam Koli", value: `**${cartons} koli** (${rows.length} tur)`, inline: true },
        { name: "Teslimat Hacmi / Alınacak Komisyon", value: `Teslimat tutarı: $${baseTotal.toLocaleString("en-US")}\n**Ödenecek Komisyon: $${totalFee.toLocaleString("en-US")}**`, inline: false },
        { name: "Ödeme Durumu", value: paid ? `🟢 **ÖDEME ALINDI** (<@${paidBy}> • ${fmtTrDateTime(paidAt)})` : "🟡 **ÖDEME BEKLENİYOR**" },
      ],
      footer: { text: "The Velvet Logistics • Tahsilat Defteri" },
    }],
    components: paid ? [] : [{
      type: 1,
      components: [{ type: 2, style: 3, label: "💰 Ödeme Alındı (Hesabı Kapat)", custom_id: `hesap:paid:${comp.id}` }],
    }],
    flags: 0,
    allowed_mentions: { parse: [] },
  };
}

async function buildLedgerSummaryPayload(db, requestedPage = 0) {
  const summaries = (await db.prepare(`
    SELECT c.id, c.name, c.commission_type, c.commission_value,
           COUNT(d.id) AS cnt,
           COALESCE(SUM(d.delivered_cartons), 0) AS cartons,
           SUM(CASE WHEN d.delivered_cartons IS NULL THEN 1 ELSE 0 END) AS null_cnt,
           MAX(COALESCE(d.completed_at, d.started_at)) AS last_at
    FROM companies c
    JOIN dispatches d ON d.company_id = c.id
    WHERE d.dispatch_type='partner' AND d.status='completed' AND d.verification='approved' AND d.payment_status='unpaid'
    GROUP BY c.id
    HAVING cartons > 0 OR null_cnt > 0
    ORDER BY cartons DESC, c.name ASC
    LIMIT 99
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
  let totalNulls = 0;
  for (const s of summaries) {
    grandTotal += calcOrderFinancials(s.cartons, s.commission_type, s.commission_value).totalFee;
    grandCartons += s.cartons;
    totalNulls += (s.null_cnt ?? 0);
  }

  const totalPages = Math.max(1, Math.ceil(summaries.length / LEDGER_PAGE_SIZE));
  const page = Math.min(Math.max(0, Number(requestedPage) || 0), totalPages - 1);
  const pageItems = summaries.slice(page * LEDGER_PAGE_SIZE, (page + 1) * LEDGER_PAGE_SIZE);

  const pickOptions = [];
  const lines = pageItems.map((s) => {
    const { totalFee, commLabel } = calcOrderFinancials(s.cartons, s.commission_type, s.commission_value);
    const warn = (s.null_cnt ?? 0) > 0 ? ` ⚠️(${s.null_cnt} eksik)` : "";
    pickOptions.push({
      label: `${s.name} — ${s.cartons} koli ($${totalFee.toLocaleString("en-US")})`.slice(0, 100),
      description: `${s.cnt} tur • ${commLabel}`.slice(0, 100),
      value: String(s.id),
    });
    return `• **${s.name}**: **${s.cartons} koli** (${s.cnt} tur) → **$${totalFee.toLocaleString("en-US")}** *(${commLabel})*${warn} • Son: ${fmtTrDateTime(s.last_at)}`;
  });

  const components = [{
    type: 1,
    components: [{ type: 3, custom_id: "hesap:pick", placeholder: `Ödeme almak / detay görmek için firma seç${totalPages > 1 ? ` (${page + 1}/${totalPages})` : ""}...`, options: pickOptions }],
  }];
  if (totalPages > 1) {
    components.push({
      type: 1,
      components: [
        { type: 2, style: 2, label: "◀ Önceki", custom_id: `hesap:page:${page - 1}`, disabled: page <= 0 },
        { type: 2, style: 2, label: "Sonraki ▶", custom_id: `hesap:page:${page + 1}`, disabled: page >= totalPages - 1 },
      ],
    });
  }

  const nullNote = totalNulls > 0 ? `\n⚠️ *Toplam ${totalNulls} kayıtta koli miktarı eksik görünüyor.*` : "";
  const pageTitle = totalPages > 1 ? ` (Sayfa ${page + 1}/${totalPages})` : "";

  return {
    embeds: [{
      title: `📒 Tahsilat Defteri — Ödeme Bekleyenler (${summaries.length} Firma)${pageTitle}`,
      description: `${lines.join("\n").slice(0, 3400)}\n\n💰 **TOPLAM ALACAK (TÜM FİRMALAR): $${grandTotal.toLocaleString("en-US")} (${grandCartons} koli)**${nullNote}`,
      color: 0xf1c40f,
      footer: { text: "Ödeme almak için aşağıdan firmayı seçin." },
    }],
    components,
    flags: 0,
    allowed_mentions: { parse: [] },
  };
}

async function cmdHesap(it, user, ctx) {
  const { db, env } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  return { type: 4, data: await buildLedgerSummaryPayload(db, 0) };
}

async function settleCompanyAccount(db, rest, comp, userId, channelId, at) {
  const rows = (await db.prepare(`
    SELECT d.*, m.full_name
    FROM dispatches d JOIN members m ON m.id = d.member_id
    WHERE d.company_id=? AND d.dispatch_type='partner' AND d.status='completed' AND d.verification='approved' AND d.payment_status='unpaid'
    ORDER BY COALESCE(d.completed_at, d.started_at) DESC
  `).bind(comp.id).all()).results;
  if (!rows.length) return { ok: false, message: "Bu firmanın ödenmemiş borcu kalmamış." };

  await db.prepare(`
    UPDATE dispatches SET payment_status='paid', paid_by=?, paid_at=?
    WHERE company_id=? AND dispatch_type='partner' AND status='completed' AND verification='approved' AND payment_status='unpaid'
  `).bind(String(userId), at.toISOString(), comp.id).run();

  await db.prepare(`
    UPDATE orders SET payment_status='paid', paid_by=?, paid_at=?
    WHERE company_id=? AND status='completed' AND payment_status='pending'
  `).bind(String(userId), at.toISOString(), comp.id).run();

  await audit(db, at, userId, "company_payment_settled", `company:${comp.id}`, { company: comp.name, count: rows.length });
  const settledData = buildLedgerEmbed(comp, rows, userId, at.toISOString());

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
            { name: "Onaylayan ve Tarih", value: `<@${userId}> • ${fmtTrDateTime(at.toISOString())}`, inline: false },
          ],
          footer: { text: "The Velvet Logistics • Tahsilat Makbuzu" },
        }],
        allowed_mentions: { parse: [] },
      });
    } catch { }
  }

  const ledgerChan = await getSetting(db, "ledger_channel_id");
  if (ledgerChan && String(channelId ?? "") !== String(ledgerChan) && rest) {
    try {
      await rest("POST", `/channels/${ledgerChan}/messages`, { embeds: settledData.embeds, allowed_mentions: { parse: [] } });
    } catch { }
  }

  return { ok: true, data: settledData };
}

async function cmdHesapKapat(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const comp = await resolveCompany(db, opt(it, "sirket"), true);
  if (!comp) return reply("Firma bulunamadı.");

  const res = await settleCompanyAccount(db, rest, comp, user.id, it.channel_id, now());
  if (!res.ok) return reply(res.message);
  return { type: 4, data: res.data };
}

async function cmdPanoYenile(it, user, ctx) {
  const { db, env, rest, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");
  const chan = await getSetting(db, "board_channel_id");
  if (!chan) return reply("Önce #teslimat-bildir kanalında `/kanal-ayarla amac:Teslimat Bildir & Canlı Pano` çalıştır.");
  await refreshLiveBoard(db, rest, now(), true);
  return reply("Canlı Sevkiyat Panosu yenilendi ✅");
}

export async function handleOrderCommand(it, user, ctx) {
  switch (it.data?.name) {
    case "siparis-ac": return cmdSiparisAc(it, user, ctx);
    case "siparis-oncelik": return cmdSiparisOncelik(it, user, ctx);
    case "siparis-kapat": return cmdSiparisKapat(it, user, ctx);
    case "siparis-iptal": return cmdSiparisIptal(it, user, ctx);
    case "siparisler": return cmdSiparisler(it, user, ctx);
    case "hesap": return cmdHesap(it, user, ctx);
    case "hesap-kapat": return cmdHesapKapat(it, user, ctx);
    case "pano-yenile": return cmdPanoYenile(it, user, ctx);
    case "siparis-paneli": return cmdSiparisPaneli(it, user, ctx);
    default: return null;
  }
}

export async function handleOrderButton(it, user, ctx, action, id) {
  const { db, env, rest, now } = ctx;
  if (!(await isApprover(db, env, user.id))) return reply("Bu işlem için yetkin yok.");

  if (action === "list") {
    return { type: 4, data: await buildLedgerSummaryPayload(db, 0) };
  }

  if (action === "page") {
    return { type: 7, data: await buildLedgerSummaryPayload(db, Number(id) || 0) };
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
  const res = await settleCompanyAccount(db, rest, comp, user.id, it.channel_id, now());
  if (!res.ok) return reply(res.message);
  return { type: 7, data: res.data };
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

export async function adjustOrderCartons(db, rest, orderId, delta, now = new Date()) {
  if (!orderId || !delta) return;
  await db.prepare("UPDATE orders SET delivered_cartons = MAX(0, delivered_cartons + ?) WHERE id=?")
    .bind(delta, orderId).run();
  await refreshLiveBoard(db, rest, now);
}
