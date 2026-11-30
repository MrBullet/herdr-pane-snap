// Translations for pane-snap. English is the default; Turkish is the only other language.
// initLang reads settings.language from this mod's mod.json ("auto", "en" or "tr"); "auto"
// picks Turkish when the system locale (LANG) starts with "tr". Until it finishes, t() is English.

import { appHome, checking, exec, readTextFile } from "herdr";

const dict = {
  en: {
    title: "Pane snap",
    equalized: "Panes equalized.",
    snapped: "Dividers snapped.",
    nothing_to_snap: "No divider is close to a snap point.",
    moved: "Divider moved.",
    partial: "Could not finish: a pane may be at its minimum size.",
    not_split: "This tab has only one pane.",
    no_tab: "No tab is shown.",
    remote_tab: "This tab is on another machine; pane-snap works on this computer's spaces only.",
    tab_not_found: "The tab's split tree was not found.",
    docs_unreadable: "Could not read herdr-core's document file.",
    resize_rejected: "Herdr refused the resize: {detail}",
    failed: "panes.py failed: {detail}",
    demo: "demo",
  },
  tr: {
    title: "Bölme yapıştırma",
    equalized: "Bölmeler eşitlendi.",
    snapped: "Kenarlar yapıştırıldı.",
    nothing_to_snap: "Yapışma noktasına yakın kenar yok.",
    moved: "Kenar taşındı.",
    partial: "Tamamlanamadı: bir bölme en küçük boyutuna dayanmış olabilir.",
    not_split: "Bu sekmede tek bölme var.",
    no_tab: "Görünen sekme yok.",
    remote_tab: "Bu sekme başka bir makinede; pane-snap yalnızca bu bilgisayardaki alanlarda çalışır.",
    tab_not_found: "Sekmenin bölme ağacı bulunamadı.",
    docs_unreadable: "herdr-core belge dosyası okunamadı.",
    resize_rejected: "Herdr boyutlandırmayı reddetti: {detail}",
    failed: "panes.py başarısız oldu: {detail}",
    demo: "deneme",
  },
};

let current = "en";

export function lang() {
  return current;
}

export function t(key, vars) {
  let s = dict[current]?.[key] ?? dict.en[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

export function initLang(cx, modName) {
  cx.spawn(async (cx) => {
    let setting = "auto";
    try {
      const raw = await readTextFile(`${appHome()}/mods/${modName}/mod.json`);
      setting = JSON.parse(raw ?? "{}")?.settings?.language ?? "auto";
    } catch (_e) { /* no or broken mod.json: auto */ }
    if (setting === "en" || setting === "tr") {
      current = setting;
    } else if (!checking()) {
      try {
        const r = await exec("printenv", ["LANG"]);
        current = r.stdout.trim().toLowerCase().startsWith("tr") ? "tr" : "en";
      } catch (_e) { current = "en"; }
    }
    cx.notify();
  });
}
