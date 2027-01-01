import "@oneloneraven/core-suite-ui/index.css";
import "./styles.css";
import { h } from "./dom.js";
import { updatedStamp } from "./live.js";
import { homePage } from "./pages/home.js";
import { hubPage } from "./pages/hub.js";
import {
  homeRedirectPage,
  inboxRedirectPage,
  itemRedirectPage,
  releaseRedirectPage,
  repositoriesRedirectPage,
  settingsRedirectPage,
} from "./pages/redirects.js";
import { otherRepositoriesPage } from "./pages/repositories.js";
import { settingsPage } from "./pages/settings.js";
import { leavePage } from "./release-progress.js";
import { createRouter } from "./router.js";
import { mountShell } from "./shell.js";

const shell = mountShell();

let shown = location.pathname;

const router = createRouter({
  container: shell.main,
  routes: [
    { key: "home", pattern: /^\/$/, mount: homePage },
    { key: "other-repositories", pattern: /^\/other-repositories$/, mount: otherRepositoriesPage },
    { key: "settings", pattern: /^\/settings$/, mount: settingsPage },
    { key: "settings-redirect", pattern: /^\/notifications$/, mount: settingsRedirectPage },
    { key: "home-redirect", pattern: /^\/(?:search|releases)$/, mount: homeRedirectPage },
    { key: "repositories-redirect", pattern: /^\/repositories$/, mount: repositoriesRedirectPage },
    { key: "item-redirect", pattern: /^\/items\/([^/]+)$/, mount: itemRedirectPage },
    { key: "inbox-redirect", pattern: /^\/inbox$/, mount: inboxRedirectPage },
    { key: "release-redirect", pattern: /^\/releases\/([^/]+)$/, mount: releaseRedirectPage },
    { key: "hub", pattern: /^\/([a-z0-9-]+)(?:\/([a-z0-9-]+)(?:\/([^/]+))?)?$/, mount: hubPage },
  ],
  notFound: container => {
    document.title = "Not found – Engage";
    updatedStamp().hidden = true;
    container.append(
      h("div", { class: "cs-page-header" }, h("h1", { class: "cs-title" }, "Not found")),
      h(
        "p",
        { class: "empty" },
        "That page doesn't exist. ",
        h("a", { href: "/", "data-link": "" }, "Go to Home"),
        ".",
      ),
    );
    return { update() {}, destroy() {} };
  },
  onChange: ({ path }, key) => {
    if (path !== shown) leavePage();
    shown = path;
    shell.highlight(path, { passing: key.endsWith("-redirect") });
  },
});

router.start();
