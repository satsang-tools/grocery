import * as m from './model.js';

const KEY = 'grocery.data';
const BEFORE_RESTORE = 'grocery.beforeRestore';
const DAMAGED = 'grocery.damaged';
const TAB = 'grocery.tab';

const $ = (id) => document.getElementById(id);
const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const day = (ms) => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

let state = m.emptyState();
let loadProblem = null; // set when saved data can't be used; nothing is written until the user decides
let undoTo = null;
let toastTimer;
let tab = localStorage.getItem(TAB) || 'kitchen';
let doneFolded = false;
const unfolded = new Set(); // finished areas the user opened
const scrolls = {};

// ---- Saving ----

function load() {
  const text = localStorage.getItem(KEY);
  loadProblem = null;
  if (text === null) {
    state = m.emptyState();
    return;
  }
  try {
    state = m.parseState(text);
  } catch (error) {
    loadProblem = error instanceof m.DataError ? error.message : String(error);
  }
}

function save(next) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    $('warning').hidden = true;
  } catch {
    $('warning').textContent = "The last change could not be saved. The phone's storage may be full. Make a backup before closing the app.";
    $('warning').hidden = false;
  }
}

const money = (cents) => `$${m.formatPrice(cents)}`;

/** Saves a change and redraws. With a message, offers Undo, back to `before`. */
function commit(next, message, extra = '', before = state) {
  if (next === state) return;
  save(next);
  render();
  if (message) {
    undoTo = before;
    toast(message, `${extra}<button data-do="undo">Undo</button>`);
  } else {
    hideToast();
  }
}

function toast(message, buttons = '') {
  $('toast').innerHTML = `<span>${esc(message)}</span>${buttons}`;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 8000);
}

function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  undoTo = null;
}

// ---- Drawing ----

const heading = (area, extra = '') =>
  `<h2>${esc(area ? area.name : 'Not placed yet')} <span class="soft">${esc([extra, area?.note].filter(Boolean).join(' · '))}</span></h2>`;

/** The price, or for something in the cart, how its cost was worked out. */
function priceText(item) {
  const cost = item.inCart ? m.itemCost(item) : null;
  if (cost?.missing === 'price') return item.weight ? `${item.weight} lb, no price` : 'no price';
  const price = item.priceCents === null ? '' : money(item.priceCents) + (item.soldBy === 'lb' ? '/lb' : '');
  if (cost?.missing) return `${price}, no weight`;
  if (cost?.weight) return `${cost.estimated ? 'about ' : ''}${cost.weight} lb × ${money(item.priceCents)} = ${money(cost.cents)}`;
  if (cost && item.qty > 1) return `${item.qty} × ${price} = ${money(cost.cents)}`;
  return price;
}

function itemRow(item, action, checked, detail) {
  const price = priceText(item);
  const small = [detail, item.spot, price].filter(Boolean).join(' · ');
  return `<div class="row">
    <button class="check" role="checkbox" aria-checked="${checked}" data-do="${action}" data-id="${esc(item.id)}">
      <i aria-hidden="true"></i><span><b>${esc(item.name)}</b>${item.qty > 1 ? ` ×${item.qty}` : ''}${small ? `<span class="soft">${esc(small)}</span>` : ''}</span>
    </button>
    ${action === 'cart' && checked && item.soldBy === 'lb' ? `<button class="weigh" data-do="weigh" data-id="${esc(item.id)}" aria-label="Weight of ${esc(item.name)}">lb</button>` : ''}
    ${action === 'cart' && checked ? `<button class="ten" data-do="ten" data-id="${esc(item.id)}" aria-pressed="${m.isProduce(state, item)}" aria-label="${esc(item.name)} counts toward the $10"><span>$10</span></button>` : ''}
    <button class="more" data-do="edit-item" data-id="${esc(item.id)}" aria-label="Edit ${esc(item.name)}">•••</button>
  </div>`;
}

function kitchenScreen() {
  const search = $('quick-text').value;
  const items = m.kitchenList(state, search);
  if (!state.items.length) return '<p>Walk around the kitchen and type or dictate what you need. Each item stays here for next time; just check it when you run out.</p>';
  if (!items.length) return '<p>Not in your items yet. Tap Add to put it on the list.</p>';
  return `<div class="card">${items.map((i) => itemRow(i, 'need', i.need, i.inCart ? 'In the cart' : '')).join('')}</div>`;
}

function shopScreen() {
  const list = m.shoppingList(state);
  if (!list.total) return '<p>Nothing on the list. Check what you need in Kitchen and it will show up here.</p>';
  const rows = (items, detail = () => '') => items.map((i) => itemRow(i, 'cart', i.inCart, detail(i))).join('');
  const areaName = (i) => m.findArea(state, i.areaId)?.name ?? 'Not placed yet';
  let html = list.left ? '' : '<p><b>Everything is in the cart.</b></p>';
  for (const { area, left, done } of list.groups) {
    if (left.length) {
      html += heading(area, `${left.length} left`) + `<div class="card">${rows(left)}</div>`;
    } else {
      const id = area?.id ?? '';
      const open = unfolded.has(id);
      html += `<button class="fold" data-do="fold" data-id="${esc(id)}" aria-expanded="${open}"><b>✓ ${esc(area ? area.name : 'Not placed yet')}</b><span class="soft">${done.length} done</span>${open ? '▴' : '▾'}</button>`;
      if (open) html += `<div class="card done">${rows(done)}</div>`;
    }
  }
  if (list.done.length) {
    html += `<button class="fold" data-do="fold-done" aria-expanded="${!doneFolded}"><b>Done</b><span class="soft">${list.done.length} in the cart</span>${doneFolded ? '▾' : '▴'}</button>`;
    if (!doneFolded) html += `<div class="card done">${rows(list.done, areaName)}</div><p class="soft">Tap an item to take it back out. Tap $10 to count it toward the $10 for produce, or not.</p>`;
  }
  return html + '<button class="wide" data-do="finish">Finish trip…</button>';
}

/** The running total and progress toward $10 of produce, saying plainly what is estimated or left out. */
function totalsBar() {
  const { all, produce } = m.cartTotals(state);
  const leftOut = (sum) => [sum.noPrice && `${sum.noPrice} with no price`, sum.noWeight && `${sum.noWeight} with no weight`].filter(Boolean).join(', ');
  const line = (label, sum, notes) =>
    `<div><b>${label}: ${sum.estimated ? 'about ' : ''}${money(sum.cents)}</b> <span class="soft">${esc(notes.filter(Boolean).join(' '))}</span></div>`;
  const notes = (sum) => [
    sum.estimated && `Includes ${count(sum.estimated, 'estimated weight')}.`,
    leftOut(sum) && `Not counted: ${leftOut(sum)}.`,
  ];
  const { ready, next: more, groups } = m.checkoutGroups(state);
  const about = produce.estimated ? 'About ' : '';
  const small = [
    ready && produce.estimated && 'Counts on estimated weights.',
    ready ? `${about}${money(produce.cents)} of produce.` : '',
    ...notes(produce),
  ].filter(Boolean).join(' ');
  return `<div id="totals">${line('Cart', all, notes(all))}
    <button id="goal" data-do="groups" ${groups.length ? '' : 'disabled'}>
      <span class="goal"><b>${ready ? `${count(ready, 'group')} of $10+` : `${about}${money(produce.cents)} toward $10`}</b><b>${money(more)} ${ready ? 'to next' : 'to go'}</b></span>
      <span class="bar" aria-hidden="true"><i style="width:${Math.max(0, 1000 - more) / 10}%"></i></span>
      <span class="under"><span class="soft">${esc(small)}</span>${groups.length ? '<b>See groups ›</b>' : ''}</span>
    </button></div>`;
}

/** What to bring to the register for each checkout. */
function groupsSheet() {
  const { ready, groups, next, missing } = m.checkoutGroups(state);
  const { all, produce } = m.cartTotals(state);
  const amount = (g) => `${g.estimated ? 'about ' : ''}${money(g.cents)}`;
  const what = (l) => {
    if (l.qty === null) return `${l.estimated ? 'about ' : ''}${l.item.weight ?? l.item.lastWeight} lb`;
    return l.item.qty > 1 ? `${l.qty} of ${l.item.qty}` : '';
  };
  const card = (g, n) => {
    const over = g.cents - 1000;
    let note = '';
    if (over >= 0 && g.estimated) note = 'Uses an estimated weight. Weigh it to be sure of $10.';
    else if (over >= 0 && over < 25 && g.weighed) note = `Only ${money(over)} over $10. The register may weigh it a little lighter.`;
    return `<h3><span>${ready ? `Checkout ${n + 1}` : 'So far'}</span><span>${amount(g)}</span></h3>
      <ul class="card">${g.lines.map((l) => `<li><span>${esc(l.item.name)} <span class="soft">${esc(what(l))}</span></span><span>${money(l.cents)}</span></li>`).join('')}</ul>
      ${note ? `<p class="soft">${esc(note)}</p>` : ''}`;
  };
  const rest = all.cents - produce.cents;
  openSheet(`<h2>${ready ? `${count(ready, 'checkout')} of $10 or more` : 'Not at $10 yet'}</h2>
    ${ready ? '<p class="soft">Each one earns its own $5 discount. All your produce is included, spread so each group is safely over $10 where possible.</p>' : ''}
    ${groups.map(card).join('')}
    <p>${money(next)} more produce makes ${ready ? 'another group' : 'a group of $10'}. The items may move between groups as you add more.</p>
    ${missing.length ? `<p>Not in a group yet, because the price or weight is missing: ${esc(missing.map((i) => i.name).join(', '))}.</p>` : ''}
    ${rest > 0 ? `<p>The rest of your cart, ${money(rest)}, can go with any checkout.</p>` : ''}
    <div class="actions"><button type="button" class="primary" data-do="close">Done</button></div>`);
}

function areasScreen() {
  const rows = state.areas.map((a, n) => {
    const id = esc(a.id);
    const items = state.items.filter((i) => i.areaId === a.id).length;
    return `<div class="row">
      <button class="name" data-do="edit-area" data-id="${id}">${esc(a.name)}<span class="soft"> · ${count(items, 'item')}${a.note ? `<br>${esc(a.note)}` : ''}</span></button>
      <button class="move" data-do="up" data-id="${id}" aria-label="Move ${esc(a.name)} earlier" ${n ? '' : 'disabled'}>▲</button>
      <button class="move" data-do="down" data-id="${id}" aria-label="Move ${esc(a.name)} later" ${n < state.areas.length - 1 ? '' : 'disabled'}>▼</button>
    </div>`;
  }).join('');
  return `<p class="soft">Put these in the order you walk the store. Tap a name to add a note, rename or delete it.</p>
    ${rows ? `<div class="card">${rows}</div>` : '<p>No areas yet. Start with the first one you reach, such as Produce.</p>'}`;
}

function backupScreen() {
  return `<p>Your list is stored only on this device. A backup is a file holding all of it. Keep it somewhere else, such as your email or cloud storage.</p>
    <p class="soft">${count(state.items.length, 'item')}, ${count(state.areas.length, 'area')}. Last backup: ${state.lastBackupAt ? esc(day(state.lastBackupAt)) : 'never'}.</p>
    <button class="wide primary" data-do="backup">Back up to a file</button>
    <button class="wide" data-do="choose-file">Restore from a file…</button>
    ${localStorage.getItem(BEFORE_RESTORE) ? '<button class="wide" data-do="unrestore">Go back to the list from before the last restore…</button>' : ''}`;
}

function problemScreen() {
  return `<p><b>The saved list couldn't be opened.</b></p><p>${esc(loadProblem)}</p><p>Nothing has been deleted.</p>
    <button class="wide" data-do="save-damaged">Save a copy of the unreadable data</button>
    <button class="wide primary" data-do="choose-file">Restore from a backup…</button>
    <button class="wide danger" data-do="start-empty">Start with an empty list…</button>`;
}

const SCREENS = {
  kitchen: ['Kitchen', kitchenScreen],
  shop: ['Shop', shopScreen],
  areas: ['Areas', areasScreen],
  backup: ['Backup', backupScreen],
};

function render() {
  if (!SCREENS[tab]) tab = 'kitchen';
  const focused = document.activeElement?.closest('#main [data-do]')?.dataset;
  const [title, draw] = SCREENS[tab];
  const list = m.shoppingList(state);
  $('title').textContent = loadProblem ? 'Grocery list' : title;
  $('count').textContent = loadProblem ? '' : { kitchen: `${list.total} on the list`, shop: list.total ? `${list.left} of ${list.total} left` : '' }[tab] ?? '';
  $('main').innerHTML = loadProblem ? problemScreen() : draw();
  $('tabs').hidden = Boolean(loadProblem);
  $('quick').hidden = Boolean(loadProblem) || !['kitchen', 'areas'].includes(tab);
  for (const b of $('tabs').children) b.setAttribute('aria-current', b.dataset.id === tab ? 'page' : 'false');

  const here = m.findArea(state, state.currentAreaId);
  $('here').hidden = Boolean(loadProblem) || tab !== 'shop' || !list.total;
  $('here').innerHTML = `${totalsBar()}<button data-do="pick-here" class="${here ? 'on' : ''}">${here ? `I'm in ${esc(here.name)}` : "I'm in this aisle…"}</button>`;

  // Redrawing replaces the buttons, so put keyboard focus back where it was.
  if (focused) {
    const same = [...$('main').querySelectorAll(`[data-do="${focused.do}"]`)].find((b) => b.dataset.id === focused.id);
    same?.focus({ preventScroll: true });
  }
}

function showTab(next) {
  scrolls[tab] = scrollY;
  tab = next;
  localStorage.setItem(TAB, tab);
  const what = tab === 'areas' ? 'Add an area' : 'Add or find an item';
  $('quick-text').value = '';
  $('quick-text').placeholder = what;
  $('quick-text').setAttribute('aria-label', what);
  render();
  scrollTo(0, scrolls[tab] ?? 0);
}

// ---- Sheets ----

let onSubmit = null;

function openSheet(html, submit = null, onTop = false) {
  onSubmit = submit;
  $('sheet').classList.toggle('top', onTop);
  $('sheet').innerHTML = `<form method="dialog" novalidate>${html}</form>`;
  if (!$('sheet').open) $('sheet').showModal();
  // Start on the heading, so the phone's keyboard stays down until a field is tapped.
  const title = $('sheet').querySelector('h2');
  title.tabIndex = -1;
  title.focus();
  $('sheet').scrollTop = 0;
}
const closeSheet = () => $('sheet').close();
const CANCEL = '<button type="button" data-do="close">Cancel</button>';

function confirmSheet(title, text, button, action) {
  openSheet(`<h2>${esc(title)}</h2><p>${esc(text)}</p><p class="error" role="alert"></p><div class="actions">${CANCEL}<button class="primary">${esc(button)}</button></div>`, action);
}

function fail(form, message) {
  form.querySelector('.error').textContent = message;
  return false;
}

function itemSheet(id) {
  const item = m.findItem(state, id);
  const areas = state.areas.map((a) => `<option value="${esc(a.id)}" ${a.id === item.areaId ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  const sold = (value, label) => `<label><input type="radio" name="soldBy" value="${value}" ${item.soldBy === value ? 'checked' : ''}><span>${label}</span></label>`;
  openSheet(`<h2>Edit item</h2>
    <label><span>Name</span><input name="name" value="${esc(item.name)}" maxlength="80" autocomplete="off"></label>
    <label><span>Area</span><select name="areaId"><option value="">Not placed yet</option>${areas}</select></label>
    <label><span>Spot, such as "top shelf, left end"</span><input name="spot" value="${esc(item.spot)}" maxlength="120" autocomplete="off"></label>
    <fieldset><legend>How many</legend><div class="qty">
      <button type="button" data-do="less" aria-label="One fewer">−</button>
      <input name="qty" value="${item.qty}" inputmode="numeric" aria-label="How many" autocomplete="off">
      <button type="button" data-do="plus" aria-label="One more">+</button></div></fieldset>
    <div class="pair">
      <label><span>Price (optional)</span><input name="price" value="${item.priceCents === null ? '' : m.formatPrice(item.priceCents)}" inputmode="decimal" autocomplete="off"></label>
      <fieldset><legend>Sold</legend><div class="pick">${sold('each', 'Each')}${sold('lb', 'By lb')}</div></fieldset>
    </div>
    <label class="tick"><input type="checkbox" name="produce" ${m.isProduce(state, item) ? 'checked' : ''}><span>Counts toward the $10 for produce</span></label>
    <p class="error" role="alert"></p>
    <div class="actions"><button type="button" class="danger" data-do="delete-item" data-id="${esc(id)}">Delete</button>${CANCEL}<button class="primary">Save</button></div>`,
  (form) => {
    const f = new FormData(form);
    const priceCents = m.parsePrice(f.get('price'));
    if (!f.get('name').trim()) return fail(form, 'The item needs a name.');
    if (!/^\s*[1-9]\d{0,2}\s*$/.test(f.get('qty'))) return fail(form, 'How many should be a whole number from 1 to 999.');
    if (priceCents === undefined) return fail(form, 'The price should look like 3.49.');
    commit(m.updateItem(state, id, {
      name: f.get('name'), areaId: f.get('areaId') || null, spot: f.get('spot'), qty: f.get('qty'), priceCents, soldBy: f.get('soldBy'),
      produce: produceSet ? tick.checked : item.produce,
    }), 'Saved.');
  });
  // Until it is set by hand, the produce checkmark follows the chosen area.
  const { produce: tick, areaId } = $('sheet').querySelector('form').elements;
  let produceSet = false;
  tick.addEventListener('change', () => { produceSet = true; });
  areaId.addEventListener('change', () => {
    if (item.produce === null && !produceSet) tick.checked = m.isProduceArea(m.findArea(state, areaId.value));
  });
}

const POUNDS = ['1', '2', '3', '4'];
const EIGHTHS = ['1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8'];

/**
 * Asks for the scale's weight. Pounds and a fraction can both be tapped, so the
 * phone's keyboard stays away unless a field is tapped. It opens at the top of
 * the screen, clear of that keyboard. `check` is the cart check it follows, if any:
 * { before, message, extra }, so one Undo covers both.
 */
function weightSheet(id, check = null) {
  const item = m.findItem(state, id);
  const chip = (f) => `<button type="button" data-fraction="${f}">${f || 'None'}</button>`;
  openSheet(`<h2>Weight of ${esc(item.name)}</h2>
    <div class="pair">
      <label><span>Pounds</span><input name="weight" value="${esc(item.weight ?? '')}" inputmode="decimal" autocomplete="off"></label>
      <label><span>Price per pound</span><input name="price" value="${item.priceCents === null ? '' : m.formatPrice(item.priceCents)}" inputmode="decimal" autocomplete="off"></label>
    </div>
    <div class="chips" role="group" aria-label="Whole pounds">${POUNDS.map((n) => `<button type="button" data-pounds="${n}">${n}</button>`).join('')}</div>
    <div class="chips" role="group" aria-label="Fraction of a pound">${[...EIGHTHS, ''].map(chip).join('')}</div>
    <p id="sum" role="status"></p>
    <p class="error" role="alert"></p>
    <div class="actions"><button type="button" data-do="close">${check ? 'Skip' : 'Cancel'}</button><button class="primary">Save</button></div>`,
  (form) => {
    const weight = entered();
    const priceCents = m.parsePrice(price.value);
    if (m.parseWeight(weight) === undefined) return fail(form, 'The weight should look like 2.4 or 2 3/8.');
    if (priceCents === undefined) return fail(form, 'The price should look like 0.59.');
    const next = m.setWeight(state, id, { weight, priceCents });
    const saved = m.findItem(next, id);
    const message = check?.message ?? `${item.name}:`;
    commit(next, `${message} ${saved.weight ? priceText(saved) : 'No weight entered'}.`, check?.extra, check?.before);
  }, true);

  const form = $('sheet').querySelector('form');
  const { weight: field, price } = form.elements;
  const entered = () => m.weightText(field.value);
  /** What the field holds, as whole pounds and a fraction. A decimal keeps only its whole pounds. */
  function parts() {
    const [match, whole = '', fraction] = /^(?:(\d+) )?(\d+\/\d+)$/.exec(entered()) ?? [];
    if (match) return { whole, fraction, decimal: false };
    return { whole: /^\d*/.exec(entered())[0], fraction: '', decimal: !/^\d*$/.test(entered()) };
  }

  function update() {
    const { whole, fraction, decimal } = parts();
    for (const b of form.querySelectorAll('[data-fraction]')) b.setAttribute('aria-pressed', b.dataset.fraction === fraction);
    for (const b of form.querySelectorAll('[data-pounds]')) b.setAttribute('aria-pressed', !decimal && b.dataset.pounds === whole);
    form.querySelector('.error').textContent = '';
    const units = m.parseWeight(entered());
    const cents = m.parsePrice(price.value);
    let text = '';
    if (units && Number.isInteger(cents)) text = `<b>${esc(entered())} lb × ${money(cents)} = ${money(m.weighedCents(entered(), cents))}</b>`;
    else if (units) text = `<b>${esc(entered())} lb.</b> Add the price to see the cost.`;
    else if (units === undefined) text = 'Enter pounds like 2.4 or 2 3/8.';
    else if (item.lastWeight) text = `Last time: ${esc(item.lastWeight)} lb. ${check ? 'If you skip, that is used as an estimate.' : 'It is the estimate until you enter a weight.'}`;
    else text = "Without a weight, this isn't counted in the total.";
    $('sum').innerHTML = text;
  }
  field.addEventListener('focus', () => field.select()); // so typing replaces what is there
  field.addEventListener('input', update);
  price.addEventListener('input', update);
  form.addEventListener('click', (event) => {
    const button = event.target.closest('.chips button');
    if (!button) return;
    const now = parts();
    if ('pounds' in button.dataset) {
      now.whole = button.getAttribute('aria-pressed') === 'true' ? '' : button.dataset.pounds; // tapping again clears it
    } else if (button.dataset.fraction || !now.decimal) {
      now.fraction = button.dataset.fraction;
    } else {
      return;
    }
    field.value = `${now.whole} ${now.fraction}`.trim();
    update();
  });
  update();
}

function areaSheet(id) {
  const area = m.findArea(state, id);
  const at = state.areas.indexOf(area);
  const others = state.areas.filter((a) => a.id !== id);
  openSheet(`<h2>Edit area</h2>
    <label><span>Name</span><input name="name" value="${esc(area.name)}" maxlength="60" autocomplete="off"></label>
    <label><span>Note, such as "canned vegetables, beans, soup"</span><input name="note" value="${esc(area.note)}" maxlength="200" autocomplete="off"></label>
    <label><span>Where it comes on your walk</span><select name="at"><option value="0">First</option>
      ${others.map((a, n) => `<option value="${n + 1}" ${n + 1 === at ? 'selected' : ''}>After ${esc(a.name)}</option>`).join('')}</select></label>
    <p class="error" role="alert"></p>
    <div class="actions"><button type="button" class="danger" data-do="delete-area" data-id="${esc(id)}">Delete</button>${CANCEL}<button class="primary">Save</button></div>`,
  (form) => {
    const f = new FormData(form);
    const name = f.get('name').trim();
    if (!name) return fail(form, 'The area needs a name.');
    if (others.some((a) => a.name.toLowerCase() === name.toLowerCase())) return fail(form, `There is already an area called ${name}.`);
    commit(m.placeArea(m.updateArea(state, id, { name, note: f.get('note') }), id, Number(f.get('at'))), 'Saved.');
  });
}

function hereSheet() {
  const button = (a) => `<button type="button" class="wide ${a.id === state.currentAreaId ? 'primary' : ''}" data-do="here" data-id="${esc(a.id)}">${esc(a.name)}${a.note ? `<br><small>${esc(a.note)}</small>` : ''}</button>`;
  openSheet(`<h2>Where are you?</h2>
    <p class="soft">Items with no area are placed here as you check them off. Items that already have an area stay where they are.</p>
    ${state.areas.map(button).join('')}
    ${state.currentAreaId ? '<button type="button" class="wide" data-do="here" data-id="">Stop placing items</button>' : ''}
    <label><span>Somewhere new</span><input name="name" placeholder="Such as Aisle 4" maxlength="60" autocomplete="off"></label>
    <p class="error" role="alert"></p>
    <div class="actions">${CANCEL}<button class="primary">Add and use</button></div>`,
  (form) => {
    const name = new FormData(form).get('name').trim();
    if (!name) return fail(form, 'Type a name for the new area, or tap one above.');
    const next = m.addArea(state, name);
    const area = next.areas.find((a) => a.name.toLowerCase() === name.replace(/\s+/g, ' ').toLowerCase());
    commit(m.setCurrentArea(next, area.id));
  });
}

function finishSheet() {
  const { left } = m.shoppingList(state);
  openSheet(`<h2>Finish this trip?</h2>
    <p>This clears the checks. Every item stays in Kitchen for next time.</p>
    ${left ? `<button type="button" class="wide primary" data-do="reset-keep">Keep the ${left} I didn't get on the list</button>` : ''}
    <button type="button" class="wide ${left ? '' : 'primary'}" data-do="reset">Clear all checks</button>
    <button type="button" class="wide" data-do="close">Not yet</button>`);
}

// ---- Backup and restore ----

async function giveFile(name, text) {
  const file = new File([text], name, { type: 'application/json' });
  // iPhones save files through the share sheet; elsewhere this downloads.
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error.name === 'AbortError') return false;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  return true;
}

async function backUp() {
  const now = new Date();
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const lastBackupAt = now.getTime();
  if (!(await giveFile(`grocery-backup-${stamp}.json`, JSON.stringify({ ...state, lastBackupAt }, null, 1)))) return;
  commit({ ...state, lastBackupAt });
  toast('Backup file made.');
}

function offerRestore(text, title, intro) {
  let restored;
  try {
    restored = m.parseState(text);
  } catch (error) {
    openSheet(`<h2>Can't restore</h2><p>${esc(error.message)}</p><p>Your current list has not changed.</p><div class="actions"><button type="button" data-do="close">OK</button></div>`);
    return;
  }
  const has = (s) => `${count(s.items.length, 'item')} and ${count(s.areas.length, 'area')}`;
  confirmSheet(title, `${intro} has ${has(restored)}. It will replace ${loadProblem ? 'the unreadable data' : `the ${has(state)} here now`}.`, 'Replace', (form) => {
    if (!setAside()) return fail(form, NOT_KEPT);
    loadProblem = null;
    save(restored);
    hideToast();
    render();
    toast('Restored.');
  });
}

/** Keeps what is stored now, so replacing it can be reversed. */
function setAside() {
  const current = localStorage.getItem(KEY);
  try {
    if (current !== null) localStorage.setItem(loadProblem ? DAMAGED : BEFORE_RESTORE, current);
    return true;
  } catch {
    return false;
  }
}
const NOT_KEPT = "There isn't room to keep a copy of what is here now, so nothing was changed. Make a backup, free some space, and try again.";

// ---- Actions ----

let lastTap = null;

const REPEATS = ['less', 'plus', 'up', 'down']; // buttons meant to be tapped quickly

/** After a check something else slides under the finger; ignore the second half of a double tap. */
function isDoubleTap(event) {
  if (!event.detail || REPEATS.includes(event.target.closest('[data-do]').dataset.do)) return false;
  const tap = { x: event.clientX, y: event.clientY, at: event.timeStamp };
  const twice = lastTap && tap.at - lastTap.at < 400 && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 24;
  lastTap = tap;
  return twice;
}

const ACTIONS = {
  tab: showTab,
  undo() {
    if (undoTo) save(undoTo);
    hideToast();
    render();
  },
  need(id) {
    commit(m.setNeed(state, id, !m.findItem(state, id).need));
  },
  cart(id) {
    const item = m.findItem(state, id);
    const { name, inCart, areaId } = item;
    const next = m.setInCart(state, id, !inCart);
    const here = m.findArea(state, state.currentAreaId);
    if (inCart) return commit(next, `Back on the list: ${name}.`);
    const check = { before: state, message: `In the cart: ${name}.`, extra: '' };
    if (here && !areaId) check.message += ` Placed in ${here.name}.`;
    if (here && areaId && areaId !== here.id) {
      check.message += ` Its area is still ${m.findArea(state, areaId).name}.`;
      check.extra = `<button data-do="move-here" data-id="${esc(id)}">Move to ${esc(here.name)}</button>`;
    }
    const byWeight = item.soldBy === 'lb';
    // An item never given a price may be one that gets weighed.
    const offer = !byWeight && item.priceCents === null ? `<button data-do="weigh" data-id="${esc(id)}">Weigh it</button>` : '';
    commit(next, check.message, offer + check.extra);
    if (byWeight) {
      weightSheet(id, check);
      clearTimeout(toastTimer); // the message waits behind the sheet
    }
  },
  weigh: (id) => weightSheet(id),
  ten(id) {
    const item = m.findItem(state, id);
    const produce = !m.isProduce(state, item);
    commit(m.updateItem(state, id, { produce }), `${produce ? 'Counts' : "Doesn't count"} toward the $10: ${item.name}.`);
  },
  'move-here'(id) {
    const here = m.findArea(state, state.currentAreaId);
    if (here) commit(m.updateItem(state, id, { areaId: here.id }), `Moved to ${here.name}: ${m.findItem(state, id).name}.`);
  },
  fold(id) {
    if (!unfolded.delete(id)) unfolded.add(id);
    render();
  },
  'fold-done'() {
    doneFolded = !doneFolded;
    render();
  },
  up: (id) => moveArea(id, -1),
  down: (id) => moveArea(id, 1),
  'edit-item': itemSheet,
  'edit-area': areaSheet,
  'pick-here': hereSheet,
  finish: finishSheet,
  groups: groupsSheet,
  close: closeSheet,
  here(id) {
    closeSheet();
    commit(m.setCurrentArea(state, id));
  },
  less: () => stepQty(-1),
  plus: () => stepQty(1),
  'delete-item'(id) {
    closeSheet();
    commit(m.deleteItem(state, id), `Deleted ${m.findItem(state, id).name}.`);
  },
  'delete-area'(id) {
    closeSheet();
    const items = state.items.filter((i) => i.areaId === id).length;
    commit(m.deleteArea(state, id), `Deleted ${m.findArea(state, id).name}.${items ? ` ${count(items, 'item')} moved to Not placed yet.` : ''}`);
  },
  reset: () => finish(false),
  'reset-keep': () => finish(true),
  backup: backUp,
  'choose-file': () => $('file').click(),
  unrestore: () => offerRestore(localStorage.getItem(BEFORE_RESTORE), 'Go back?', 'The list from before the last restore'),
  'save-damaged': () => giveFile('grocery-unreadable-data.txt', localStorage.getItem(KEY) ?? ''),
  'start-empty': () => confirmSheet('Start with an empty list?', 'The unreadable data is set aside on this device, but the app will not show it.', 'Start empty', (form) => {
    if (!setAside()) return fail(form, NOT_KEPT);
    loadProblem = null;
    save(m.emptyState());
    render();
  }),
};

function moveArea(id, by) {
  commit(m.placeArea(state, id, state.areas.findIndex((a) => a.id === id) + by));
}

function stepQty(by) {
  const input = $('sheet').querySelector('[name=qty]');
  input.value = m.wholeQty(m.wholeQty(input.value) + by);
}

function finish(keepUnbought) {
  closeSheet();
  unfolded.clear();
  commit(m.resetTrip(state, { keepUnbought }), 'Trip finished.');
}

// ---- Wiring ----

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-do]');
  if (button && !isDoubleTap(event)) ACTIONS[button.dataset.do](button.dataset.id);
});

$('sheet').addEventListener('close', () => {
  if (!$('toast').hidden) toastTimer = setTimeout(hideToast, 8000);
});

$('sheet').addEventListener('submit', (event) => {
  event.preventDefault();
  if (onSubmit && onSubmit(event.target) !== false) closeSheet();
});

$('quick').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('quick-text').value.trim().replace(/\s+/g, ' ');
  if (!text) return;
  $('quick-text').value = '';
  if (tab === 'areas') {
    const next = m.addArea(state, text);
    if (next === state) toast(`Already here: ${text}.`);
    else commit(next, `Added ${text}.`);
  } else {
    const had = state.items.length;
    const next = m.quickAdd(state, text);
    if (next === state) toast(`Already on the list: ${text}.`);
    else commit(next, next.items.length > had ? `Added ${text}.` : `Back on the list: ${text}.`);
  }
  render();
});
$('quick-text').addEventListener('input', () => tab === 'kitchen' && render());

$('file').addEventListener('change', async () => {
  const [file] = $('file').files;
  if (!file) return;
  const text = await file.text();
  $('file').value = ''; // so the same file can be chosen again
  offerRestore(text, 'Restore this backup?', `The backup${file.name ? ` "${file.name}"` : ''}`);
});

// Another open copy of the app changed the list.
addEventListener('storage', (event) => {
  if (event.key !== KEY && event.key !== null) return;
  if ($('sheet').open) closeSheet();
  hideToast();
  load();
  render();
});

load();
showTab(tab);
navigator.storage?.persist?.(); // ask the browser not to clear the list when space is low
navigator.serviceWorker?.register('sw.js', { updateViaCache: 'none' });
