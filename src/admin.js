import { asBot, getApp, inviteUrl, post, unreachable } from "./discord.js";
import { TEXT } from "./text.js";

const byPosition = (a, b) => a.position - b.position;
const idAndName = ({ id, name }) => ({ id, name });
const invalid = () => Response.json({ error: "invalid" }, { status: 400 });

async function choices(env, id) {
  const [channels, roles] = await Promise.all([asBot(env, `/guilds/${id}/channels`), asBot(env, `/guilds/${id}/roles`)]);
  return {
    channels: channels.filter((c) => c.type === 0).sort(byPosition).map(idAndName),
    roles: roles.filter((r) => !r.managed).sort(byPosition).map(idAndName), // @everyone comes first
  };
}

// Anyone can invite a public bot, and each server costs two of the 50 requests that Cloudflare's free plan allows.
// shortcut: servers in use come first and only 20 are shown, add paging if someone needs more.
const SHOWN = 20;

async function list(env, saved) {
  const guilds = await asBot(env, "/users/@me/guilds");
  const left = Object.keys(saved).filter((id) => !guilds.some((g) => g.id === id));
  const shown = guilds.toSorted((a, b) => (b.id in saved) - (a.id in saved)).slice(0, SHOWN);
  const none = (e) => (console.error(e), { channels: [], roles: [] });
  return Promise.all([
    ...shown.map(async ({ id, name }) => ({ id, name, ...(await choices(env, id).catch(none)), ...saved[id] })),
    ...left.map((id) => ({ id, name: null, ...saved[id] })),
  ]);
}

// Only accept a server the bot is in, and a room and role that belong to that server.
async function valid(env, { id, channelId, roleId }) {
  const guilds = await asBot(env, "/users/@me/guilds");
  if (!guilds.some((g) => g.id === id)) return false;
  const { channels, roles } = await choices(env, id);
  return channels.some((c) => c.id === channelId) && roles.some((r) => r.id === roleId);
}

const validSettings = ({ name, host, port, lang, autoStop }) =>
  typeof name === "string" && name.length > 0 && name.length <= 60 &&
  typeof host === "string" && /^[\w.:-]{0,253}$/.test(host) &&
  Number.isInteger(port) && port > 0 && port < 65536 &&
  Object.hasOwn(TEXT, lang) &&
  typeof autoStop === "boolean";

export async function admin(route, request, env, panel) {
  if (route === "GET /api/admin") {
    const invite = inviteUrl((await getApp(env)).id);
    return Response.json({ invite, settings: await panel.settings(), servers: await list(env, await panel.servers()) });
  }
  const { id, channelId, roleId, ...body } = await request.json();
  if (route === "POST /api/admin/settings") {
    const { name, host, port, lang, autoStop } = body;
    if (!validSettings(body)) return invalid();
    await panel.setSettings({ name, host, port, lang, autoStop });
    return Response.json({ ok: true });
  }
  if (route === "POST /api/admin/save") {
    if (!(await valid(env, { id, channelId, roleId }))) return invalid();
    await panel.setServer(id, { channelId, roleId });
    return Response.json({ ok: true });
  }
  if (route === "POST /api/admin/remove") {
    await panel.setServer(id, null);
    return Response.json({ ok: true });
  }
  if (route === "POST /api/admin/test") {
    const server = (await panel.servers())[id];
    if (!server) return invalid();
    try {
      await post(env, server.channelId, TEXT[(await panel.settings()).lang].test);
    } catch (e) {
      if (unreachable(e)) return Response.json({ error: "room" }, { status: 409 });
      throw e;
    }
    return Response.json({ ok: true });
  }
  return new Response("not found", { status: 404 });
}
