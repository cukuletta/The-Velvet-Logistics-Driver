// Yönetim komutları: yetki (sahip + max 3 yönetici), kadro, rütbe, araç ve iş ortağı yönetimi.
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
      { type: 4, name: "sayac", description: "Teslimat sayacı (isteğe bağlı)", required: false },
    ],
  },
  {
    name: "sofor-duzenle", type: 1, description: "(Yönetim) Mevcut şoför bilgilerini düzenle",
    options: [
      { type: 3, name: "sofor", description: "Şoför seç", required: true, autocomplete: true },
      { type: 3, name: "yeni_ad", description: "Yeni ad soyad", required: false },
      { type: 6, name: "kullanici", description: "Yeni Discord kullanıcısı", required: false },
      { type: 3, name: "kullanici_adi", description: "Yeni Discord kullanıcı adı", required: false },
      { type: 4, name: "sayac", description: "Başlangıç teslimat sayacı", required: false },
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
    name: "soforler", type: 1, description: "Şoför kadrosunu listele",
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
  { name: "araclar", type: 1, description: "Şirket araçlarını, kapasitelerini ve seviye şartlarını göster" },
  {
    name: "arac-ekle", type: 1, description: "(Sahip) Sisteme yeni araç ekle",
    options: [
      { type: 3, name: "ad", description: "Araç adı (örn: Packer)", required: true },
      { type: 4, name: "kapasite", description: "Maksimum kasa/koli kapasitesi", required: true },
      { type: 4, name: "gerekli_teslimat", description: "Gereken min. teslimat sayısı (varsayılan 0)", required: false },
    ],
  },
  {
    name: "arac-kaldir", type: 1, description: "(Sahip) Aracı kullanımdan kaldır (geçmiş silinmez)",
    options: [{ type: 3, name: "arac", description: "Kaldırılacak araç", required: true, autocomplete: true }],
  },
  {
    name: "sirket-ekle", type: 1, description: "(Sahip) İş ortağı firma ve kanalını tanımla",
    options: [
      { type: 3, name: "ad", description: "Örn: Torque Garage", required: true },
      { type: 7, name: "kanal", description: "İş ortağı metin kanalı", required: true, channel_types: [0] },
    ],
  },
  {
    name: "sirket-tamamla", type: 1, description: "(Sahip) İş ortağı sevkiyatını tamamlandı işaretle",
    options: [{ type: 3, name: "sirket", description: "Tamamlanan iş ortağı", required: true, autocomplete: true }],
  },
  { name: "sirketler", type: 1, description: "Kayıtlı iş ortaklarını ve kanallarını listele" },
  {
    name: "kategori-ayarla", type: 1, description: "(Sahip) Aktif / Tamamlanmış Sevkiyatlar kategorisini tanımla",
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
const replyEmbed = (embed, ephemeral = true) => ({ type: 4, data: { embeds: [embed], flags: ephemeral ? 64 : 0, allowed_mentions: { parse: [] } } });
const opt = (it, name) => it.data?.options?.find((o) => o.name === name)?.value;
const normUsername = (s) => String(s ?? "").trim().replace(/^@/, "").toLowerCase();
const isOwner = (env, id) => String(id) === String(env.OWNER_DISCORD_ID);

async function isApprover(db, env, id) {
  if (isOwner(env, id)) return true;
  return !!(await db.prepare("SELECT 1 AS x FROM managers WHERE discord_id=?").bind(String(id)).first());
}

async function audit(db, now, actor, action, target, details) {
  await db.prepare("INSERT INTO audit_log (ts, actor, action, target, details) VALUES (?,?,?,?,?)")
    .bind(now.toISOString(), String(actor), action, target ?? null, details ? JSON.stringify(details) : null).run();
}

const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value ?? null;
async function setSetting(db, now, key, value) {
  await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(key, value, now.toISOString()).run();
}

function validateFullName(raw) {
  const name = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > 60 || !/^[\p{L}][\p{L} .'-]*$/u.test(name))
    return { ok: false, error: "Ad soyad 3-60 karakter olmalı ve yalnızca harf içermeli." };
  if (!name.includes(" ")) return { ok: false, error: "Ad ve soyadı birlikte yazın." };
  return { ok: true, value: name };
}

function slugCode(name) {
