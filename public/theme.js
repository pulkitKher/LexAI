// Runs before the page paints, so a saved theme never flashes the wrong colours.
// No saved theme (or "auto") follows the device's light or dark setting.
try {
  let saved = localStorage.getItem("lexai-theme");
  if (saved === "mint") localStorage.setItem("lexai-theme", (saved = "ivory")); // renamed
  if (["light", "ivory", "dark"].includes(saved)) document.documentElement.dataset.theme = saved;
} catch {}
