// Runs before the page paints, so a saved dark theme never flashes white.
try {
  const saved = localStorage.getItem("lexai-theme");
  if (saved === "dark" || saved === "light") document.documentElement.dataset.theme = saved;
} catch {}
