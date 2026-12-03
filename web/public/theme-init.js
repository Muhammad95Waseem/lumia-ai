/* Runs before first paint (loaded with the CSP nonce) to apply a stored manual theme.
   A manual choice overrides prefers-color-scheme; no value means follow the system. */
(function () {
  try {
    var t = window.localStorage.getItem("lumia-theme");
    if (t === "light" || t === "dark") {
      document.documentElement.setAttribute("data-theme", t);
    }
  } catch {
    /* storage blocked: follow the system theme */
  }
})();
