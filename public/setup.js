document.title = t("Set up your panel");
const STACK = "https://github.com/weeix/pz-panel/releases/latest/download/pz-panel-oci.zip";
const RESULTS = {
  bot: {
    ok: t("Discord accepts the bot token"),
    missing: t("DISCORD_BOT_TOKEN is not saved yet"),
    rejected: t("Discord rejects the bot token. Reset it and save the new one"),
  },
  secret: {
    ok: t("Discord accepts the client secret"),
    missing: t("The client secret is not checked yet. It needs both values from this step"),
    rejected: t("Discord rejects the client secret. Reset it and save the new one"),
  },
  redirect: {
    ok: t("The redirect is in place"),
    missing: t("The redirect is not found yet. Check that you pressed Save in Discord"),
  },
  oci: {
    ok: t("The panel can see the VM"),
    missing: t("OCI_KEY and OCI_ACCESS are not both saved yet"),
    unreadable: t("OCI_KEY or OCI_ACCESS is incomplete. Copy both again"),
    rejected: t("Oracle rejects the key. The private key and the stack must come from the same key pair. A new key can take a few minutes to work"),
    hidden: t("Oracle does not show this VM to the panel. Check that the stack used the right VM and region. New permissions can take a few minutes"),
  },
  watcher: {
    ok: t("The watcher reports players"),
    missing: t("No report from the watcher yet"),
    old: t("The watcher has been silent for more than 5 minutes. That is normal while the VM is off"),
    game: t("The watcher works, but the game does not answer. It may still be loading, or use another port"),
  },
  admin: { ok: t("You are signed in as the admin"), missing: t("You have not signed in yet") },
  commands: {
    ok: t("/pz is connected to this panel"),
    missing: t("/pz is connected when you sign in"),
    failed: t("Discord did not connect /pz. Wait a minute, then press the button below"),
    taken: t("This application already works with another address or another bot. If that is this panel's old address, sign in and press the button below. If not, create a new application, because the other bot's commands would stop working"),
  },
  invited: { ok: t("The bot is in a Discord server"), missing: t("The bot is not in any Discord server yet") },
  rooms: {
    ok: t("The bot can see every room you chose"),
    missing: t("No room is chosen yet"),
    blocked: t("The bot cannot see one of the rooms. Give it access there, or choose another room"),
  },
};
const steps = [...document.querySelectorAll("details")];
let next; // the first step that is not done
let chosen = false; // someone opened a step, so opening another one could move it away from them
for (const step of steps) step.firstElementChild.onclick = () => (chosen ||= !step.open);

// A link without an address cannot be pressed.
function link(id, href) {
  if (href) $(id).href = href;
  else $(id).removeAttribute("href");
  $(id).setAttribute("aria-disabled", !href);
}

function show({ checks, user, invite, seenAt }) {
  for (const step of steps) {
    const names = step.dataset.checks.split(" ");
    step.dataset.lit = names.every((n) => checks[n] === "ok");
    step.querySelector(".checks").replaceChildren(...names.map((name) => {
      const li = document.createElement("li");
      const state = checks[name];
      li.dataset.s = state === "ok" || state === "missing" ? state : "bad";
      li.textContent = RESULTS[name][state] ?? t("The service did not answer. Check again in a moment");
      if (name === "watcher" && seenAt) li.textContent += " " + t("(last report: {0})", new Date(seenAt).toLocaleString(lang));
      return li;
    }));
  }
  link("signin", ["bot", "secret", "redirect"].every((n) => checks[n] === "ok") && "/login?setup");
  $("signin").hidden = !!user;
  $("connect").hidden = !user || !["failed", "taken"].includes(checks.commands);
  link("invite", invite);
  if (checks.oci === "ok") window.onbeforeunload = null; // the key pair is saved, so the tab may close
  const left = steps.filter((s) => s.dataset.lit !== "true");
  if (left[0] && left[0] !== next && !chosen) left[0].open = true;
  next = left[0];
  for (const step of steps) step.ariaCurrent = step === next ? "step" : null;
  $("scale").style.setProperty("--at", (steps.indexOf(next ?? steps.at(-1)) + 0.5) / steps.length);
  $("progress").textContent = [
    user && t("Signed in as {0}", user),
    t("{0} of 4 steps done", 4 - left.length),
    next
      ? t("Next: {0}", [...next.querySelector("summary").children].map((e) => e.textContent).join(". "))
      : t("Everything works. Type /pz status in Discord to try it"),
  ].filter(Boolean).join("\n");
}

async function check() {
  $("check").disabled = true;
  $("check").textContent = t("Checking"); // the last result stays up meanwhile
  try {
    const res = await fetch("/api/setup");
    $("login").hidden = res.status !== 401;
    $("check").hidden = res.status === 401;
    if (res.status === 401) {
      link("signin", "/login?setup");
      $("progress").textContent = t("This panel has an admin. Sign in with that account to see the checks");
    }
    else if (res.status === 403) $("progress").textContent = t("Only the admin can see the checks");
    else if (!res.ok) throw new Error(res.status);
    else show(await res.json());
  } catch {
    $("progress").textContent = t("The checks did not run. Try again");
  }
  $("check").textContent = t("Check again");
  $("check").disabled = false;
}

$("redirect").textContent = location.origin + "/callback";
$("command").textContent = `curl -fsSL ${location.origin}/watcher/install.sh | sudo bash -s -- ${location.origin}`;
for (const b of document.querySelectorAll("[data-copy]")) b.onclick = () => copy(b, $(b.dataset.copy).textContent);
for (const b of document.querySelectorAll(".name")) b.onclick = () => copy(b, b.textContent);
$("check").onclick = check;
// Back from Cloudflare, Oracle or Discord: something may be done now.
window.addEventListener("focus", () => next && !$("check").disabled && check());

$("keys").onclick = async () => {
  const algorithm = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
  const pair = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  // One line of base64 survives every paste field; the panel and the stack add the PEM lines back.
  const line = async (format, key) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey(format, key))));
  const [privateKey, publicKey] = [await line("pkcs8", pair.privateKey), await line("spki", pair.publicKey)];
  $("private").onclick = () => copy($("private"), privateKey);
  $("public").onclick = () => copy($("public"), publicKey);
  $("private").disabled = $("public").disabled = false;
  link("oracle", `https://cloud.oracle.com/resourcemanager/stacks/create?zipUrl=${STACK}&zipUrlVariables=${encodeURIComponent(JSON.stringify({ public_key: publicKey }))}`);
  $("keys").textContent = t("Key pair created");
  $("keys").disabled = true; // a second pair would not match a half that is already saved
  window.onbeforeunload = (e) => e.preventDefault();
};

let token;
$("token").onclick = () => {
  token ??= Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
  copy($("token"), token);
};

$("connect").onclick = async () => {
  $("connect").disabled = true;
  const ok = await fetch("/api/setup/register", { method: "POST" }).then((r) => r.ok, () => false);
  await check();
  $("connect").disabled = false;
  if (!ok) $("progress").textContent = t("Discord did not accept that. Wait a minute and try again");
};

const ERRORS = {
  role: t("That Discord account does not own the application, so it is not the admin"),
  login: t("Signing in did not work. Try again"),
};
const error = ERRORS[new URLSearchParams(location.search).get("error")];
check().then(() => error && ($("progress").textContent = error));
