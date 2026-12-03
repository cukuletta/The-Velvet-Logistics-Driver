# Velvet Driver API (v0.1) - Kayıt ve Onay Sunucusu

Şoför programının kaydını alır, yönetimin Discord'da Onayla/Reddet düğmeleriyle karar vermesini sağlar,
onaylanan şoföre cihaz anahtarı verir. Ücretsiz Cloudflare planında çalışacak şekilde yazıldı.

## Kurulum (sırayla; takılırsan o ekranın görüntüsünü gönder)

**1. Dosyaları GitHub'a yükle.** Zip'i bilgisayarında aç. GitHub'da `Velvet Logistics-Driver` deposunu aç,
"Add file" -> "Upload files". Klasörün **içindekileri** (src, test, schema.sql, wrangler.toml ...) sürükle,
"Commit changes" de. (Zip dosyasının kendisini yükleme. Depo **Private** kalsın.)

**2. D1 veritabanı oluştur.** Cloudflare paneli -> Storage & Databases -> D1 SQL Database -> Create database.
Adı `velvet-driver`. Oluşunca sayfadaki **Database ID** değerini kopyala.

**3. Şemayı çalıştır.** Aynı veritabanı sayfasında "Console" sekmesi: `schema.sql` dosyasının tamamını yapıştırıp çalıştır.
Hata verirse dosyayı iki üç parçaya bölüp sırayla çalıştır. Sonra `SELECT name FROM ranks;` yaz: 9 rütbe görmelisin.

**4. database_id'yi yaz.** GitHub'da `wrangler.toml` dosyasını aç, kalem simgesiyle düzenle,
`BURAYA-D1-VERITABANI-ID-YAZILACAK` yerine kopyaladığın ID'yi yapıştır, commit et.

**5. Cloudflare'a bağla.** Workers & Pages -> Create application -> "Import a repository" (GitHub) ->
`Velvet Logistics-Driver` -> Deploy command `npx wrangler deploy` kalsın, Build command boş -> Save and Deploy.
Bitince Worker adresini not al: `https://velvet-driver-api.<senin-adın>.workers.dev`

**6. Gizli değerleri gir.** Worker -> Settings -> Variables and Secrets -> Add (tipi **Secret**):
- `DISCORD_BOT_TOKEN`: Discord Developer Portal -> uygulaman -> Bot -> Reset Token -> kopyala, buraya yapıştır.
  **Bu değeri kimseye ve bana yazma.**
- `SETUP_KEY`: kendi uydurduğun uzun bir parola (en az 20 karakter).
Kaydet ve yeniden yayınla (Deploy).

**7. Discord'a adresi tanıt.** Developer Portal -> uygulaman -> General Information -> **Interactions Endpoint URL**:
`https://velvet-driver-api.<senin-adın>.workers.dev/interactions` -> Save. "Başarılı" demeli.

**8. Komutları kaydet.** Tarayıcıda aç: `https://velvet-driver-api.<senin-adın>.workers.dev/setup?key=SETUP_KEY_DEĞERİN`
`{"registered":["kayit","kanal-ayarla"]}` görmelisin. (Komutlar Discord'da görünmezse botu `applications.commands`
yetkisiyle yeniden davet et.)

**9. Onay kanalını ayarla.** Test sunucusunda **#bot-kontrol** kanalında `/kanal-ayarla amac:Kayıt onayları` yaz.

**10. Dene.** `https://velvet-driver-api.<senin-adın>.workers.dev/test-kayit` sayfasını aç, formu doldur
(kendi Discord kullanıcı adınla), çıkan `/kayit kod:XXXX-XXXX` komutunu Discord'da yaz.
#bot-kontrol'e bir kayıt kutusu düşer; Onayla'ya bas; sayfa "ONAYLANDI" göstermeli.

## Güvenlik notları
- Gerçek sunucuya geçerken `wrangler.toml` içinde `ENABLE_TEST_PAGE` değerini `"0"` yap, `GUILD_ID` değerini güncelle,
  `SETUP_KEY` secret'ını sil veya değiştir.
- Cihaz anahtarının kendisi saklanmaz, yalnızca özeti (SHA-256) tutulur ve şoföre tek sefer gösterilir.
- Yetki: onay verebilenler sahip (OWNER_DISCORD_ID) ve `managers` tablosundakiler (en fazla 3; yönetim komutları sonraki adımda).

## Testler (geliştirici için)
`npm test` (Node 22+). D1 yerine SQLite, Discord yerine sahte istemci kullanılır; gerçek Cloudflare'da ilk yayında
küçük farklar çıkabilir.
