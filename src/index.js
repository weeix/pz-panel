import { DurableObject } from "cloudflare:workers";
import { step, SILENT_MS } from "./idle.js";
import { vmState, startVm, stopVm } from "./oci.js";
import { allowed, sameSecret, seal, unseal, verifyDiscord } from "./auth.js";
import { asBot, asJson, broadcast, discord, getApp, unreachable } from "./discord.js";
import { admin } from "./admin.js";
import { connect, setup } from "./setup.js";
import { TEXT, joinAt, plain } from "./text.js";

const DAY = 86_400_000;
const DEFAULTS = { name: "Project Zomboid", host: "", port: 16261, lang: "en", autoStop: false };

// Storage holds settings and state only. Tokens and keys stay in Worker secrets.
export class Panel extends DurableObject {
  async load() {
    return (await this.ctx.storage.get("state")) ?? {};
  }

  async settings() {
    return { ...DEFAULTS, ...(await this.ctx.storage.get("settings")) };
  }

  async setSettings(settings) {
    await this.ctx.storage.put("settings", settings);
  }

  // Discord servers that may use the panel: { [serverId]: { channelId, roleId } }
  async servers() {
    return (await this.ctx.storage.get("servers")) ?? {};
  }

  async setServer(id, server) {
    const servers = await this.servers();
    if (server) servers[id] = server;
    else delete servers[id];
    await this.ctx.storage.put("servers", servers);
  }

  // Once the admin has signed in, the setup checks are for the admin only.
  async claim() {
    await this.ctx.storage.put("claimed", true);
  }

  async claimed() {
    return !!(await this.ctx.storage.get("claimed")) || Object.keys(await this.servers()).length > 0;
  }

  async notify(content) {
    await broadcast(this.env, await this.servers(), content);
  }

  async beat({ players, max }) {
    await this.ctx.storage.setAlarm(Date.now() + SILENT_MS);
    const settings = await this.settings();
    const { state, event } = step(await this.load(), players, Date.now());
    state.max = max ?? state.max;
    // Act before saving, so a failed stop or a Discord outage is retried on the next heartbeat.
    if (event === "idle" && settings.autoStop) {
      await stopVm(this.env);
      await this.notify(TEXT[settings.lang].stopping).catch(console.error);
    } else if (event) {
      await this.notify(TEXT[settings.lang][event](joinAt(settings)));
    }
    await this.ctx.storage.put("state", state);
    return event ?? null;
  }

  async alarm() {
    const vm = await vmState(this.env);
    const text = TEXT[(await this.settings()).lang];
    await this.notify(vm === "RUNNING" ? text.silent : text.off);
  }

  async status() {
    if (!(this.vm?.at > Date.now() - 10_000)) this.vm = { at: Date.now(), state: await vmState(this.env) };
    const s = await this.load();
    const { host, port, lang } = await this.settings();
    const fresh = Date.now() - (s.seenAt ?? 0) < SILENT_MS;
    const running = this.vm.state === "RUNNING";
    return {
      vm: this.vm.state,
      watching: running && fresh,
      online: running && fresh && s.online,
      players: s.players ?? null,
      max: s.max ?? null,
      emptySince: s.emptySince ?? null,
      host,
      port,
      lang,
    };
  }

  // `lang` is the language of the person asking; the rooms get the panel's own language.
  async start(who, lang) {
    const settings = await this.settings();
    const text = TEXT[lang] ?? TEXT[settings.lang];
    const vm = await vmState(this.env);
    if (vm === "RUNNING") return text.alreadyOn;
    if (vm !== "STOPPED") return text.cannotStart(vm);
    await startVm(this.env);
    this.vm = undefined;
    // The VM is already starting, so a failed announcement must not look like a failed start.
    await this.notify(TEXT[settings.lang].started(plain(who))).catch(console.error);
    return text.starting;
  }
}

function describe(s) {
  const text = TEXT[s.lang];
  if (s.online) return text.playing(s, joinAt(s));
  if (s.vm === "RUNNING") return s.watching ? text.loading : text.unknown;
  return s.vm === "STOPPED" ? text.off : text.vm(s.vm);
}

async function interaction(request, env, ctx, panel) {
  if (!env.DISCORD_BOT_TOKEN) return new Response("not set up", { status: 401 });
  const app = await getApp(env);
  const body = await request.text();
  if (!(await verifyDiscord(request, body, app.publicKey))) return new Response("bad signature", { status: 401 });
  const i = JSON.parse(body);
  if (i.type === 1) return Response.json({ type: 1 });

  const reply = (content) => Response.json({ type: 4, data: { content, flags: 64 } });
  const text = TEXT[(await panel.settings()).lang];
  const server = (await panel.servers())[i.guild_id];
  if (!server) return reply(text.notSetUp);
  if (!allowed(i.member.roles, server.roleId, i.guild_id)) return reply(text.notAllowed);

  const run = i.data.options[0].name === "start" ? panel.start(i.member.nick ?? i.member.user.username) : panel.status().then(describe);
  ctx.waitUntil(
    run
      .catch((e) => (console.error(e), text.failed))
      .then((content) => discord(`/webhooks/${app.id}/${i.token}/messages/@original`, asJson("PATCH", { content }))),
  );
  return Response.json({ type: 5, data: { flags: 64 } }); // Discord wants an answer within 3 seconds
}

// Browsers accept a __Host- cookie only from this exact site, so another site on the same domain cannot plant one.
const cookie = (request, name) => request.headers.get("cookie")?.match(new RegExp(`(?:^|; )__Host-${name}=([^;]*)`))?.[1];
const setCookie = (name, value, maxAge) => `__Host-${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const canSignIn = (env) => env.DISCORD_BOT_TOKEN && env.DISCORD_CLIENT_SECRET;
// Only Discord and this Worker know the client secret, so it can sign sessions too.
const sessionKey = (env) => `session:${env.DISCORD_CLIENT_SECRET}`;

async function login(url, env) {
  const app = canSignIn(env) && (await getApp(env).catch(console.error));
  if (!app) return Response.redirect(`${url.origin}/setup`, 302);
  // The state also remembers which page to return to.
  const page = ["admin", "setup"].find((p) => url.searchParams.has(p)) ?? "";
  const state = `${crypto.randomUUID()}.${page}`;
  const to = new URL("https://discord.com/oauth2/authorize");
  to.search = new URLSearchParams({
    client_id: app.id,
    response_type: "code",
    redirect_uri: `${url.origin}/callback`,
    scope: "identify guilds.members.read",
    state,
  });
  return new Response(null, { status: 302, headers: { location: to.href, "set-cookie": setCookie("oauth", state, 600) } });
}

const nullIfUnreachable = (e) => {
  if (unreachable(e)) return null;
  throw e;
};

async function findAccess(servers, asUser) {
  for (const [server, { roleId }] of Object.entries(servers)) {
    const member = await discord(`/users/@me/guilds/${server}/member`, asUser).catch(nullIfUnreachable);
    if (member && allowed(member.roles, roleId, server)) return { server, role: roleId, nick: member.nick };
  }
  return null;
}

// A session lasts a day, so ask Discord again before starting a machine that costs money.
async function mayStart(env, { id, admin, server, role }) {
  if (admin) return true;
  const member = await asBot(env, `/guilds/${server}/members/${id}`).catch(nullIfUnreachable);
  return !!member && allowed(member.roles, role, server);
}

async function callback(request, url, env, panel) {
  const state = url.searchParams.get("state");
  if (!canSignIn(env) || !state || state !== cookie(request, "oauth")) return Response.redirect(`${url.origin}/?error=login`, 302);
  try {
    const app = await getApp(env);
    const token = await discord("/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: app.id,
        client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code: url.searchParams.get("code"),
        redirect_uri: `${url.origin}/callback`,
      }),
    });
    const asUser = { headers: { authorization: `Bearer ${token.access_token}` } };
    const user = await discord("/users/@me", asUser);
    const isAdmin = user.id === app.ownerId;
    const access = await findAccess(await panel.servers(), asUser);
    if (!access && !isAdmin) return Response.redirect(`${url.origin}/?error=role`, 302);
    if (isAdmin) {
      await panel.claim();
      // Signing in must work even when this does not; the setup page then offers to try again.
      await connect(env, url.origin).catch(console.error);
    }
    const session = await seal(
      {
        id: user.id,
        admin: isAdmin,
        name: access?.nick ?? user.global_name ?? user.username,
        server: access?.server,
        role: access?.role,
        exp: Date.now() + DAY,
      },
      sessionKey(env),
    );
    const headers = { location: `/${state.split(".")[1]}`, "set-cookie": setCookie("session", session, DAY / 1000) };
    return new Response(null, { status: 302, headers });
  } catch (e) {
    console.error(e);
    return Response.redirect(`${url.origin}/?error=login`, 302);
  }
}

// A session lasts a day, but removing its server or changing that server's role ends it at once.
async function currentUser(request, env, panel) {
  if (!canSignIn(env)) return null;
  const s = await unseal(cookie(request, "session"), sessionKey(env), Date.now());
  if (!s?.id) return null;
  if (s.admin === true) return s;
  if (!s.server || !s.role) return null;
  return (await panel.servers())[s.server]?.roleId === s.role ? { ...s, admin: false } : null;
}

async function siteScript(panel) {
  const { name, lang } = await panel.settings();
  const site = JSON.stringify({ name, lang, claimed: await panel.claimed() });
  return new Response(`const SITE = ${site};`, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" } });
}

// The game reports each count in one byte. null means it did not answer.
const isCount = (n) => n === null || (Number.isInteger(n) && n >= 0 && n <= 255);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;
    const panel = env.PANEL.getByName("pz");

    if (route === "POST /api/heartbeat") {
      const given = request.headers.get("authorization");
      if (!env.WATCH_TOKEN || !(await sameSecret(given, `Bearer ${env.WATCH_TOKEN}`))) return new Response("no", { status: 401 });
      const { players, max } = await request.json();
      if (![players, max].every(isCount)) return new Response("bad players", { status: 400 });
      return Response.json({ event: await panel.beat({ players, max }) });
    }
    if (route === "POST /discord") return interaction(request, env, ctx, panel);
    if (route === "GET /site.js") return siteScript(panel);
    if (route === "GET /login") return login(url, env);
    if (route === "GET /callback") return callback(request, url, env, panel);
    if (!url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 });
    if (request.method !== "GET" && request.headers.get("origin") !== url.origin) return new Response("bad origin", { status: 403 });

    const user = await currentUser(request, env, panel);
    // Until the admin has signed in once, anyone with the address can run the setup checks.
    const open = route === "GET /api/setup" && !(await panel.claimed());
    if (!user && !open) return Response.json({ error: "login" }, { status: 401 });

    if (route === "GET /api/status") return Response.json({ user: user.name, admin: user.admin, ...(await panel.status()) });
    if (route === "POST /api/start") {
      if (!(await mayStart(env, user))) return Response.json({ error: "role" }, { status: 403 });
      return Response.json({ message: await panel.start(user.name, url.searchParams.get("lang")) });
    }
    if (!open && !user.admin) return Response.json({ error: "admin" }, { status: 403 });
    if (url.pathname.startsWith("/api/setup")) return setup(route, url, env, panel, user);
    if (url.pathname.startsWith("/api/admin")) return admin(route, request, env, panel);
    return new Response("not found", { status: 404 });
  },
};
