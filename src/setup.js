import { asBot, asJson, discord, inviteUrl } from "./discord.js";
import { SILENT_MS } from "./idle.js";
import { vmState } from "./oci.js";

const COMMAND = {
  name: "pz",
  description: "Project Zomboid server",
  description_localizations: { th: "เซิร์ฟเวอร์ Project Zomboid" },
  contexts: [0], // servers only, no DMs
  integration_types: [0],
  options: [
    {
      type: 1,
      name: "status",
      description: "See whether the server is on and how many are playing",
      description_localizations: { th: "ดูว่าเซิร์ฟเวอร์เปิดอยู่ไหม และมีคนเล่นกี่คน" },
    },
    {
      type: 1,
      name: "start",
      description: "Start the server (takes about 5 minutes)",
      description_localizations: { th: "เปิดเซิร์ฟเวอร์ (รอประมาณ 5 นาที)" },
    },
  ],
};

const findApp = async (env) => {
  const app = await asBot(env, "/applications/@me");
  return { app, commands: await asBot(env, `/applications/${app.id}/commands`) };
};

// The application sends its commands to another address, or another bot has added some.
// Connecting it to this panel would make those commands stop working.
const taken = ({ app, commands }, address) =>
  app.interactions_endpoint_url ? app.interactions_endpoint_url !== address : commands.some((c) => c.name !== COMMAND.name);

// Adds /pz to the bot and tells Discord where the panel is.
export async function connect(env, origin, replace = false) {
  const address = `${origin}/discord`;
  const found = await findApp(env);
  if (taken(found, address) && !replace) return;
  // POST adds or updates this one command; PUT would delete the app's other commands.
  await asBot(env, `/applications/${found.app.id}/commands`, asJson("POST", COMMAND));
  // Discord calls /discord to test it before it accepts the address.
  if (found.app.interactions_endpoint_url !== address) await asBot(env, "/applications/@me", asJson("PATCH", { interactions_endpoint_url: address }));
}

// Every check answers "ok", "missing" (not done yet) or why it fails. Never return a value from env.
const why = (e) => (console.error(e), e.status === 401 ? "rejected" : "unavailable");

async function checkDiscord(env, origin, user) {
  const result = { bot: "missing", redirect: "missing", commands: "missing", secret: "missing", invited: "missing" };
  if (!env.DISCORD_BOT_TOKEN) return { result };
  let found, guilds;
  try {
    [found, guilds] = await Promise.all([findApp(env), asBot(env, "/users/@me/guilds")]);
  } catch (e) {
    return { result: { ...result, bot: why(e) } };
  }
  const { app, commands } = found;
  const address = `${origin}/discord`;
  result.bot = "ok";
  if (guilds.length) result.invited = "ok";
  if (app.redirect_uris?.includes(`${origin}/callback`)) result.redirect = "ok";
  if (taken(found, address)) result.commands = "taken";
  else if (app.interactions_endpoint_url && commands.some((c) => c.name === COMMAND.name)) result.commands = "ok";
  else if (user) result.commands = "failed"; // signing in should have connected it
  if (env.DISCORD_CLIENT_SECRET) {
    const body = new URLSearchParams({
      client_id: app.id,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: "client_credentials",
      scope: "identify",
    });
    result.secret = await discord("/oauth2/token", { method: "POST", body }).then(() => "ok", why);
  }
  return { result, invite: inviteUrl(app.id) };
}

async function checkOci(env) {
  if (!env.OCI_KEY || !env.OCI_ACCESS) return "missing";
  return vmState(env).then(
    () => "ok",
    (e) => (e.unreadable ? "unreadable" : e.status === 404 ? "hidden" : why(e)),
  );
}

function checkWatcher(env, { seenAt, players }) {
  if (!env.WATCH_TOKEN || !seenAt) return "missing";
  if (Date.now() - seenAt > SILENT_MS) return "old";
  return players === null ? "game" : "ok";
}

async function checkRooms(env, servers) {
  const rooms = Object.values(servers);
  if (!rooms.length || !env.DISCORD_BOT_TOKEN) return "missing";
  const seen = await Promise.allSettled(rooms.map((r) => asBot(env, `/channels/${r.channelId}`)));
  return seen.every((r) => r.status === "fulfilled") ? "ok" : "blocked";
}

// `user` is the signed-in admin, or null before the first sign-in.
export async function setup(route, url, env, panel, user) {
  if (route === "GET /api/setup") {
    const last = await panel.load();
    const [{ result, invite }, oci, rooms] = await Promise.all([checkDiscord(env, url.origin, user), checkOci(env), checkRooms(env, await panel.servers())]);
    const checks = { ...result, admin: user ? "ok" : "missing", oci, watcher: checkWatcher(env, last), rooms };
    return Response.json({ checks, user: user?.name, invite, seenAt: last.seenAt ?? null });
  }
  if (route === "POST /api/setup/register") {
    try {
      await connect(env, url.origin, true);
      return Response.json({ ok: true });
    } catch (e) {
      return Response.json({ error: why(e) }, { status: 502 });
    }
  }
  return new Response("not found", { status: 404 });
}
