if (!SITE.claimed) location.replace("/setup" + location.search);
document.title = $("name").textContent = SITE.name;

const ERRORS = {
  role: t("This Discord account is not allowed in yet. Ask the admin, then sign in again"),
  login: t("Signing in did not work. Try again"),
};

function say(state, detail = "") {
  if ($("state").textContent !== state) $("state").textContent = state;
  $("detail").textContent = detail;
}

// The scale runs from 0 to max, with one mark per player while they fit and at most six numbers.
function tune(players, max) {
  let step = 1;
  while (max % step || max / step > 5) step++;
  const gaps = max / step;
  $("scale").replaceChildren(...Array.from({ length: max && gaps + 1 }, (_, i) => {
    const li = document.createElement("li");
    li.textContent = i * step;
    return li;
  }));
  $("scale").style.setProperty("--marks", max > 40 ? gaps * 5 : max || 32);
  $("scale").style.setProperty("--at", max && Math.min(1, players / max));
}

function show(s) {
  $("radio").dataset.power = s.online ? "live" : ["STARTING", "RUNNING"].includes(s.vm) ? "warm" : "off";
  $("players").textContent = s.online ? s.players : "–";
  $("max").textContent = s.online ? t("of {0}", s.max) : "";
  tune(s.online ? s.players : 0, s.max);
  $("address").hidden = !s.online || !s.host;
  $("host").textContent = s.host;
  $("port").textContent = s.port;
  $("start").hidden = s.vm !== "STOPPED";
  $("admin").hidden = !s.admin;
  if (s.online) {
    const idle = s.emptySince ? Math.floor((Date.now() - s.emptySince) / 60000) : 0;
    say(t("Ready to play"), s.emptySince ? t("Nobody has played for {0} minutes", idle) : "");
  } else if (s.vm === "RUNNING") {
    if (s.watching) say(t("The game is loading"), t("It takes about 5 minutes. Discord gets a message when you can join"));
    else say(t("The machine is on, but the game has not reported yet"), t("If it was just started, wait a moment. After 10 minutes, tell the admin"));
  } else if (s.vm === "STOPPED") say(t("The server is off"), t("You can join about 5 minutes after starting it"));
  else say(t("The machine is changing state"), t("Current state: {0}", s.vm));
}

async function refresh() {
  try {
    const res = await fetch("/api/status");
    if (res.status === 401) {
      $("login").hidden = false;
      $("start").hidden = $("address").hidden = true;
      const error = ERRORS[new URLSearchParams(location.search).get("error")];
      return say(error ?? t("Sign in to see the server and start it"));
    }
    if (!res.ok) throw new Error(res.status);
    show(await res.json());
  } catch {
    say(t("The status is not available right now"), t("This page keeps trying"));
  }
}

$("start").onclick = async () => {
  $("start").disabled = true;
  try {
    const res = await fetch("/api/start?lang=" + lang, { method: "POST" });
    if (res.status === 403) {
      clearInterval(timer); // a refresh would replace this message
      $("login").hidden = false;
      say(ERRORS.role);
    } else if (!res.ok) throw new Error(res.status);
    else {
      say((await res.json()).message);
      $("radio").dataset.power = "warm";
    }
    $("start").hidden = true;
  } catch {
    say(t("The server did not start"), t("Try again, and tell the admin if it keeps failing"));
  }
  $("start").disabled = false;
};

$("copy").onclick = () => copy($("copy"), $("host").textContent);

refresh();
const timer = setInterval(() => document.hidden || refresh(), 15000);
