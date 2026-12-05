// Windows programı hazır olmadan kayıt akışını denemek için basit sayfa (yalnızca ENABLE_TEST_PAGE=1 iken açık).
export const TEST_PAGE = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Velvet Driver - Kayıt Testi</title>
<style>body{font:16px system-ui;max-width:520px;margin:2rem auto;padding:0 1rem;color:#1b2330}label{display:block;margin:.8rem 0 .2rem;font-weight:600}
input,button{font:inherit;padding:.5rem;width:100%;box-sizing:border-box}button{margin-top:1rem;background:#0f6b5c;color:#fff;border:0;border-radius:6px;cursor:pointer}
#out{margin-top:1.2rem;padding:1rem;background:#f3f5f7;border-radius:6px;white-space:pre-wrap}code{font-size:1.4em;font-weight:700}</style>
<h1>Kayıt testi</h1><p>Gerçek program yerine geçer. Bu sayfa yalnızca test içindir.</p>
<label>Ad Soyad</label><input id="n" placeholder="Alex Smith">
<label>Discord kullanıcı adı</label><input id="u" placeholder="yetmezbey">
<label>Güncel teslimat sayacı (Oyunda /truckerlevels &gt; üstteki teslimat rakamı)</label><input id="c" inputmode="numeric" placeholder="1087">
<button id="go">Kayıt başlat</button><div id="out" hidden></div>
<script>
const out=document.getElementById('out');const show=t=>{out.hidden=false;out.innerHTML=t};
document.getElementById('go').onclick=async()=>{
  const r=await fetch('/api/register/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({full_name:n.value,discord_username:u.value,counter:c.value})});
  const j=await r.json();if(!r.ok){show('Hata: '+j.error);return}
  show('Discord\\'da şu komutu yaz:<br><code>/kayit kod:'+j.code+'</code><br><br>Durum: bekleniyor…');
  const t=setInterval(async()=>{const s=await fetch('/api/register/status?id='+j.registration_id,{headers:{authorization:'Bearer '+j.poll_secret}});
    const d=await s.json();const m={awaiting_discord:'Discord komutu bekleniyor…',pending:'Yönetici onayı bekleniyor…',approved:'ONAYLANDI ✓ (cihaz anahtarı alındı)',rejected:'REDDEDİLDİ',expired:'Kodun süresi doldu'};
    show('Kod: <code>'+j.code+'</code><br><br>Durum: '+(m[d.status]||d.status));if(['approved','rejected','expired'].includes(d.status))clearInterval(t)},4000)}
</script></html>`;
