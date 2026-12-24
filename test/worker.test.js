// Runs the real Worker code in workerd, with Discord and OCI faked at the network edge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare"; // comes with wrangler
import { seal } from "../src/auth.js";

const ORIGIN = "https://pz.test";
const MIN = 60_000;
const SRC = new URL("../src/", import.meta.url);
// The real Worker, plus one way for tests to set what the last heartbeats said.
const ENTRY = `
  import worker, { Panel as Real } from "./index.js";
  export class Panel extends Real { seed(state) { return this.ctx.storage.put("state", state); } }
  export default {
    async fetch(request, env, ctx) {
      if (!request.url.endsWith("/seed")) return worker.fetch(request, env, ctx);
      await env.PANEL.getByName("pz").seed(await request.json());
      return new Response();
    },
  };`;
const modules = [
  { type: "ESModule", path: "/src/test-entry.js", contents: ENTRY },
  ...readdirSync(SRC).map((f) => ({ type: "ESModule", path: `/src/${f}`, contents: readFileSync(new URL(f, SRC), "utf8") })),
];
const ed = generateKeyPairSync("ed25519");
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" });

const ENV = {
  OCI_KEY: rsa,
  OCI_ACCESS: `ocid1.tenancy.oc1..t/ocid1.user.oc1..u/${Array(16).fill("ab").join(":")}/xx-test-1/ocid1.instance.oc1.xx-test-1.i`,
  DISCORD_BOT_TOKEN: "bot-token-value",
  DISCORD_CLIENT_SECRET: "client-secret-value",
  WATCH_TOKEN: "watch-token-value",
};
const KEY = `session:${ENV.DISCORD_CLIENT_SECRET}`;

const GUILDS = {
  1: { name: "One", channels: ["11"], roles: ["1", "12"] },
  2: { name: "Two", channels: ["21"], roles: ["2", "22"] },
};

async function worker(t, bindings = ENV) {
  const w = {
    vm: "RUNNING",
    oci: 200, // HTTP status of the OCI API
    ociActions: [],
    posts: [],
    edits: [],
    broken: {}, // channel ID -> HTTP status
    user: { id: "900", username: "ann" },
    memberships: {}, // server ID -> role IDs
    commands: [],
    guilds: GUILDS, // where the bot is
    refuseAddress: false,
    discordCalls: 0,
    app: {
      id: "A",
      verify_key: ed.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex"),
      owner: { id: "100" },
      team: null,
      redirect_uris: [],
      interactions_endpoint_url: null,
    },
  };
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-12-01",
      modulesRoot: "/src",
      modules,
      durableObjects: { PANEL: { className: "Panel", useSQLite: true } },
      bindings,
      async outboundService(req) {
        const url = new URL(req.url);
        const path = url.pathname.replace("/api/v10", "");
        const fail = (status) => Response.json({ message: "no" }, { status });
        if (url.host === "iaas.xx-test-1.oraclecloud.com") {
          if (w.oci !== 200) return Response.json({ code: "No", message: "no" }, { status: w.oci });
          if (req.method === "POST") {
            w.ociActions.push(url.search);
            w.vm = url.search.includes("STOP") ? "STOPPING" : "STARTING";
          }
          return Response.json({ lifecycleState: w.vm });
        }
        if (path === "/oauth2/token") {
          const form = new URLSearchParams(await req.text());
          return form.get("client_secret") === "client-secret-value" ? Response.json({ access_token: "x" }) : fail(401);
        }
        const auth = req.headers.get("authorization");
        if (auth?.startsWith("Bot ") && auth !== "Bot bot-token-value") return fail(401);
        w.discordCalls++;
        const [, kind, id, what] = path.split("/");
        if (kind === "channels") {
          if (w.broken[id]) return fail(w.broken[id]);
          if (req.method === "POST") w.posts.push([id, (await req.json()).content]);
          return Response.json({});
        }
        if (path.endsWith("/@original")) { w.edits.push((await req.json()).content); return Response.json({}); }
        if (path === "/applications/@me") {
          if (req.method === "PATCH" && w.refuseAddress) return fail(400);
          if (req.method === "PATCH") Object.assign(w.app, await req.json());
          return Response.json(w.app);
        }
        if (path === "/applications/A/commands") {
          if (req.method === "POST") w.commands.push(await req.json());
          return Response.json(w.commands);
        }
        if (path === "/users/@me") return Response.json(w.user);
        if (path === "/users/@me/guilds") return Response.json(Object.entries(w.guilds).map(([id, g]) => ({ id, name: g.name })));
        const member = path.match(/^\/users\/@me\/guilds\/(\d+)\/member$/)?.[1];
        if (member) return w.memberships[member] ? Response.json({ roles: w.memberships[member], nick: "วี.x", user: w.user }) : fail(404);
        if (kind === "guilds" && what === "members") return w.memberships[id] ? Response.json({ roles: w.memberships[id] }) : fail(404);
        if (kind === "guilds" && GUILDS[id]?.[what]) return Response.json(GUILDS[id][what].map((id, position) => ({ id, name: "n" + id, position, type: 0 })));
        return fail(500);
      },
    }),
  );
  t.after(() => mf.dispose());

  w.go = (path, init = {}) => mf.dispatchFetch(ORIGIN + path, { redirect: "manual", ...init });
  w.beat = (players, token = "watch-token-value", max = 8) =>
    w.go("/api/heartbeat", { method: "POST", headers: { authorization: "Bearer " + token }, body: JSON.stringify({ players, max }) });
  w.as = async (who) => "__Host-session=" + (await seal({ exp: Date.now() + MIN, ...who }, KEY));
  w.boss = await w.as({ id: "100", admin: true });
  w.send = (path, cookie, body = {}, origin = ORIGIN) => w.go(path, { method: "POST", headers: { cookie, origin }, body: JSON.stringify(body) });
  w.allow = async (id, channelId, roleId) => assert.equal((await w.send("/api/admin/save", w.boss, { id, channelId, roleId })).status, 200);
  w.set = (changes) => w.send("/api/admin/settings", w.boss, { name: "Muldraugh", host: "pz.example.com", port: 16261, lang: "en", autoStop: false, ...changes });
  w.setup = async (cookie = "") => {
    const res = await w.go("/api/setup", { headers: { cookie } });
    return res.status === 200 ? (await res.json()).checks : res.status;
  };
  // Pretend the last heartbeats said the server was empty since `minutes` ago.
  w.emptyFor = (minutes) => {
    const now = Date.now();
    return w.go("/seed", { method: "POST", body: JSON.stringify({ online: true, players: 0, seenAt: now - MIN, emptySince: now - minutes * MIN }) });
  };
  w.slash = async (name, guild_id, roles, tamper = "") => {
    const body = JSON.stringify({ type: 2, token: "tok", guild_id, member: { roles, user: { username: "ann" } }, data: { options: [{ name }] } });
    const headers = { "x-signature-timestamp": "1", "x-signature-ed25519": sign(null, Buffer.from("1" + body), ed.privateKey).toString("hex") };
    const res = await w.go("/discord", { method: "POST", headers, body: body + tamper });
    const answer = res.status === 200 ? await res.json() : res.status; // read it now: a body left waiting can be garbage collected
    await new Promise((r) => setTimeout(r, 300)); // the bot's message is sent after the response
    return answer;
  };
  w.login = async (path = "/login") => {
    const first = await w.go(path);
    const state = new URL(first.headers.get("location")).searchParams.get("state");
    const back = await w.go(`/callback?code=c&state=${state}`, { headers: { cookie: first.headers.get("set-cookie").split(";")[0] } });
    return { to: back.headers.get("location"), cookie: back.headers.get("set-cookie")?.split(";")[0] };
  };
  return w;
}

test("heartbeat: auth and validation", async (t) => {
  const w = await worker(t);
  assert.equal((await w.beat(0, "wrong")).status, 401);
  for (const bad of ["0", -1, 256, 1.5]) assert.equal((await w.beat(bad)).status, 400, `players ${bad}`);
  for (const bad of ["8 [x](https://evil.test)", -1, {}]) assert.equal((await w.beat(0, undefined, bad)).status, 400, `max ${bad}`);
  assert.equal((await w.beat(null, undefined, null)).status, 200); // what the watcher sends when the game does not answer
});

test("servers that strangers added the bot to cannot break the settings page or hide a new server", async (t) => {
  const w = await worker(t);
  await w.allow("2", "21", "22");
  // More servers than Cloudflare's 50 requests can cover, and Discord fails for each of the strangers' ones.
  w.guilds = { ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [1000 + i, { name: "Stranger" }])), ...GUILDS, 9000: { name: "New" } };
  w.discordCalls = 0;
  const get = (path) => w.go(path, { headers: { cookie: w.boss } });
  const { servers } = await (await get("/api/admin")).json();
  assert.ok(w.discordCalls <= 50, `${w.discordCalls} requests`);
  assert.deepEqual(servers[0], { id: "2", name: "Two", channelId: "21", roleId: "22" });
  assert.equal(servers.length, 63);
  assert.ok(servers.some((s) => s.name === "New"));
  assert.deepEqual(await (await get("/api/admin/server?id=2")).json(), {
    channels: [{ id: "21", name: "n21" }],
    roles: [{ id: "2", name: "n2" }, { id: "22", name: "n22" }],
  });
  assert.equal((await get("/api/admin/server?id=1000")).status, 500);
  assert.equal((await get("/api/admin/server?id=../users/@me")).status, 400);
});

test("notices reach every server; one broken room does not stop the others", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  await w.allow("2", "21", "22");
  await w.set();
  w.broken = { 11: 503 };
  assert.deepEqual(await (await w.beat(3)).json(), { event: "ready" });
  assert.deepEqual(w.posts, [["21", "🟢 The server is ready to play: `pz.example.com` port `16261`"]]);
});

test("a Discord outage is retried, a room without access is not", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  w.broken = { 11: 503 };
  assert.equal((await w.beat(3)).status, 500);
  w.broken = { 11: 403 };
  assert.deepEqual(await (await w.beat(3)).json(), { event: "ready" });
  assert.deepEqual(await (await w.beat(3)).json(), { event: null });
});

test("slash commands: signature, unknown server, role per server", async (t) => {
  const w = await worker(t);
  await w.allow("2", "21", "22");
  await w.beat(3);
  assert.equal(await w.slash("status", "2", ["22"], " "), 401);
  assert.equal((await w.go("/discord", { method: "POST", body: "{}" })).status, 401);
  assert.match((await w.slash("start", "1", ["22"])).data.content, /not set up/);
  assert.match((await w.slash("start", "2", ["12"])).data.content, /not allowed/);
  assert.equal((await w.slash("status", "2", ["22"])).type, 5);
  assert.match(w.edits[0], /3\/8/);
});

test("web login: any allowed server, and access ends when its settings change", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "12");
  await w.allow("2", "21", "22");
  assert.match((await w.login()).to, /error=role/); // in neither server
  w.memberships = { 1: [], 2: ["22"] };
  const { to, cookie } = await w.login();
  assert.equal(to, "/");
  const status = await (await w.go("/api/status", { headers: { cookie } })).json();
  assert.equal(status.user, "วี.x");
  assert.equal(status.admin, false);
  await w.allow("2", "21", "2");
  assert.equal((await w.go("/api/status", { headers: { cookie } })).status, 401);
});

test("web login: bad state and old or forged sessions are refused", async (t) => {
  const w = await worker(t);
  assert.match((await w.go("/callback?code=c&state=x", { headers: { cookie: "__Host-oauth=y" } })).headers.get("location"), /error=login/);
  // Another site on the same domain can set "oauth" here, but browsers do not let it set "__Host-oauth".
  w.user = { id: "100", username: "owner" };
  assert.equal((await w.go("/callback?code=c&state=x./evil", { headers: { cookie: "oauth=x./evil" } })).headers.get("location"), `${ORIGIN}/?error=login`);
  assert.equal((await w.go("/api/status")).status, 401);
  for (const who of [{ name: "old format" }, { id: "900" }, { id: "900", server: "9" }]) {
    assert.equal((await w.go("/api/status", { headers: { cookie: await w.as(who) } })).status, 401);
  }
  const forged = "__Host-session=" + (await seal({ id: "900", admin: true, exp: Date.now() + MIN }, "session:undefined"));
  assert.equal((await w.go("/api/admin", { headers: { cookie: forged } })).status, 401);
});

test("the application's owner is the admin, also when a team owns it", async (t) => {
  for (const team of [null, { owner_user_id: "100" }]) {
    const w = await worker(t);
    w.app.team = team;
    if (team) w.app.owner = { id: "555" };
    w.user = { id: "100", username: "owner" };
    const { to, cookie } = await w.login("/login?admin");
    assert.equal(to, "/admin");
    const { invite, servers } = await (await w.go("/api/admin", { headers: { cookie } })).json();
    assert.match(invite, /client_id=A&/);
    assert.deepEqual(servers, [{ id: "1", name: "One" }, { id: "2", name: "Two" }]);
  }
});

test("admin API: only the admin, only from the site, only matching IDs", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  const member = await w.as({ id: "900", server: "1", role: "1" });
  assert.equal((await w.go("/api/status", { headers: { cookie: member } })).status, 200);
  assert.equal((await w.go("/api/admin", { headers: { cookie: member } })).status, 403);
  assert.equal((await w.go("/api/admin/server?id=1", { headers: { cookie: member } })).status, 403);
  assert.equal((await w.go("/api/setup", { headers: { cookie: member } })).status, 403);
  assert.equal((await w.send("/api/admin/save", member, { id: "2", channelId: "21", roleId: "2" })).status, 403);
  assert.equal((await w.send("/api/admin/settings", member, {})).status, 403);
  assert.equal((await w.send("/api/admin/remove", w.boss, { id: "1" }, "https://evil")).status, 403);
  for (const bad of [{ id: "3", channelId: "11", roleId: "1" }, { id: "2", channelId: "11", roleId: "2" }, { id: "2", channelId: "21", roleId: "1" }, {}]) {
    assert.equal((await w.send("/api/admin/save", w.boss, bad)).status, 400);
  }
  assert.equal((await w.send("/api/admin/test", w.boss, { id: "1" })).status, 200);
  assert.equal(w.posts.length, 1);
  w.broken = { 11: 403 };
  assert.equal((await w.send("/api/admin/test", w.boss, { id: "1" })).status, 409);
  assert.equal((await w.send("/api/admin/remove", w.boss, { id: "1" })).status, 200);
  assert.equal((await w.go("/api/status", { headers: { cookie: member } })).status, 401);
});

test("settings: validated, shown on the site, and used by the bot", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  for (const bad of [{ name: "" }, { host: "a b" }, { host: "`x`" }, { port: 0 }, { port: "1" }, { lang: "xx" }, { lang: "toString" }, { autoStop: "on" }]) {
    assert.equal((await w.set(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await w.set({ name: "</script>", lang: "th" })).status, 200);
  const site = await w.go("/site.js");
  assert.match(site.headers.get("content-type"), /javascript/);
  assert.deepEqual(new Function((await site.text()) + "return SITE")(), { name: "</script>", lang: "th", claimed: true });
  await w.beat(1);
  assert.equal(w.posts[0][1], "🟢 เซิร์ฟเวอร์พร้อมเล่นแล้ว: `pz.example.com` พอร์ต `16261`");
});

test("start: only from STOPPED, and Discord trouble does not hide success", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  w.memberships = { 1: [] };
  const member = await w.as({ id: "900", name: "ann", server: "1", role: "1" });
  assert.equal((await w.send("/api/start", member, {}, "https://evil")).status, 403);
  await w.send("/api/start", member);
  assert.deepEqual(w.ociActions, []);
  w.vm = "STOPPED";
  w.broken = { 11: 503 };
  assert.match((await (await w.send("/api/start?lang=th", member)).json()).message, /กำลังเปิด/);
  await w.slash("start", "1", []);
  assert.deepEqual(w.ociActions, ["?action=START"]);
});

test("start: leaving the server or losing the role counts at once, not when the session ends", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "12");
  w.vm = "STOPPED";
  const member = await w.as({ id: "900", name: "ann", server: "1", role: "12" });
  for (const memberships of [{}, { 1: ["99"] }]) {
    w.memberships = memberships;
    assert.equal((await w.send("/api/start", member)).status, 403);
  }
  assert.deepEqual(w.ociActions, []);
  w.memberships = { 1: ["12"] };
  assert.equal((await w.send("/api/start", member)).status, 200);
  assert.deepEqual(w.ociActions, ["?action=START"]);
});

test("start: a nickname cannot make the bot post a link", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  w.vm = "STOPPED";
  await w.send("/api/start", await w.as({ id: "100", admin: true, name: "[free](https://evil.test) วี_x" }));
  assert.match(w.posts[0][1], /^🟡 \\\[free\\\]\\\(https\\:\\\/\\\/evil\\\.test\\\) วี\\_x is starting/);
});

test("an empty server is only reported, unless the admin turned shutdown on", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  await w.emptyFor(31);
  assert.deepEqual(await (await w.beat(0)).json(), { event: "idle" });
  assert.deepEqual(w.ociActions, []);
  assert.match(w.posts[0][1], /still on/);
});

test("shutdown: never without 30 empty minutes, retried when OCI fails, done once", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  await w.set({ autoStop: true });
  await w.emptyFor(20);
  await w.beat(0);
  await w.emptyFor(31);
  await w.beat(null); // the game did not answer: unknown, not empty
  await w.emptyFor(31);
  await w.beat(1);
  assert.deepEqual(w.ociActions, []);

  await w.emptyFor(31);
  w.oci = 500;
  assert.equal((await w.beat(0)).status, 500);
  assert.deepEqual(w.posts, []);
  w.oci = 200;
  w.broken = { 11: 503 }; // Discord being down must not repeat the stop
  await w.beat(0);
  await w.beat(0);
  assert.deepEqual(w.ociActions, ["?action=SOFTSTOP"]);
});

test("a fresh install with no secrets lets nobody in", async (t) => {
  const w = await worker(t, {});
  for (const token of ["undefined", ""]) assert.equal((await w.beat(0, token)).status, 401);
  assert.equal(await w.slash("start", "1", []), 401);
  assert.equal((await w.go("/login")).headers.get("location"), `${ORIGIN}/setup`);
  const forged = "__Host-session=" + (await seal({ id: "1", admin: true, exp: Date.now() + MIN }, "session:undefined"));
  assert.equal((await w.go("/api/admin", { headers: { cookie: forged } })).status, 401);
  assert.equal((await w.send("/api/start", forged)).status, 401);
  assert.match(await (await w.go("/site.js")).text(), /"claimed":false/);
  assert.deepEqual([...new Set(Object.values(await w.setup()))], ["missing"]);
});

test("setup checks: from nothing to done, without ever showing a value", async (t) => {
  const w = await worker(t);
  w.guilds = {};
  const start = { bot: "ok", redirect: "missing", commands: "missing", secret: "ok", invited: "missing", admin: "missing", oci: "ok", watcher: "missing", rooms: "missing" };
  assert.deepEqual(await w.setup(), start);
  w.guilds = GUILDS;
  w.app.redirect_uris = [`${ORIGIN}/callback`];
  await w.beat(null);
  assert.equal((await w.setup()).watcher, "game");
  await w.beat(2);

  w.user = { id: "100", username: "owner" };
  const { to, cookie } = await w.login("/login?setup");
  assert.equal(to, "/setup");
  assert.equal(await w.setup(), 401); // from now on, admin only
  await w.allow("1", "11", "1");
  const res = await (await w.go("/api/setup", { headers: { cookie } })).text();
  assert.equal(JSON.parse(res).user, "owner");
  assert.match(JSON.parse(res).invite, /client_id=A&/);
  assert.deepEqual([...new Set(Object.values(JSON.parse(res).checks))], ["ok"]);
  for (const value of Object.values(ENV)) assert.ok(!res.includes(value));
  w.broken = { 11: 403 };
  assert.equal((await w.setup(cookie)).rooms, "blocked");
});

test("signing in as the admin connects /pz, and nobody else can", async (t) => {
  const w = await worker(t);
  await w.allow("1", "11", "1");
  w.memberships = { 1: [] };
  assert.equal((await w.login()).to, "/");
  for (const [cookie, origin, status] of [["", ORIGIN, 401], [await w.as({ id: "900", server: "1", role: "1" }), ORIGIN, 403], [w.boss, "https://evil", 403]]) {
    assert.equal((await w.send("/api/setup/register", cookie, {}, origin)).status, status);
  }
  assert.deepEqual([w.commands, w.app.interactions_endpoint_url], [[], null]);
  w.user = { id: "100", username: "owner" };
  await w.login("/login?setup");
  assert.deepEqual([w.commands.map((c) => c.name), w.app.interactions_endpoint_url], [["pz"], `${ORIGIN}/discord`]);
});

test("nobody can connect /pz before the admin has signed in", async (t) => {
  const w = await worker(t);
  assert.equal((await w.send("/api/setup/register", "")).status, 401);
  assert.deepEqual(w.commands, []);
});

test("signing in leaves an application in use alone, until the admin presses the button", async (t) => {
  for (const inUse of [{ url: "https://old.test/discord", commands: [{ name: "pz" }] }, { url: null, commands: [{ name: "play" }] }]) {
    const w = await worker(t);
    w.user = { id: "100", username: "owner" };
    w.app.interactions_endpoint_url = inUse.url;
    w.commands = [...inUse.commands];
    const { to, cookie } = await w.login("/login?setup");
    assert.equal(to, "/setup");
    assert.deepEqual([w.commands, w.app.interactions_endpoint_url], [inUse.commands, inUse.url]);
    assert.equal((await w.setup(cookie)).commands, "taken");
    assert.equal((await w.send("/api/setup/register", cookie)).status, 200);
    assert.equal((await w.setup(cookie)).commands, "ok");
  }
});

test("signing in works when Discord refuses the address, and the button tries again", async (t) => {
  const w = await worker(t);
  w.user = { id: "100", username: "owner" };
  w.refuseAddress = true;
  const { to, cookie } = await w.login("/login?setup");
  assert.equal(to, "/setup");
  assert.equal((await w.setup(cookie)).commands, "failed");
  assert.equal((await w.send("/api/setup/register", cookie)).status, 502);
  w.refuseAddress = false;
  assert.equal((await w.send("/api/setup/register", cookie)).status, 200);
  assert.equal((await w.setup(cookie)).commands, "ok");
});

test("setup checks: name the problem", async (t) => {
  const w = await worker(t, { ...ENV, DISCORD_CLIENT_SECRET: "wrong", OCI_KEY: rsa.replace(/-----.*?-----|\s/g, "") });
  assert.equal((await w.setup()).secret, "rejected");
  assert.equal((await w.setup()).oci, "ok"); // a key without PEM lines works too
  for (const [status, answer] of [[401, "rejected"], [404, "hidden"], [500, "unavailable"]]) {
    w.oci = status;
    assert.equal((await w.setup()).oci, answer);
  }
  assert.equal((await (await worker(t, { ...ENV, DISCORD_BOT_TOKEN: "wrong" })).setup()).bot, "rejected");
  for (const broken of [{ OCI_KEY: "x" }, { OCI_ACCESS: "x" }]) assert.equal((await (await worker(t, { ...ENV, ...broken })).setup()).oci, "unreadable");
});
