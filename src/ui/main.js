import "@oneloneraven/core-suite-ui/index.css";
import "./styles.css";
import { h } from "./dom.js";
import { homePage } from "./pages/home.js";
import { hubPage } from "./pages/hub.js";
import { notificationsPage } from "./pages/notifications.js";
import {
  homeRedirectPage,
  inboxRedirectPage,
  itemRedirectPage,
  releaseRedirectPage,
  repositoriesRedirectPage,
} from "./pages/redirects.js";
import { otherRepositoriesPage } from "./pages/repositories.js";
import { createRouter } from "./router.js";
import { mountShell } from "./shell.js";

const shell = mountShell();

const router = createRouter({
  container: shell.main,
  routes: [
    { key: "home", pattern: /^\/$/, mount: homePage },
    { key: "other-repositories", pattern: /^\/other-repositories$/, mount: otherRepositoriesPage },
    { key: "notifications", pattern: /^\/notifications$/, mount: notificationsPage },
    { key: "home-redirect", pattern: /^\/(?:search|releases)$/, mount: homeRedirectPage },
    { key: "repositories-redirect", pattern: /^\/repositories$/, mount: repositoriesRedirectPage },
    { key: "item-redirect", pattern: /^\/items\/([^/]+)$/, mount: itemRedirectPage },
    { key: "inbox-redirect", pattern: /^\/inbox$/, mount: inboxRedirectPage },
    { key: "release-redirect", pattern: /^\/releases\/([^/]+)$/, mount: releaseRedirectPage },
    { key: "hub", pattern: /^\/([a-z0-9-]+)(?:\/([a-z0-9-]+)(?:\/([^/]+))?)?$/, mount: hubPage },
  ],
  notFound: container => {
    document.title = "Not found – Engage";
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
  onChange: ({ path }) => shell.highlight(path),
});

router.start();
