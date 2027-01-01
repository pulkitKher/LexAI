// Runs before the page paints, so a saved theme never flashes the wrong colours.
// No saved theme (or "auto") follows the device's light or dark setting.
try {
  const saved = localStorage.getItem("lexai-theme");
  if (["light", "mint", "dark"].includes(saved)) document.documentElement.dataset.theme = saved;
} catch {}
