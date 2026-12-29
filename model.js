// The list's rules, with no screen or storage code. Every change takes a
// state and returns a new one, so the previous state can be kept for Undo.

export const APP_ID = 'grocery-app';
export const VERSION = 1;

// To change how data is stored: raise VERSION and add a step here that turns
// the old version into the next one, e.g. { 1: (old) => ({ ...old, version: 2 }) }.
const MIGRATIONS = {};

export function emptyState() {
  return {
    app: APP_ID,
    version: VERSION,
    areas: [], // { id, name, note }, kept in walking order
    items: [], // see newItem
    currentAreaId: null, // "I'm in this aisle"
    lastBackupAt: null,
  };
}

function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function newItem(name) {
  return {
    id: newId(),
    name,
    areaId: null,
    qty: 1, // how many to get; always a whole number
    priceCents: null, // whole cents, for one or for one pound
    soldBy: 'each', // 'each' or 'lb'
    spot: '',
    produce: null, // counts toward the produce discount: true or false if set by hand, null to go by its area
    weight: null, // this trip's weight in pounds, as entered: '2.4' or '2 3/8'
    lastWeight: null, // the weight from an earlier trip, used as an estimate
    need: true,
    inCart: false,
    cartAt: null, // when it went in the cart, to sort Done
    autoPlaced: false, // its area came from this trip's cart check
  };
}

const tidy = (text) => String(text ?? '').trim().replace(/\s+/g, ' ');
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const patch = (list, id, change) => list.map((x) => (x.id === id ? { ...x, ...change } : x));

export const findItem = (state, id) => state.items.find((i) => i.id === id);
export const findArea = (state, id) => state.areas.find((a) => a.id === id);

// ---- Items ----

/** Adds an item to the list, or marks the existing one of that name as needed. */
export function quickAdd(state, text) {
  const name = tidy(text);
  if (!name) return state;
  const same = state.items.find((i) => i.name.toLowerCase() === name.toLowerCase());
  if (same) return same.need ? state : setNeed(state, same.id, true);
  return { ...state, items: [...state.items, newItem(name)] };
}

export function updateItem(state, id, change) {
  const next = { ...change };
  if ('name' in next) {
    next.name = tidy(next.name);
    if (!next.name) delete next.name;
  }
  if ('spot' in next) next.spot = tidy(next.spot);
  if ('qty' in next) next.qty = wholeQty(next.qty);
  if ('areaId' in next) {
    if (!findArea(state, next.areaId)) next.areaId = null;
    // Choosing a different area by hand makes the placement the user's own.
    if (next.areaId !== findItem(state, id)?.areaId) next.autoPlaced = false;
  }
  return { ...state, items: patch(state.items, id, next) };
}

export function deleteItem(state, id) {
  return { ...state, items: state.items.filter((i) => i.id !== id) };
}

export function setNeed(state, id, need) {
  const item = findItem(state, id);
  return { ...state, items: patch(state.items, id, { need, ...offTrip(item) }) };
}

/** What a trip's end clears from an item. Its weight becomes the estimate for next time. */
function offTrip(item) {
  return { inCart: false, cartAt: null, autoPlaced: false, weight: null, lastWeight: item.weight ?? item.lastWeight };
}

/** Records what the scale said, or null for no weight. Weighing an item means it is sold by the pound. */
export function setWeight(state, id, { weight, priceCents }) {
  return {
    ...state,
    items: patch(state.items, id, { soldBy: 'lb', priceCents, weight: parseWeight(weight ?? '') ? weightText(weight) : null }),
  };
}

/**
 * Checks an item into the cart, or takes it back out.
 * An item with no area is placed in the aisle the user says they are in.
 * An item that already has an area is never moved. Taking an item back out
 * also takes back a placement that the check itself made.
 */
export function setInCart(state, id, inCart, now = Date.now()) {
  const item = findItem(state, id);
  if (!item || item.inCart === inCart) return state;
  const change = { inCart, cartAt: inCart ? now : null };
  if (inCart && !item.areaId && state.currentAreaId) {
    change.areaId = state.currentAreaId;
    change.autoPlaced = true;
  }
  if (!inCart && item.autoPlaced) {
    change.areaId = null;
    change.autoPlaced = false;
  }
  return { ...state, items: patch(state.items, id, change) };
}

/** Ends a trip: clears the checks and keeps every item. */
export function resetTrip(state, { keepUnbought = false } = {}) {
  return {
    ...state,
    currentAreaId: null,
    items: state.items.map((i) => ({
      ...i,
      need: keepUnbought && i.need && !i.inCart,
      ...offTrip(i),
    })),
  };
}

// ---- Areas ----

export function addArea(state, name, note = '') {
  name = tidy(name);
  if (!name || state.areas.some((a) => a.name.toLowerCase() === name.toLowerCase())) return state;
  return { ...state, areas: [...state.areas, { id: newId(), name, note: tidy(note) }] };
}

export function updateArea(state, id, { name, note }) {
  const old = findArea(state, id);
  if (!old) return state;
  return { ...state, areas: patch(state.areas, id, { name: tidy(name) || old.name, note: tidy(note) }) };
}

/** Moves an area to a position in the walking order, counting from 0. */
export function placeArea(state, id, index) {
  const area = findArea(state, id);
  if (!area) return state;
  const areas = state.areas.filter((a) => a.id !== id);
  areas.splice(Math.max(0, Math.min(index, areas.length)), 0, area);
  return { ...state, areas };
}

/** Removes an area. Its items stay, and go back to "Not placed yet". */
export function deleteArea(state, id) {
  return {
    ...state,
    areas: state.areas.filter((a) => a.id !== id),
    currentAreaId: state.currentAreaId === id ? null : state.currentAreaId,
    items: state.items.map((i) => (i.areaId === id ? { ...i, areaId: null, autoPlaced: false } : i)),
  };
}

export function setCurrentArea(state, id) {
  return { ...state, currentAreaId: findArea(state, id) ? id : null };
}

// ---- Views ----

/** Groups items by area in walking order, "Not placed yet" (area null) first. Empty groups are left out. */
export function groupByArea(state, items) {
  return [null, ...state.areas]
    .map((area) => ({ area, items: items.filter((i) => i.areaId === (area?.id ?? null)).sort(byName) }))
    .filter((g) => g.items.length);
}

/** Every item from A to Z, whatever its area or checks, narrowed by a search. */
export function kitchenList(state, search = '') {
  const words = tidy(search).toLowerCase();
  return state.items.filter((i) => i.name.toLowerCase().includes(words)).sort(byName);
}

/** The shopping list: each area with what is left to get and what is already in the cart. */
export function shoppingList(state) {
  const needed = state.items.filter((i) => i.need);
  return {
    total: needed.length,
    left: needed.filter((i) => !i.inCart).length,
    groups: groupByArea(state, needed).map(({ area, items }) => ({
      area,
      left: items.filter((i) => !i.inCart),
      done: items.filter((i) => i.inCart),
    })),
    done: needed.filter((i) => i.inCart).sort((a, b) => (b.cartAt ?? 0) - (a.cartAt ?? 0)),
  };
}

// ---- Cart total and produce ----

/** Whether an item counts toward the produce discount: as set by hand, or else by its area's name. */
export function isProduce(state, item) {
  return item.produce ?? isProduceArea(findArea(state, item.areaId));
}
export const isProduceArea = (area) => /produce/i.test(area?.name ?? '');

/** Pounds times price per pound, rounded to a whole cent. */
export const weighedCents = (weight, priceCents) => Math.floor((parseWeight(weight) * priceCents + 5000) / 10000);

/**
 * What an item costs: { cents, weight, estimated }, or { missing: 'price' | 'weight' }.
 * A weight covers the whole purchase, so quantity doesn't multiply it.
 */
export function itemCost(item) {
  if (item.priceCents === null) return { missing: 'price' };
  if (item.soldBy !== 'lb') return { cents: item.priceCents * item.qty, estimated: false };
  const weight = item.weight ?? item.lastWeight;
  if (!weight) return { missing: 'weight' };
  return { cents: weighedCents(weight, item.priceCents), weight, estimated: !item.weight };
}

function addUp(items) {
  const sum = { count: items.length, cents: 0, exactCents: 0, estimated: 0, noPrice: 0, noWeight: 0 };
  for (const cost of items.map(itemCost)) {
    if (cost.missing) {
      sum[cost.missing === 'price' ? 'noPrice' : 'noWeight'] += 1;
      continue;
    }
    sum.cents += cost.cents;
    if (cost.estimated) sum.estimated += 1;
    else sum.exactCents += cost.cents;
  }
  return sum;
}

export function cartTotals(state) {
  const cart = state.items.filter((i) => i.inCart);
  return { all: addUp(cart), produce: addUp(cart.filter((i) => isProduce(state, i))) };
}

/** From a total in cents, the next multiple of $10 and how far away it is. */
export function nextTen(cents) {
  const target = (Math.floor(cents / 1000) + 1) * 1000;
  return { target, more: target - cents };
}

// ---- Weights ----

/** Weights as one tidy form: '2,5' -> '2.5', '2-3/8' -> '2 3/8', '0 3/8' -> '3/8'. */
export function weightText(text) {
  return tidy(text).replace(',', '.').replace(/\s*\/\s*/, '/').replace(/^(\d+)\s*-\s*(?=\d+\/)/, '$1 ').replace(/^0+ (?=\d+\/)/, '').replace(/(\d)\.$/, '$1');
}

/**
 * Pounds as a whole number of ten-thousandths, which holds both 2.375 and
 * 2 3/8 exactly. '' -> null; zero or anything unclear -> undefined.
 */
export function parseWeight(text) {
  const clean = weightText(text);
  if (!clean) return null;
  let units;
  const fraction = /^(?:(\d{1,3}) )?(\d{1,2})\/(2|4|8|16)$/.exec(clean);
  const decimal = /^(\d{0,3})(?:\.(\d{0,4}))?$/.exec(clean);
  if (fraction && Number(fraction[2]) < Number(fraction[3])) {
    units = Number(fraction[1] ?? 0) * 10000 + (Number(fraction[2]) * 10000) / Number(fraction[3]);
  } else if (decimal) {
    units = Number(decimal[1] || 0) * 10000 + Number((decimal[2] ?? '').padEnd(4, '0'));
  }
  return units || undefined;
}

// ---- Money and quantities ----

export function wholeQty(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(1, Math.min(n, 999)) : 1;
}

/** "3.49" -> 349, "" -> null, anything unclear -> undefined. Never uses decimal arithmetic. */
export function parsePrice(text) {
  const clean = String(text).trim().replace(/^\$\s*/, '');
  if (!clean) return null;
  const m = /^(\d{0,5})(?:[.,](\d{0,2}))?$/.exec(clean);
  if (!m || !(m[1] || m[2])) return undefined;
  return Number(m[1] || 0) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export function formatPrice(cents) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

// ---- Saving, loading and backups ----

export class DataError extends Error {}

const savedWeight = (w) => (typeof w === 'string' && parseWeight(w) ? weightText(w) : null);

/**
 * Turns saved text or a backup file into a state, bringing older versions
 * forward. Throws a DataError rather than guess when the data isn't usable.
 * Fields it doesn't know are kept.
 */
export function parseState(text) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    throw new DataError("This file can't be read. It isn't a grocery list backup, or it is damaged.");
  }
  if (data?.app !== APP_ID || !Number.isInteger(data.version) || data.version < 1) {
    throw new DataError("This isn't a grocery list backup.");
  }
  if (data.version > VERSION) {
    throw new DataError('This was saved by a newer version of the app. Close the app, open it again to update, then retry.');
  }
  while (data.version < VERSION) data = MIGRATIONS[data.version](data);

  const usable = (list) =>
    Array.isArray(list) &&
    list.every((x) => x && typeof x.id === 'string' && x.id && typeof x.name === 'string' && x.name.trim()) &&
    new Set(list.map((x) => x.id)).size === list.length;
  if (!usable(data.areas) || !usable(data.items)) throw new DataError('This grocery list data is damaged.');

  const areaIds = new Set(data.areas.map((a) => a.id));
  return {
    ...emptyState(),
    ...data,
    currentAreaId: areaIds.has(data.currentAreaId) ? data.currentAreaId : null,
    areas: data.areas.map((a) => ({ ...a, note: tidy(a.note) })),
    items: data.items.map((i) => {
      const need = i.need === true;
      const inCart = need && i.inCart === true;
      const areaId = areaIds.has(i.areaId) ? i.areaId : null;
      return {
        ...newItem(i.name),
        ...i,
        areaId,
        qty: wholeQty(i.qty ?? 1),
        priceCents: Number.isInteger(i.priceCents) && i.priceCents >= 0 ? i.priceCents : null,
        soldBy: i.soldBy === 'lb' ? 'lb' : 'each',
        spot: tidy(i.spot),
        produce: typeof i.produce === 'boolean' ? i.produce : null,
        weight: savedWeight(i.weight),
        lastWeight: savedWeight(i.lastWeight),
        need,
        inCart,
        cartAt: inCart && Number.isFinite(i.cartAt) ? i.cartAt : null,
        autoPlaced: inCart && areaId !== null && i.autoPlaced === true,
      };
    }),
  };
}
