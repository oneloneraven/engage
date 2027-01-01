import { getCounts, getItem, getRelease } from "../api.js";
import { failure, loading, replace } from "../dom.js";
import { OTHER_REPOSITORIES } from "../products/pages.js";
import { finishApproval, pageApprovedFrom } from "../release-progress.js";
import { navigate } from "../router.js";

/**
 * `/items/<id>` from notifications and older links: sends you to the item in its product's inbox.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context
 * @returns {import("../router.js").Page}
 */
export function itemRedirectPage(container, context) {
  container.append(loading("Opening the item…"));
  let alive = true;
  const [id] = context.params;
  Promise.all([getItem(id), getCounts()])
    .then(([item, counts]) => {
      if (!alive) return;
      const route = counts.byProduct[item.product]?.route ?? item.product;
      const reply = context.query.has("reply") ? "?reply" : "";
      navigate(`/${encodeURIComponent(route)}/inbox/${encodeURIComponent(id)}${reply}`, { replace: true });
    })
    .catch(error => {
      if (alive) replace(container, failure(error.message));
    });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}

/**
 * The old `/inbox`: a product's filters go to that product's inbox, and anything else to Home.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context
 * @returns {import("../router.js").Page}
 */
export function inboxRedirectPage(container, context) {
  container.append(loading());
  let alive = true;
  const query = new URLSearchParams(context.query);
  const slug = query.get("product");
  query.delete("product");
  query.delete("search");
  getCounts()
    .then(counts => {
      if (!alive) return;
      const route = slug ? (counts.byProduct[slug]?.route ?? null) : null;
      const rest = query.size ? `?${query}` : "";
      navigate(route ? `/${encodeURIComponent(route)}/inbox${rest}` : "/", { replace: true });
    })
    .catch(error => {
      if (alive) replace(container, failure(error.message));
    });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}

/**
 * `/releases/<id>` from Coraxia, notifications and older links. Coming back from approving, it goes to the page you left
 * and finishes the approval there; otherwise it opens the release in its product's hub.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context
 * @returns {import("../router.js").Page}
 */
export function releaseRedirectPage(container, context) {
  container.append(loading("Opening the release…"));
  let alive = true;
  const [id] = context.params;
  const from = pageApprovedFrom(id);
  if (from) {
    finishApproval(id, { expected: true });
    queueMicrotask(() => navigate(from, { replace: true }));
    return { update() {}, destroy() {} };
  }
  Promise.all([getRelease(id), getCounts()])
    .then(([{ release }, counts]) => {
      if (!alive) return;
      const route = counts.byProduct[release.product]?.route ?? release.product;
      navigate(`/${encodeURIComponent(route)}/releases/${encodeURIComponent(id)}`, { replace: true });
    })
    .catch(error => {
      if (alive) replace(container, failure(error.message));
    });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}

/**
 * The old `/repositories`: goes to the first product with a failing repository, or to the other repositories.
 * @param {HTMLElement} container
 * @returns {import("../router.js").Page}
 */
export function repositoriesRedirectPage(container) {
  container.append(loading());
  let alive = true;
  getCounts()
    .then(({ byProduct }) => {
      if (!alive) return;
      const failing = Object.entries(byProduct).find(([, product]) => product.repositoriesFailing?.length);
      const route = failing && (failing[1].route ?? failing[0]);
      navigate(route ? `/${encodeURIComponent(route)}/repositories` : OTHER_REPOSITORIES, { replace: true });
    })
    .catch(error => {
      if (alive) replace(container, failure(error.message));
    });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}

/**
 * The old `/search` and `/releases`: each product has its own now, and Home shows what's waiting in all of them.
 * @returns {import("../router.js").Page}
 */
export function homeRedirectPage() {
  queueMicrotask(() => navigate("/", { replace: true }));
  return { update() {}, destroy() {} };
}

/**
 * The old `/notifications`, which the Android app and older notifications still open.
 * @returns {import("../router.js").Page}
 */
export function settingsRedirectPage() {
  queueMicrotask(() => navigate("/settings", { replace: true }));
  return { update() {}, destroy() {} };
}
