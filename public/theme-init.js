(() => {
  try {
    const saved = JSON.parse(localStorage.getItem("pliflo-preferences") || "{}").theme;
    const legacy = localStorage.getItem("pliflo-theme");
    const pref = saved === "light" || saved === "dark" || saved === "system" ? saved : legacy;
    const isLight = window.matchMedia("(prefers-color-scheme: light)").matches;
    document.documentElement.dataset.theme =
      pref === "light" || pref === "dark" ? pref : isLight ? "light" : "dark";
  } catch {
    document.documentElement.dataset.theme = window.matchMedia("(prefers-color-scheme: light)")
      .matches
      ? "light"
      : "dark";
  }
})();
