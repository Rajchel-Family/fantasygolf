// Small helpers shared by the pages. Text is always added as text, never as HTML.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key !== 'value') el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  if (props?.value !== undefined && props.value !== null) el.value = props.value;
  return el;
}

export async function api(path, method = 'GET', body) {
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Request failed.'), { status: res.status });
  return data;
}

export const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

export const when = (iso) => new Date(iso).toLocaleString('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

export const stageName = (stage) => (stage === 0 ? 'Regular season' : `Playoff event ${stage}`);

export function toast(message, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = isError ? 'show error' : 'show';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.className = ''; }, isError ? 7000 : 3500);
}

export async function attempt(fn) {
  try {
    await fn();
  } catch (err) {
    toast(err.message, true);
  }
}

export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint));
}

export const input = (name, props = {}) => h('input', { name, required: true, ...props });

export function form(fields, submitLabel, onSubmit) {
  const button = h('button', { type: 'submit' }, submitLabel);
  return h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      button.disabled = true;
      await attempt(() => onSubmit(Object.fromEntries(new FormData(event.target))));
      button.disabled = false;
    },
  }, fields, button);
}

export function dataTable(headings, rows, rowClasses = []) {
  return h('div', { class: 'scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, headings.map(([text, cls]) => h('th', { class: cls }, text)))),
    h('tbody', {}, rows.map((cells, i) => h('tr', { class: rowClasses[i] },
      cells.map((cell, c) => h('td', { class: headings[c][1] }, cell)))))));
}
