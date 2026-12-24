document.title = t("Panel settings");
const ERRORS = {
  invalid: t("Not saved. Something here is no longer valid, so reload this page and try again"),
  room: t("The bot cannot post in this room. Add it to the room and let it send messages"),
};

async function send(action, body) {
  try {
    const res = await fetch("/api/admin/" + action, { method: "POST", body: JSON.stringify(body) });
    if (res.ok) return null;
    if (res.status === 401) return t("Your session has ended. Reload this page and sign in again");
    return ERRORS[(await res.json()).error] ?? t("That did not work. Try again");
  } catch {
    return t("That did not work. Try again");
  }
}

function game(settings) {
  const form = $("game");
  const field = form.elements;
  const note = form.querySelector(".note");
  for (const key of ["name", "host", "port", "lang"]) field[key].value = settings[key];
  field.autoStop.value = settings.autoStop ? "on" : "";
  const warn = () => ($("warning").hidden = !field.autoStop.value);
  warn();
  form.oninput = () => { note.textContent = ""; warn(); };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const error = await send("settings", {
      name: field.name.value.trim(),
      host: field.host.value.trim(),
      port: Number(field.port.value),
      lang: field.lang.value,
      autoStop: field.autoStop.value === "on",
    });
    note.textContent = error ?? t("Saved");
  };
  form.inert = false;
}

function fill(select, options, value, blank) {
  select.replaceChildren(new Option(blank, "", true, !value), ...options.map((o) => new Option(o.label, o.id, false, o.id === value)));
  select.options[0].disabled = true;
  if (!options.some((o) => o.id === value)) select.value = "";
}

function row(server) {
  const el = $("row").content.firstElementChild.cloneNode(true);
  const [title, use, fields, note] = ["h2", ".use", ".fields", ".note"].map((q) => el.querySelector(q));
  const [save, test, remove] = [".save", ".test", ".remove"].map((q) => el.querySelector(q));
  const [room, role] = el.querySelectorAll("select");
  let saved = server.channelId ? { channelId: server.channelId, roleId: server.roleId } : null;
  title.textContent = server.name ?? t("Server {0}", server.id);
  const editable = (on) => (fields.hidden = save.hidden = test.hidden = !on);
  editable(server.name);
  for (const select of [room, role]) fill(select, [], "", t("Loading"));

  async function load() {
    if (!el.open) return;
    el.ontoggle = null; // loading again would undo choices that are not saved yet
    note.textContent = "";
    editable(true);
    try {
      const res = await fetch("/api/admin/server?id=" + server.id);
      if (!res.ok) throw new Error(res.status);
      const { channels, roles } = await res.json();
      fill(room, channels.map((c) => ({ id: c.id, label: "#" + c.name })), saved?.channelId, t("Choose a room"));
      fill(role, roles.map((r) => ({ id: r.id, label: r.id === server.id ? t("Everyone in the server") : r.name })), saved?.roleId, t("Choose a role"));
      room.disabled = role.disabled = false;
      update();
    } catch {
      editable(false);
      note.textContent = t("The rooms and roles did not load. Close this server and open it again");
      el.ontoggle = load;
    }
  }
  if (server.name) el.ontoggle = load;

  function update() {
    const changed = room.value !== (saved?.channelId ?? "") || role.value !== (saved?.roleId ?? "");
    use.textContent = !server.name
      ? t("The bot is no longer in this server")
      : saved ? t("In use") : t("To use /pz here, choose a room and a role, then save");
    use.dataset.on = !!(server.name && saved);
    save.disabled = !changed || !room.value || !role.value;
    test.disabled = !saved || changed;
    remove.hidden = !saved;
  }
  async function run(button, action, body, done) {
    button.disabled = true;
    note.textContent = "";
    const error = await send(action, body);
    if (!error) done();
    update();
    note.textContent = error ?? note.textContent;
  }
  room.onchange = role.onchange = () => { note.textContent = ""; update(); };
  save.onclick = () => {
    const next = { channelId: room.value, roleId: role.value };
    run(save, "save", { id: server.id, ...next }, () => {
      note.textContent = saved ? t("Saved") : t("Saved. Type /pz status in this Discord server to try it");
      saved = next;
    });
  };
  test.onclick = () => run(test, "test", { id: server.id }, () => { note.textContent = t("Sent. Look for the message in the room"); });
  remove.onclick = () => {
    if (!confirm(t("Stop using \"{0}\"? People there can no longer start the server or get its notices", title.textContent))) return;
    run(remove, "remove", { id: server.id }, () => {
      if (!server.name) return el.remove();
      saved = null;
      room.value = role.value = "";
      note.textContent = t("No longer in use");
      remove.disabled = false;
    });
  };
  update();
  return el;
}

const rows = new Map();
function list(servers) {
  for (const server of servers) {
    const old = rows.get(server.id);
    const shown = old?.isConnected;
    if (shown && old.dataset.joined === String(!!server.name)) continue; // keep choices that are not saved yet
    const el = row(server);
    el.dataset.joined = !!server.name;
    if (shown) old.replaceWith(el);
    else $("servers").append(el);
    rows.set(server.id, el);
    el.open = !!server.channelId || servers.length === 1;
  }
  // Until the bot is in a server, inviting it is the first thing to do.
  if (servers.length) $("servers").after($("invite"));
  else $("game").before($("invite"));
  $("add").classList.toggle("quiet", servers.length > 0);
}

// Without settings there is nothing to edit. A form that is already filled in stays.
function stop(reason) {
  $("intro").textContent = reason;
  $("game").hidden = $("game").inert;
  $("loading").hidden = true;
}

async function load() {
  const res = await fetch("/api/admin");
  $("login").hidden = res.status !== 401;
  if (res.status === 401) return stop(t("Sign in with the admin's Discord account"));
  if (res.status === 403) return stop(t("This account is not the admin, so it cannot open this page"));
  if (!res.ok) throw new Error(res.status);
  const { invite, settings, servers } = await res.json();
  $("intro").textContent = servers.length
    ? t("Describe the game server, then choose a room and a role for each Discord server")
    : t("The bot is not in any Discord server yet. Invite it first");
  if ($("game").inert) game(settings); // not again, it would undo typing
  $("loading").hidden = true;
  list(servers);
  $("add").href = invite;
  $("invite").hidden = false;
  $("copy").onclick = () => copy($("copy"), invite);
}

load().catch(() => stop(t("The settings did not load. Reload this page")));
// Back from inviting the bot: show the new server.
window.addEventListener("focus", () => !$("invite").hidden && load().catch(console.error));
