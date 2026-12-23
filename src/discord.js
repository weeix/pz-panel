const API = "https://discord.com/api/v10";

export async function discord(path, init = {}) {
  const res = await fetch(API + path, { ...init, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw Object.assign(new Error(`Discord ${res.status}: ${await res.text()}`), { status: res.status });
  return res.json();
}

export const asJson = (method, data) => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(data),
});

export const asBot = (env, path, init = {}) =>
  discord(path, { ...init, headers: { ...init.headers, authorization: `Bot ${env.DISCORD_BOT_TOKEN}` } });

// The bot token is enough to find out who the application is and who owns it.
// Kept per isolate: a new token means a new deployment, which starts new isolates.
let app;
export async function getApp(env) {
  if (!app) {
    const a = await asBot(env, "/applications/@me");
    app = { id: a.id, publicKey: a.verify_key, ownerId: a.team?.owner_user_id ?? a.owner.id };
  }
  return app;
}

// View Channels and Send Messages are all the bot needs.
export const inviteUrl = (appId) => `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot+applications.commands&permissions=3072`;

export const post = (env, channelId, content) =>
  asBot(env, `/channels/${channelId}/messages`, asJson("POST", { content, allowed_mentions: { parse: [] } }));

// No access, or it does not exist: trying again will not help.
export const unreachable = (e) => e.status === 403 || e.status === 404;

// One broken room must not silence the others, so this throws only when no room
// got the message and a retry could still deliver it.
export async function broadcast(env, servers, content) {
  const rooms = Object.values(servers);
  const results = await Promise.allSettled(rooms.map((s) => post(env, s.channelId, content)));
  const errors = results.filter((r) => r.status === "rejected").map((r) => r.reason);
  errors.forEach((e) => console.error(e));
  const temporary = errors.find((e) => !unreachable(e));
  if (temporary && errors.length === rooms.length) throw temporary;
}
