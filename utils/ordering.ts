// Custom (drag-and-drop) ordering for list items.
//
// An item's position is stored in `dynamics.order` (a number, ascending).
// Items that were never moved have no `order`, so they fall back to their
// creation time: lists keep their historical "oldest first" order and new
// items land at the bottom without needing an order of their own.
//
// Moving an item normally rewrites only that item, giving it a key halfway
// between its new neighbours. When there is no room left between them (equal
// keys, or float precision exhausted after many moves into the same gap), the
// whole list is renumbered instead.

type Orderable = {
  id: string;
  createdAt?: number | string;
  dynamics?: { order?: number } | null;
};

export type OrderChange = { id: string; order: number };

const STEP = 1000;

const createdAtMs = (value: number | string | undefined): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // The API returns Unix seconds; locally built items may carry milliseconds.
    return value < 1e11 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const asNumber = Number(value);
    if (value.trim() !== '' && Number.isFinite(asNumber)) return createdAtMs(asNumber);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
};

export const getOrderKey = (item: Orderable): number => {
  const order = item.dynamics?.order;
  return typeof order === 'number' && Number.isFinite(order) ? order : createdAtMs(item.createdAt);
};

/** Sorts by order key. The sort is stable, so ties keep their incoming order. */
export const sortByOrder = <T extends Orderable>(items: T[]): T[] =>
  [...items].sort((a, b) => getOrderKey(a) - getOrderKey(b));

/**
 * Works out the new order keys for moving `list[from]` to index `to`.
 * `list` must be the list as displayed (sorted by order key).
 * Returns only the items whose key changes — usually just the moved one.
 */
export const computeReorder = <T extends Orderable>(list: T[], from: number, to: number): OrderChange[] => {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [];

  const reordered = [...list];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved);

  const prevKey = to > 0 ? getOrderKey(reordered[to - 1]) : undefined;
  const nextKey = to < reordered.length - 1 ? getOrderKey(reordered[to + 1]) : undefined;

  let key: number | undefined;
  if (prevKey === undefined && nextKey !== undefined) {
    key = nextKey - STEP;
  } else if (nextKey === undefined && prevKey !== undefined) {
    key = prevKey + STEP;
  } else if (prevKey !== undefined && nextKey !== undefined) {
    const mid = (prevKey + nextKey) / 2;
    if (prevKey < mid && mid < nextKey) key = mid;
  }
  if (key !== undefined) return [{ id: moved.id, order: key }];

  // No room between the neighbours: spread the whole list evenly over the
  // range it already occupies (or STEP apart if that range is too narrow).
  const keys = reordered.map(getOrderKey);
  const min = Math.min(...keys);
  const max = Math.max(...keys);
  const spread = (max - min) / (reordered.length - 1);
  const step = spread >= 1 ? spread : STEP;
  return reordered
    .map((item, i) => ({ id: item.id, order: min + i * step, current: keys[i] }))
    .filter(change => change.order !== change.current)
    .map(({ id, order }) => ({ id, order }));
};

/** Applies order changes to a list of items (any type, any order). */
export const applyOrderChanges = <T extends Orderable>(items: T[], changes: OrderChange[]): T[] => {
  if (changes.length === 0) return items;
  const byId = new Map(changes.map(change => [change.id, change.order]));
  return items.map(item =>
    byId.has(item.id)
      ? { ...item, dynamics: { ...(item.dynamics ?? {}), order: byId.get(item.id) } }
      : item
  );
};
