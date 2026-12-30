// #teslimat-bildir kanalındaki [Teslimat Bildir] (99 firma sayfalı) ve [Nasıl Çalışır?] akışı.
import { createManualDispatch, findOrAutoRegisterDriver } from "./dispatches.js";

const reply = (content) => ({ type: 4, data: { content, flags: 64 } });
const draftKey = (uid) => `board_draft:${uid}`;
const PAGE_SIZE = 24;

const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value ?? null;
async function setSetting(db, now, key, value) {
  await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(key, value, now.toISOString()).run();
}

async function buildPickerPayload(db, member, draft) {
  const vehicles = (await db.prepare("SELECT vehicle_code, display_name, capacity_cartons FROM vehicles WHERE active=1 ORDER BY capacity_cartons ASC LIMIT 25").all()).results;
  const activeOrders = (await db.prepare("SELECT company_id FROM orders WHERE status='active'").all()).results;
  const activeSet = new Set(activeOrders.map((o) => Number(o.company_id)));
  const companies = (await db.prepare("SELECT id, name FROM companies WHERE status='active' ORDER BY name ASC LIMIT 99").all()).results
    .sort((a, b) => (activeSet.has(b.id) ? 1 : 0) - (activeSet.has(a.id) ? 1 : 0) || a.name.localeCompare(b.name, "tr"));

  const totalPages = Math.max(1, Math.ceil(companies.length / PAGE_SIZE));
  const page = Math.min(Math.max(0, Number(draft.page) || 0), totalPages - 1);
  const pageSlice = companies.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const vehOptions = vehicles.map((v) => ({
    label: `${v.display_name} (${v.capacity_cartons} koli)`.slice(0, 100),
    description: `Maks. kapasite: ${v.capacity_cartons} koli`,
    value: v.vehicle_code,
    default: draft.vehicle_code === v.vehicle_code,
  }));

  const compOptions = [
    ...pageSlice.map((c) => ({
      label: `${activeSet.has(c.id) ? "🟢 " : "🏢 "}${c.name}`.slice(0, 100),
      description: activeSet.has(c.id) ? "Şu an açık sipariş var" : "Anlaşmalı iş ortağı",
      value: String(c.id),
      default: draft.target === String(c.id),
    })),
    {
      label: "🌐 Serbest Piyasa (Diğer İşletme)",
      description: "Anlaşmalı firma dışında teslimat yaptım",
      value: "free_market",
      default: draft.target === "free_market",
    },
  ];

  const actionRow = [];
  if (totalPages > 1) {
    actionRow.push(
      { type: 2, style: 2, label: "◀ Önceki", custom_id: "board:cprev", disabled: page <= 0 },
      { type: 2, style: 2, label: "Sonraki ▶", custom_id: "board:cnext", disabled: page >= totalPages - 1 }
    );
  }
  actionRow.push({ type: 2, style: 3, label: "📝 Koli ve Saatleri Gir →", custom_id: "board:next" });

  const selVeh = vehicles.find((v) => v.vehicle_code === draft.vehicle_code);
  const selCompName = draft.target === "free_market"
    ? "🌐 Serbest Piyasa"
    : (companies.find((c) => String(c.id) === draft.target)?.name ?? "Henüz seçilmedi");

  const pageHint = totalPages > 1 ? ` • Firma Sayfası ${page + 1}/${totalPages}` : "";
  return {
    embeds: [{
      title: "📦 Manuel Teslimat Bildirimi",
      description: `Merhaba **${member.full_name}**\nAşağıdan aracını ve teslimat yaptığın firmayı seçip **Koli ve Saatleri Gir** butonuna bas.${pageHint}`,
      color: 0x2ecc71,
      fields: [
        { name: "Seçilen Araç", value: selVeh ? `${selVeh.display_name} (${selVeh.capacity_cartons} koli)` : "Henüz seçilmedi", inline: true },
        { name: "Seçilen Hedef", value: selCompName, inline: true },
      ],
    }],
    components: [
      { type: 1, components: [{ type: 3, custom_id: "board:veh", placeholder: "1. Kullandığın aracı seç...", options: vehOptions }] },
      { type: 1, components: [{ type: 3, custom_id: "board:comp", placeholder: `2. Firma veya Serbest Piyasa seç${totalPages > 1 ? ` (${page + 1}/${totalPages})` : ""}...`, options: compOptions }] },
      { type: 1, components: actionRow },
    ],
    flags: 64,
    allowed_mentions: { parse: [] },
  };
}

export async function handleBoardButton(it, user, ctx, action) {
  const { db, now } = ctx;
  const curNow = now();

  if (action === "help") {
    return reply(
      "**Velvet Logistics — Nasıl Çalışır?**\n\n" +
      "**Otomatik ELD programı:** `#velvet-eld` kanalından programı indir ve giriş yap, sürüşe çıkarken aracını ve firmayı seçip **Turu Başlat**'a bas, iş sonu **Turu Bitir**' bas ve çıkan tabloyu Evet ile onayla.\n" +
      "**Discord üzerinden log:** Bu kanaldaki **Teslimat Bildir** butonuna bas → aracını ve firmayı seç → koli ve saatleri yaz. Otomatik şekilde göndermek istersen programı kullanabilirsin.\n" +
      "**Sipariş Takibi:** Hangi firmada açık sipariş olduğunu hemen üstteki **Canlı Pano**'da görürsün. Sipariş gözükmüyorsa, oyun içindeki listeyi kontrol et."\n" +
      "**Bilgilendirme:** Sunucu yönetimi avantaj sağlayan 3. parti uygulamalara karşıdır, Velvet ELD uygulaması **chatlog parser** olarak trucker sistemine ait sistemsel mesajları okur ve başlangıç+bitiş saatiniz ile koli sayınızı hesaplar. İndirme zorunluluğunuz yoktur, tercihinize bağlıdır. Açık kaynaktır, virüs içermez. Dilerseniz Virustotal atabilirsiniz."
    );
  }

  const found = await findOrAutoRegisterDriver(it, user, ctx);
  if (found.error) return reply(found.error);
  const member = found.member;

  if (action === "report") {
    const draft = { vehicle_code: null, target: null, page: 0 };
    await setSetting(db, curNow, draftKey(user.id), JSON.stringify(draft));
    return { type: 4, data: await buildPickerPayload(db, member, draft) };
  }

  const rawDraft = await getSetting(db, draftKey(user.id));
  const draft = rawDraft ? (() => { try { return JSON.parse(rawDraft); } catch { return {}; } })() : {};

  if (action === "veh") {
    draft.vehicle_code = it.data?.values?.[0] ?? null;
    await setSetting(db, curNow, draftKey(user.id), JSON.stringify(draft));
    return { type: 7, data: await buildPickerPayload(db, member, draft) };
  }

  if (action === "comp") {
    draft.target = it.data?.values?.[0] ?? null;
    await setSetting(db, curNow, draftKey(user.id), JSON.stringify(draft));
    return { type: 7, data: await buildPickerPayload(db, member, draft) };
  }

  if (action === "cprev" || action === "cnext") {
    draft.page = Math.max(0, (Number(draft.page) || 0) + (action === "cnext" ? 1 : -1));
    await setSetting(db, curNow, draftKey(user.id), JSON.stringify(draft));
    return { type: 7, data: await buildPickerPayload(db, member, draft) };
  }

  if (action === "next") {
    if (!draft.vehicle_code || !draft.target) {
      return reply("Lütfen önce yukarıdaki menülerden **Araç** ve **Firma / Hedef** seç.");
    }
    const components = [];
    if (draft.target === "free_market") {
      components.push({
        type: 1,
        components: [{ type: 4, custom_id: "destination_name", label: "Teslimat Yapılan İşletme Adı", style: 1, required: true, placeholder: "Örn: 24/7 Market" }],
      });
    }
    components.push(
      { type: 1, components: [{ type: 4, custom_id: "koli", label: "Teslim Edilen Toplam Koli Sayısı", style: 1, required: true, placeholder: "Örn: 20" }] },
      { type: 1, components: [{ type: 4, custom_id: "baslangic_saati", label: "Başlangıç Saati", style: 1, required: true, placeholder: "Örn: 21:02 veya 21.02" }] },
      { type: 1, components: [{ type: 4, custom_id: "bitis_saati", label: "Bitiş Saati", style: 1, required: true, placeholder: "Örn: 21:15 veya 21.15" }] }
    );
    return {
      type: 9,
      data: { custom_id: "board_submit", title: "Teslimat Bilgilerini Gir", components },
    };
  }

  return reply("Bilinmeyen işlem.");
}

export async function handleBoardModal(it, user, ctx) {
  const { db, rest, now } = ctx;
  const curNow = now();
  const found = await findOrAutoRegisterDriver(it, user, ctx);
  if (found.error) return reply(found.error);
  const member = found.member;

  const rawDraft = await getSetting(db, draftKey(user.id));
  const draft = rawDraft ? (() => { try { return JSON.parse(rawDraft); } catch { return null; } })() : null;
  if (!draft?.vehicle_code || !draft?.target) {
    return reply("Seçim süresi dolmuş, eğer loglar kanala işlenmediyse lütfen tekrar **Teslimat Bildir** butonuna bas.");
  }

  const fields = {};
  for (const row of it.data?.components ?? []) {
    for (const c of row.components ?? []) fields[c.custom_id] = String(c.value ?? "").trim();
  }

  const hedef = draft.target === "free_market" ? (fields.destination_name ?? "") : draft.target;
  const res = await createManualDispatch(db, rest, member, String(user.id), {
    arac: draft.vehicle_code,
    hedef,
    koli: Number(fields.koli),
    baslangic_saati: fields.baslangic_saati,
    bitis_saati: fields.bitis_saati,
  }, curNow);

  if (res.ok) {
    await db.prepare("DELETE FROM settings WHERE key=?").bind(draftKey(user.id)).run();
    return { type: 7, data: { content: res.message, embeds: [], components: [] } };
  }
  return reply(res.message);
}
