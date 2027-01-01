const ORDER = ["core", "deaftly", "cl", "beyond-borders", "brand"];

/** @param {string} slug */
const placeOf = slug => {
  const place = ORDER.indexOf(slug);
  return place === -1 ? ORDER.length : place;
};

/**
 * The sidebar's fixed order. A product with no place in it follows, in the order given.
 * @template {{ slug: string }} T
 * @param {T[]} products
 * @returns {T[]}
 */
export const inSidebarOrder = products => [...products].sort((a, b) => placeOf(a.slug) - placeOf(b.slug));
