// Small DOM helpers and the reusable editors (single field + full NBT tree).

import { T, TYPE_NAMES, isNumericType, isArrayType, coerceNumber, defaultTag, cloneTag } from './nbt.js';
import { toSNBT, parseSNBT } from './snbt.js';

/** Create an element: h('div', {class: 'x', onclick: fn}, child, 'text', ...) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Append children to an element, skipping null/false (native append would print "null"). */
export function add(el, ...children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Shortest decimal text for a numeric tag. */
export function fmtValue(tag) {
  if (tag.type === T.FLOAT && Number.isFinite(tag.value)) {
    for (let p = 1; p <= 9; p++) {
      const s = String(Number(tag.value.toPrecision(p)));
      if (Math.fround(Number(s)) === tag.value) return s;
    }
  }
  return String(tag.value);
}

export function uuidFromIntArray(arr) {
  if (!arr || arr.length !== 4) return null;
  const hex = [...arr].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function uuidFromLongs(most, least) {
  const hex = (v) => BigInt.asUintN(64, v).toString(16).padStart(16, '0');
  const s = hex(most) + hex(least);
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** Short human summary of a tag (for collapsed rows). */
export function summarize(tag) {
  switch (tag.type) {
    case T.COMPOUND: return `${tag.value.size} ${tag.value.size === 1 ? 'entry' : 'entries'}`;
    case T.LIST: return `${tag.value.length} × ${TYPE_NAMES[tag.value[0]?.type ?? tag.elemType ?? 0]}`;
    case T.BYTE_ARRAY: case T.INT_ARRAY: case T.LONG_ARRAY: return `${tag.value.length} values`;
    case T.STRING: return JSON.stringify(tag.value.length > 60 ? tag.value.slice(0, 60) + '…' : tag.value);
    default: return fmtValue(tag);
  }
}

// ---------- Modal (used for SNBT editing) ----------

export function openModal(title, body, buttons) {
  const backdrop = h('div', { class: 'modal-backdrop' });
  const close = () => backdrop.remove();
  const dialog = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal-head' }, h('h3', {}, title), h('button', { class: 'icon-btn', title: 'Close', onclick: close }, '✕')),
    h('div', { class: 'modal-body' }, body),
    h('div', { class: 'modal-foot' }, buttons.map((b) =>
      h('button', { class: b.primary ? 'btn primary' : 'btn', onclick: () => { if (b.action() !== false) close(); } }, b.label))),
  );
  backdrop.append(dialog);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', function esc(e) {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); }
  });
  document.body.append(backdrop);
  return close;
}

/**
 * Show a modal to edit a tag as SNBT text. onApply(newTag) is called with the
 * parsed tag; it should replace the original in its parent.
 */
export function editAsSNBT(title, tag, onApply) {
  const ta = h('textarea', { class: 'snbt-input', spellcheck: false });
  ta.value = toSNBT(tag, { indent: 2 });
  const err = h('div', { class: 'error-text' });
  const typeWarn = h('div', { class: 'hint' },
    'Type suffixes matter: 1b = Byte, 1s = Short, 1 = Int, 1L = Long, 1.0f = Float, 1.0d = Double. ',
    'Mods usually expect the exact type they wrote, so keep the suffixes the same.');
  openModal(title, [typeWarn, ta, err], [
    { label: 'Cancel', action: () => {} },
    {
      label: 'Apply', primary: true,
      action: () => {
        try {
          const parsed = parseSNBT(ta.value);
          onApply(parsed);
        } catch (e) {
          err.textContent = e.message;
          return false;
        }
      },
    },
  ]);
  setTimeout(() => ta.focus(), 0);
}

// ---------- Single value editor ----------

/**
 * Build an input control bound to a tag. Changes are written into the tag
 * and onChange() is called. `field` may contain bool/options/vector/timestamp/min/max.
 */
export function valueEditor(tag, field = {}, onChange = () => {}) {
  const markError = (input, msg) => {
    input.classList.toggle('invalid', !!msg);
    input.title = msg || '';
  };

  if (field.bool && isNumericType(tag.type)) {
    return h('input', {
      type: 'checkbox', checked: Number(tag.value) !== 0,
      onchange: (e) => { tag.value = tag.type === T.LONG ? BigInt(e.target.checked ? 1 : 0) : (e.target.checked ? 1 : 0); onChange(); },
    });
  }

  if (field.options && isNumericType(tag.type)) {
    const current = String(tag.value);
    const opts = { ...field.options };
    if (!(current in opts)) opts[current] = `Unknown (${current})`;
    const sel = h('select', {
      onchange: (e) => { tag.value = coerceNumber(tag.type, e.target.value); onChange(); },
    }, Object.entries(opts).map(([v, label]) => h('option', { value: v, selected: v === current }, `${label}`)));
    return sel;
  }

  if (field.timestamp && (tag.type === T.LONG || tag.type === T.INT)) {
    const ms = Number(tag.value);
    const raw = h('input', { type: 'text', class: 'num long', value: String(tag.value) });
    const pretty = h('span', { class: 'hint' }, ms > 0 ? new Date(ms).toLocaleString() : '—');
    raw.addEventListener('change', () => {
      try {
        tag.value = coerceNumber(tag.type, raw.value);
        markError(raw, null);
        pretty.textContent = Number(tag.value) > 0 ? new Date(Number(tag.value)).toLocaleString() : '—';
        onChange();
      } catch (e) { markError(raw, e.message); }
    });
    return h('span', { class: 'inline' }, raw, pretty);
  }

  if (field.vector && (tag.type === T.LIST || tag.type === T.INT_ARRAY)) {
    const elems = tag.type === T.LIST ? tag.value : null;
    const n = tag.value.length;
    const inputs = [];
    for (let i = 0; i < n; i++) {
      const label = field.vector[i] ?? String(i);
      const elTag = elems ? elems[i] : { type: T.INT, value: tag.value[i] };
      if (elems && !isNumericType(elTag.type)) return treeEditor(tag, { onChange });
      const inp = h('input', { type: 'text', class: 'num', value: fmtValue(elTag) });
      inp.addEventListener('change', () => {
        try {
          const v = coerceNumber(elTag.type, inp.value);
          if (elems) elTag.value = v; else tag.value[i] = v;
          markError(inp, null);
          onChange();
        } catch (e) { markError(inp, e.message); }
      });
      inputs.push(h('label', { class: 'vec' }, h('span', {}, label), inp));
    }
    return h('span', { class: 'inline' }, inputs);
  }

  if (isNumericType(tag.type)) {
    const inp = h('input', { type: 'text', class: 'num', value: fmtValue(tag), inputmode: 'decimal' });
    inp.addEventListener('change', () => {
      try {
        const v = coerceNumber(tag.type, inp.value);
        const n = Number(v);
        if (field.min != null && n < field.min) throw new Error(`Minimum is ${field.min}`);
        if (field.max != null && n > field.max) throw new Error(`Maximum is ${field.max}`);
        tag.value = v;
        inp.value = fmtValue(tag);
        markError(inp, null);
        onChange();
      } catch (e) { markError(inp, e.message); }
    });
    return inp;
  }

  if (tag.type === T.STRING) {
    const inp = h('input', { type: 'text', class: 'str', value: tag.value });
    inp.addEventListener('change', () => {
      tag.value = inp.value; onChange();
    });
    return inp;
  }

  if (isArrayType(tag.type)) {
    const inp = h('input', { type: 'text', class: 'str', value: [...tag.value].join(', ') });
    inp.addEventListener('change', () => {
      try {
        const parts = inp.value.split(',').map((s) => s.trim()).filter(Boolean);
        const elemType = tag.type === T.BYTE_ARRAY ? T.BYTE : tag.type === T.INT_ARRAY ? T.INT : T.LONG;
        const vals = parts.map((p) => coerceNumber(elemType, p));
        tag.value = tag.type === T.BYTE_ARRAY ? Int8Array.from(vals)
          : tag.type === T.INT_ARRAY ? Int32Array.from(vals) : BigInt64Array.from(vals);
        markError(inp, null);
        onChange();
      } catch (e) { markError(inp, e.message); }
    });
    return inp;
  }

  return treeEditor(tag, { onChange });
}

// ---------- Full tree editor ----------

const ADDABLE_TYPES = [T.BYTE, T.SHORT, T.INT, T.LONG, T.FLOAT, T.DOUBLE, T.STRING,
  T.COMPOUND, T.LIST, T.BYTE_ARRAY, T.INT_ARRAY, T.LONG_ARRAY];

/**
 * Collapsible, editable tree for any tag. Children are rendered lazily, so
 * huge lists (recipe books, mod data) stay fast.
 * opts: { name, onChange, open, describe(path) -> string|null, path }
 */
export function treeEditor(tag, opts = {}) {
  const onChange = opts.onChange ?? (() => {});
  const wrap = h('div', { class: 'tree' });
  wrap.append(renderNode(tag, {
    name: opts.name ?? null,
    path: opts.path ?? [],
    open: opts.open ?? true,
    describe: opts.describe,
    onChange,
    replaceSelf: opts.replaceSelf,
  }));
  return wrap;
}

function typeBadge(t) {
  return h('span', { class: `badge t${t}`, title: TYPE_NAMES[t] }, TYPE_NAMES[t]);
}

function renderNode(tag, ctx) {
  // ctx: { name, path, open, parent, key, onChange, refreshParent, describe, replaceSelf }
  const isContainer = tag.type === T.COMPOUND || tag.type === T.LIST;
  const row = h('div', { class: 'row' });
  const node = h('div', { class: 'node' }, row);

  const nameEl = ctx.name != null
    ? h('span', { class: typeof ctx.key === 'number' ? 'key idx' : 'key' }, typeof ctx.key === 'number' ? `[${ctx.name}]` : ctx.name)
    : null;
  const desc = ctx.describe?.(ctx.path);

  const actions = h('span', { class: 'actions' });
  const replace = (newTag) => {
    if (ctx.parent) {
      if (ctx.parent.type === T.COMPOUND) ctx.parent.value.set(ctx.key, newTag);
      else {
        const list = ctx.parent;
        const others = list.value.filter((_, i) => i !== ctx.key);
        if (others.length && others[0].type !== newTag.type) {
          throw new Error(`This list holds ${TYPE_NAMES[others[0].type]} tags; the new value is ${TYPE_NAMES[newTag.type]}`);
        }
        list.value[ctx.key] = newTag;
      }
      ctx.onChange();
      ctx.refreshParent?.();
    } else if (ctx.replaceSelf) {
      ctx.replaceSelf(newTag);
    } else {
      // root of this editor: mutate in place
      tag.type = newTag.type; tag.value = newTag.value; tag.elemType = newTag.elemType;
      ctx.onChange();
      node.replaceWith(renderNode(tag, ctx));
    }
  };

  actions.append(h('button', {
    class: 'icon-btn', title: 'Edit as SNBT text',
    onclick: () => editAsSNBT(`Edit ${ctx.name ?? 'value'} as SNBT`, tag, replace),
  }, '✎'));
  actions.append(h('button', {
    class: 'icon-btn', title: 'Copy as SNBT',
    onclick: async () => { try { await navigator.clipboard.writeText(toSNBT(tag)); } catch { /* ignore */ } },
  }, '⧉'));

  if (ctx.parent?.type === T.COMPOUND) {
    actions.append(h('button', {
      class: 'icon-btn', title: 'Rename',
      onclick: () => {
        const next = prompt('New name for this tag:', ctx.key);
        if (next == null || next === ctx.key) return;
        if (ctx.parent.value.has(next)) { alert(`"${next}" already exists here.`); return; }
        const entries = [...ctx.parent.value].map(([k, v]) => [k === ctx.key ? next : k, v]);
        ctx.parent.value = new Map(entries);
        ctx.onChange();
        ctx.refreshParent?.();
      },
    }, 'Aa'));
  }
  if (ctx.parent) {
    actions.append(h('button', {
      class: 'icon-btn', title: 'Duplicate',
      onclick: () => {
        if (ctx.parent.type === T.LIST) ctx.parent.value.splice(ctx.key + 1, 0, cloneTag(tag));
        else {
          let n = 2; while (ctx.parent.value.has(`${ctx.key}_${n}`)) n++;
          ctx.parent.value.set(`${ctx.key}_${n}`, cloneTag(tag));
        }
        ctx.onChange();
        ctx.refreshParent?.();
      },
    }, '⧺'));
    actions.append(h('button', {
      class: 'icon-btn danger', title: 'Delete',
      onclick: () => {
        if (!confirm(`Delete ${ctx.name}?`)) return;
        if (ctx.parent.type === T.COMPOUND) ctx.parent.value.delete(ctx.key);
        else ctx.parent.value.splice(ctx.key, 1);
        ctx.onChange();
        ctx.refreshParent?.();
      },
    }, '✕'));
  }

  if (!isContainer) {
    add(row, h('span', { class: 'spacer' }), nameEl, typeBadge(tag.type),
      valueEditor(tag, {}, ctx.onChange), desc ? h('span', { class: 'desc' }, desc) : null, actions);
    return node;
  }

  const children = h('div', { class: 'children' });
  const count = h('span', { class: 'count' }, summarize(tag));
  const toggle = h('button', { class: 'toggle', 'aria-label': 'Expand' }, '▸');
  let open = false;
  let rendered = false;

  const renderChildren = () => {
    children.textContent = '';
    count.textContent = summarize(tag);
    const childCtx = (key, name) => ({
      name, key, path: [...ctx.path, key], parent: tag, open: false,
      onChange: ctx.onChange, describe: ctx.describe, refreshParent: renderChildren,
    });
    const LIMIT = 500;
    if (tag.type === T.COMPOUND) {
      let i = 0;
      for (const [k, v] of tag.value) {
        if (i++ >= LIMIT && !children.dataset.all) break;
        children.append(renderNode(v, childCtx(k, k)));
      }
    } else {
      tag.value.slice(0, children.dataset.all ? undefined : LIMIT)
        .forEach((v, idx) => children.append(renderNode(v, childCtx(idx, String(idx)))));
    }
    const total = tag.type === T.COMPOUND ? tag.value.size : tag.value.length;
    if (total > LIMIT && !children.dataset.all) {
      children.append(h('button', {
        class: 'btn small', onclick: () => { children.dataset.all = '1'; renderChildren(); },
      }, `Show all ${total} entries`));
    }
    children.append(addChildForm(tag, () => { ctx.onChange(); renderChildren(); }));
    rendered = true;
  };

  const setOpen = (v) => {
    open = v;
    toggle.textContent = open ? '▾' : '▸';
    children.hidden = !open;
    if (open && !rendered) renderChildren();
  };
  toggle.addEventListener('click', () => setOpen(!open));
  if (nameEl) { nameEl.classList.add('clickable'); nameEl.addEventListener('click', () => setOpen(!open)); }

  add(row, toggle, nameEl, typeBadge(tag.type), count, desc ? h('span', { class: 'desc' }, desc) : null, actions);
  node.append(children);
  setOpen(!!ctx.open);
  return node;
}

function addChildForm(container, done) {
  const isList = container.type === T.LIST;
  const listType = isList ? (container.value[0]?.type ?? (container.elemType || null)) : null;
  const nameInp = h('input', { type: 'text', class: 'str small', placeholder: 'name' });
  const typeSel = h('select', { class: 'small' },
    ADDABLE_TYPES.map((t) => h('option', { value: t, selected: t === (listType ?? T.INT) }, TYPE_NAMES[t])));
  if (isList && container.value.length) typeSel.disabled = true;

  const add = () => {
    const type = Number(typeSel.value);
    const tag = defaultTag(type);
    if (isList) {
      container.value.push(tag);
      container.elemType = type;
    } else {
      const name = nameInp.value.trim();
      if (!name) { nameInp.classList.add('invalid'); return; }
      if (container.value.has(name)) { alert(`"${name}" already exists.`); return; }
      container.value.set(name, tag);
    }
    done();
  };
  return h('div', { class: 'add-row' },
    h('span', { class: 'hint' }, isList ? 'Add element:' : 'Add tag:'),
    isList ? null : nameInp, typeSel,
    h('button', { class: 'btn small', onclick: add }, '+ Add'));
}
