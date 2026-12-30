const QUERY = window.matchMedia("(max-width: 47.99rem)");

/** Whether the page has the phone layout: the same width as the stylesheet's. */
export const isPhone = () => QUERY.matches;

/**
 * @param {() => void} listener called when the layout changes between phone and desktop
 * @returns {() => void} stops calling it
 */
export function onLayoutChange(listener) {
  QUERY.addEventListener("change", listener);
  return () => QUERY.removeEventListener("change", listener);
}
