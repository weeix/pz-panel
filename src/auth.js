const enc = new TextEncoder();
const hex = (s) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

const hmacKey = (secret) =>
  crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

export async function seal(data, secret) {
  const body = encodeURIComponent(JSON.stringify(data));
  return `${body}.${toHex(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body)))}`;
}

export async function unseal(token, secret, now) {
  const [, body, sig] = (token ?? "").match(/^(.*)\.([0-9a-f]{64})$/) ?? []; // names may contain dots
  if (!sig || !(await crypto.subtle.verify("HMAC", await hmacKey(secret), hex(sig), enc.encode(body)))) return null;
  const data = JSON.parse(decodeURIComponent(body));
  return data.exp > now ? data : null;
}

export async function verifyDiscord(request, body, publicKey) {
  const sig = request.headers.get("x-signature-ed25519") ?? "";
  const ts = request.headers.get("x-signature-timestamp") ?? "";
  if (!/^[0-9a-f]{128}$/i.test(sig)) return false; // workerd throws on a wrong-length signature
  const key = await crypto.subtle.importKey("raw", hex(publicKey), { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "Ed25519" }, key, hex(sig), enc.encode(ts + body));
}

export async function sameSecret(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s ?? ""))));
  return toHex(x) === toHex(y);
}

// Discord never lists @everyone in member.roles; its role ID equals the server ID.
export const allowed = (roles, roleId, serverId) => roleId === serverId || roles.includes(roleId);
