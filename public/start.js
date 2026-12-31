// Engage's script or styles can fail to load when a release goes out as the page opens. This loads the page again until
// they do, so it never stays blank.
(() => {
  const KEY = "engage.reloads";
  const LIMIT = 5;
  const WAIT_MS = 2000;
  let failed = false;

  const reloads = () => {
    try {
      return Number(sessionStorage.getItem(KEY));
    } catch {
      return LIMIT;
    }
  };

  const remember = count => {
    try {
      sessionStorage.setItem(KEY, String(count));
    } catch {}
  };

  const say = (text, button) => {
    const app = document.querySelector("#app");
    if (!app || app.childElementCount > 0) return;
    const message = document.createElement("div");
    message.className = "not-loaded";
    message.setAttribute("role", "status");
    const words = document.createElement("p");
    words.textContent = text;
    message.append(words, ...(button ? [button] : []));
    app.append(message);
  };

  const tryAgain = () => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cs-button";
    button.textContent = "Try again";
    button.addEventListener("click", () => location.reload());
    return button;
  };

  window.addEventListener(
    "error",
    ({ target }) => {
      if (target instanceof HTMLScriptElement || (target instanceof HTMLLinkElement && target.rel === "stylesheet"))
        failed = true;
    },
    true,
  );

  window.addEventListener("load", () => {
    const count = reloads();
    if (!failed || count >= LIMIT) remember(0);
    if (!failed) return;
    if (count >= LIMIT) {
      say("Engage didn't load. Check your connection and try again.", tryAgain());
      return;
    }
    remember(count + 1);
    say("Loading Engage…");
    setTimeout(() => location.reload(), WAIT_MS);
  });
})();
