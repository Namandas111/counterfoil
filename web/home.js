import { $, h, api, field, form, notice } from './ui.js';
import { foil } from './foil.js';
import { WORDS } from '../lib/words.js';
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
if ($('#contact')) $('#contact').append(h('div.narrow', null, h('h1', null, 'Contact'), h('p', null, 'Questions, privacy requests or a security problem: write here and we reply by email.'), form('Send message', [field('Your email', { name: 'email', type: 'email', autocomplete: 'email' }), field('Message', { name: 'body', rows: 6, maxLength: 3000 })], async (d, f) => { await api('contact', d); f.replaceWith(h('p.note', null, 'Message sent.')); })));
if ($('#demo')) {
  foil();
  let w; const out = h('p', { id: 'out', role: 'status' }), desk = $('#dd');
  const deal = () => { w = [...crypto.getRandomValues(new Uint8Array(3))].map(i => WORDS[i]).join(' '); $('#dw').textContent = w; }; deal();
  desk.append(h('h3', null, 'On your screen'), form('Check the words', field('Words you hear', { name: 'w', autocapitalize: 'none', spellcheck: false }), async (d, f) => {
    const ok = d.w.toLowerCase().split(/[^a-z]+/).filter(Boolean).join(' ') === w; desk.classList.remove('ok'); void desk.offsetWidth;
    out.textContent = ok ? 'They match. The bank details are verified, and the call is in the ledger.' : 'They do not match. Nothing is verified, and the wrong try is logged.';
    if (ok) { desk.classList.add('ok'); f.reset(); deal(); }
  }), out);
  const c = $('#cloth'); for (let i = 0; i < 122; i++) { const s = h(i === 121 ? 'i.ai' : 'i'); s.style.transitionDelay = i * 9 + 'ms'; c.append(s); }
  new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { c.classList.add('on'); o.disconnect(); } }, { threshold: .35 }).observe(c);
  const go = () => import('./stick.js').then(m => m.start($('#stage'), $('#story'), calm)).catch(() => $('#stage').classList.add('flat'));
  'requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 800 }) : setTimeout(go, 100);
}
notice();
