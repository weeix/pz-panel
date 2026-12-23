// The pages are written in English. public/th.js maps each English text to Thai.
const lang = localStorage.getItem("lang") ?? SITE.lang;
const $ = (id) => document.getElementById(id);
const t = (text, ...values) => ((lang === "th" && TH[text]) || text).replace(/\{(\d)\}/g, (_, i) => values[i]);

document.documentElement.lang = lang;
for (const root of [document, ...[...document.querySelectorAll("template")].map((e) => e.content)]) {
  for (const el of root.querySelectorAll("[data-t]")) el.innerHTML = t(el.innerHTML.trim().replace(/\s+/g, " "));
}

$("lang").textContent = lang === "th" ? "English" : "ภาษาไทย";
$("lang").lang = lang === "th" ? "en" : "th";
$("lang").onclick = () => {
  localStorage.setItem("lang", lang === "th" ? "en" : "th");
  location.reload();
};

async function copy(button, text) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = await navigator.clipboard.writeText(text).then(() => t("Copied"), () => t("Could not copy"));
  setTimeout(() => {
    button.textContent = label;
    button.disabled = false;
  }, 1500);
}
