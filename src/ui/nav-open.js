const KEY = "engage:products-open";

/** @returns {Record<string, boolean>} */
function read() {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch {
    return {};
  }
}

/**
 * Which products are open in the sidebar, kept by this browser. A browser that keeps nothing starts with them closed.
 * @returns {{ has: (slug: string) => boolean, known: (slug: string) => boolean, set: (slug: string, open: boolean) => void }}
 */
export function openProducts() {
  const open = read();
  return {
    has: slug => Object.hasOwn(open, slug) && open[slug] === true,
    known: slug => Object.hasOwn(open, slug),
    set(slug, value) {
      open[slug] = value;
      try {
        localStorage.setItem(KEY, JSON.stringify(open));
      } catch {}
    },
  };
}
