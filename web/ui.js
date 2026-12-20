import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
export const $ = s => document.querySelector(s);
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), e = document.createElement(name);
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list' && k !== 'form') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(k => k !== null && k !== undefined && k !== false)); return e;
}
export async function api(op, data) {
  let r, j; try { r = await fetch('/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...data, op }) }); j = await r.json(); } catch { throw new Error('No connection. Check your internet and try again.'); }
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j;
}
async function device(f) {
  try { return await f(); } catch (e) {
    if (e.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' || e.name === 'InvalidStateError') throw new Error('This device already holds a passkey for this account.');
    if (e.name === 'NotAllowedError') throw new Error('The passkey prompt was closed or timed out. Try again when you are ready.');
    throw new Error('This browser could not use a passkey. Try a current version of Chrome, Safari, Edge or Firefox.');
  }
}
export async function makeKey(op, data) { const s = await api(op + '.start', data); return api(op + '.finish', { flow: s.flow, response: await device(() => startRegistration({ optionsJSON: s.options })) }); }
export async function useKey(op, data) { const s = await api(op + '.start', data); return api(op + '.finish', { flow: s.flow, response: await device(() => startAuthentication({ optionsJSON: s.options })) }); }
export const field = (label, props, hint) => { const id = 'f' + Math.random().toString(36).slice(2); return h('div.field', null, h('label', { htmlFor: id }, label), hint && h('p.hint', { id: id + 'h' }, hint), h(props?.rows ? 'textarea' : 'input', { id, required: true, autocomplete: 'off', 'aria-describedby': hint && id + 'h', ...props })); };
/* form whose submit button stays busy until the work ends, with errors beside it */
export function form(button, fields, work, extra) {
  const err = h('p.error', { role: 'alert' }), b = h('button.btn', null, button);
  return h('form.form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; b.disabled = true;
    try { await work(Object.fromEntries(new FormData(e.target)), e.target); } catch (x) { err.textContent = x.message; } finally { b.disabled = false; }
  } }, fields, err, h('div.row', null, b, extra));
}
export function modal(title, ...body) {
  const d = h('dialog', { 'aria-label': title, onclose: () => d.remove() }, h('header', null, h('h2', null, title), h('button.x', { type: 'button', 'aria-label': 'Close', onclick: () => d.close() }, '×')), ...body);
  document.body.append(d); d.showModal(); return d;
}
export function toast(t) { const e = h('div.toast', { role: 'status' }, t); document.body.append(e); setTimeout(() => e.remove(), 4000); }
export const copyBox = text => { const i = h('input', { readOnly: true, value: text, 'aria-label': 'Text to copy', onfocus: e => e.target.select() }); return h('div.copy', null, i, h('button.btn.alt', { type: 'button', onclick: async e => { try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { i.focus(); } } }, 'Copy')); };
export function notice() {
  try { if (localStorage.getItem('cookies')) return; } catch { }
  const n = h('aside.cookies', { 'aria-label': 'Cookies' }, h('p', null, 'We set one cookie, and only to keep you signed in. No ads, no tracking. ', h('a', { href: '/legal#cookies' }, 'Read the details')), h('button.btn.alt', { onclick: () => { try { localStorage.setItem('cookies', '1'); } catch { } n.remove(); } }, 'OK'));
  document.body.append(n);
}
