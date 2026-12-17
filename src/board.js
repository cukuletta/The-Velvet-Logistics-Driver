// #teslimat-bildir kanalındaki [📦 Teslimat Bildir] ve [❓ Nasıl Çalışır?] buton akışı.
import { createManualDispatch, getDriverCurrentCounter } from "./dispatches.js";

const reply = (content) => ({ type: 4, data: { content, flags: 64 } });
const draftKey = (uid) => `board_draft:${uid}`;

const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value ?? null;
async function setSetting(db, now, key, value) {
  await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(key, value, now.toISOString()).run();
}

async function findDriverMember(db, user, now) {
  const uname = String(user.username ?? "").trim().replace(/^@/, "").toLowerCase();
  let member = await db.prepare("SELECT * FROM members WHERE discord_id=? AND status!='archived'").bind(String(user.id)).first();
  if (!member && uname) {
    member = await db.prepare("SELECT * FROM members WHERE discord_id IS NULL AND lower(discord_username)=? AND status!='archived'").bind(uname).first();
    if (member) {
      await db.prepare("UPDATE members SET discord_id=?, status='active', activated_at=COALESCE(activated_at,?) WHERE id=?")
        .bind(String(user.id), now.toISOString(), member.id).run();
    }
  }
  return member;
}

async function buildPickerPayload(db, member, draft) {
  const counter = await getDriverCurrentCounter(db, member.id, member.counter_baseline);
  const vehicles = (await db.prepare("SELECT vehicle_code, display_name, capacity_cartons, min_deliveries FROM vehicles WHERE active=1 ORDER BY capacity_cartons ASC, min_deliveries ASC LIMIT 25").all()).results;
  const activeOrders = (await db.prepare("SELECT company_id FROM orders WHERE status='active'").all()).results;
  const activeSet = new Set(activeOrders.map((o) => Number(o.company_id)));
  const companies = (await db.prepare("SELECT id, name FROM companies WHERE status='active' ORDER BY name ASC").all()).results
    .sort((a, b) => (activeSet.has(b.id) ? 1 : 0) - (activeSet.has(a.id) ? 1 : 0) || a.name.localeCompare(b.name, "tr"))
    .slice(0, 24);

  const vehOptions = vehicles.map((v) => ({
    label: `${counter < v.min_deliveries ? "🔒 " : ""}${v.display_name} (${v.capacity_cartons} koli)`.slice(0, 100),
    description: v.min_deliveries > 0 ? `Gereken: ${v.min_deliveries}+ teslimat` : "Başlangıç seviyesi",
    value: v.vehicle_code,
    default: draft.vehicle_code === v.vehicle_code,
  }));

  const compOptions = [
    ...companies.map((c) => ({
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

  const selVeh = vehicles.find((v) => v.vehicle_code === draft.vehicle_code);
  const selCompName = draft.target === "free_market"
    ? "🌐 Serbest Piyasa"
    : (companies.find((c) => String(c.id) === draft.target)?.name ?? "Henüz seçilmedi");

  return {
    embeds: [{
      title: "📦 Manuel Teslimat Bildirimi",
      description: `Merhaba **${member.full_name}** (Sayacın: **${counter}**)\nAşağıdan aracını ve teslimat yaptığın firmayı seçip **Koli ve Saatleri Gir** butonuna bas.`,
      color: 0x2ecc71,
      fields: [
        { name: "Seçilen Araç", value: selVeh ? `${selVeh.display_name} (${selVeh.capacity_cartons} koli)` : "Henüz seçilmedi", inline: true },
        { name: "Seçilen Hedef", value: selCompName, inline: true },
      ],
    }],
    components: [
      { type: 1, components: [{ type: 3, custom_id: "board:veh", placeholder: "1. Kullandığın aracı seç...", options: vehOptions }] },
      { type: 1, components: [{ type: 3, custom_id: "board:comp", placeholder: "2. Firma veya Serbest Piyasa seç...", options: compOptions }] },
      { type: 1, components: [{ type: 2, style: 3, label: "📝 Koli ve Saatleri Gir →", custom_id: "board:next" }] },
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
      "**🚚 Velvet Logistics — Nasıl Çalışır?**\n\n" +
      "1️⃣ **ELD Tableti Kullanıyorsan:** `#velvet-eld` kanalından programı indirip kur, sürüşe çıkarken **Turu Başlat**'a bas, bitince **Turu Bitir**'e bas.\n" +
      "2️⃣ **Program İndirmeden Bildireceksen:** Bu kanaldaki yeşil **📦 Teslimat Bildir** butonuna bas → aracını ve firmayı seç → koli ve saatleri yaz.\n" +
      "3️⃣ **Sipariş Takibi:** Hangi firmada açık sipariş olduğunu hemen üstteki **Canlı Pano**'da görürsün. Sipariş yoksa **Serbest Piyasa** çalışabilirsin.\n" +
      "4️⃣ **Araç Seviyeleri:** 0+ (5 koli) • 25+ (8 koli) • 100+ (12 koli) • 250+ (15 koli) • 500+ (20 koli) • 1000+ (30 koli)"
    );
  }

  const member = await findDriverMember(db, user, curNow);
  if (!member) return reply("Kadroda kaydın bulunamadı. Önce yöneticiden `/sofor-ekle` ile seni eklemesini iste.");

  if (action === "report") {
    const draft = { vehicle_code: null, target: null };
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
  const member = await findDriverMember(db, user, curNow);
  if (!member) return reply("Kadroda kaydın bulunamadı.");

  const rawDraft = await getSetting(db, draftKey(user.id));
  const draft = rawDraft ? (() => { try { return JSON.parse(rawDraft); } catch { return null; } })() : null;
  if (!draft?.vehicle_code || !draft?.target) {
    return reply("Seçim süresi dolmuş, lütfen tekrar **📦 Teslimat Bildir** butonuna bas.");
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
  }
  return reply(res.message);
}
