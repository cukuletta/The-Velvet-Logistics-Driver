// Discord ile konuşan küçük yardımcılar: imza doğrulama ve REST istemcisi.
const enc = new TextEncoder();

function fromHex(h) {
  if (typeof h !== "string" || h.length % 2 || !/^[0-9a-f]*$/i.test(h)) throw new Error("geçersiz hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function importKey(publicKeyHex) {
  const raw = fromHex(publicKeyHex);
  try {
    return { key: await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]), algo: "Ed25519" };
  } catch {
    // Cloudflare'ın eski adlandırması
    const key = await crypto.subtle.importKey("raw", raw, { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }, false, ["verify"]);
    return { key, algo: "NODE-ED25519" };
  }
}

/** Discord'un her istekte gönderdiği Ed25519 imzasını doğrular. Hata olursa false döner. */
export async function verifySignature(publicKeyHex, signatureHex, timestamp, body) {
  try {
    const { key, algo } = await importKey(publicKeyHex);
    return await crypto.subtle.verify(algo, key, fromHex(signatureHex), enc.encode(String(timestamp) + body));
  } catch {
    return false;
  }
}

/** Discord REST istemcisi: rest("POST", "/channels/ID/messages", {…}) */
export function discordRest(env, fetchImpl = fetch) {
  return async (method, path, body) => {
    const res = await fetchImpl(`https://discord.com/api/v10${path}`, {
      method,
      headers: {
        Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        "Content-Type": "application/json",
        "User-Agent": "VelvetDriverAPI (private, 0.1)",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) throw new Error(`Discord ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json();
  };
}
