import { h, api, field, form, modal, toast, copyBox } from './ui.js';
const YEAR = 31536e6;
/* split one CSV line, honouring quotes; also takes tabs and semicolons */
const cells = (l, d) => { const o = ['']; let q = false; for (const c of l) { if (c === '"') q = !q; else if (c === d && !q) o.push(''); else o[o.length - 1] += c; } return o.map(x => x.trim()); };
export function rows(text) {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).filter(l => l.trim()); if (!lines.length) return [];
  const d = ['\t', ';', ','].find(c => lines[0].includes(c)) || ',', t = lines.map(l => cells(l, d)), head = t[0].map(x => x.toLowerCase());
  const at = re => head.findIndex(x => re.test(x));
  let a = at(/iban|account ?(no|num|#)|acct|^account$|a\/c/), n = at(/payee|beneficiary|supplier|vendor|^name$|account (name|holder)/);
  if (a >= 0) t.shift();
  const looks = x => /^[A-Za-z0-9 -]{6,42}$/.test(x) && (x.match(/\d/g) || []).length > 5;
  return t.map(r => { const i = a >= 0 ? a : r.reduce((b, x, k) => looks(x) && (b < 0 || x.length > r[b].length) ? k : b, -1); return { account: r[i] || '', name: n >= 0 ? r[n] || '' : r.find((x, k) => k !== i && /\p{L}{3}/u.test(x)) || '' }; }).filter(r => r.account);
}
/* collapse letters that look alike, so rnicrosoft.com and microsoft.com read the same */
const shape = s => s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd').replace(/0/g, 'o').replace(/[1il|]/g, 'l').replace(/5/g, 's').replace(/-/g, '');
function distance(a, b) { let p = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); p = c; } return p[b.length]; }
export function sender(mail, payees) {
  const d = mail.trim().toLowerCase().replace(/^.*@/, '').replace(/[>\s]+$/, ''), known = payees.filter(p => p.domain);
  const hit = known.find(p => d === p.domain || d.endsWith('.' + p.domain)); if (hit) return ['good', `This is ${hit.name}'s real domain`, 'Their mailbox could still be broken into. If they ask for new bank details, send them to their signing page.'];
  if (/xn--|[^\x00-\x7f]/.test(d)) return ['bad', 'This address uses disguised letters', 'Foreign characters can be made to look like normal ones. Do not act on it.'];
  const near = known.find(p => { const a = p.domain, n = a.split('.')[0]; return shape(a) === shape(d) || distance(a, d) <= 2 || (n.length > 3 && d.split('.').some(x => shape(x).includes(shape(n)))); });
  if (near) return ['bad', `This imitates ${near.name}`, `Their real domain is ${near.domain}. This one is ${d}. Do not reply and do not pay.`];
  return ['', 'We do not know this domain', 'It does not match or resemble any domain saved on your payees.'];
}
export function tools({ state, btn, when, load, go, callBox, act }) {
  const frozen = () => h('div.frozen', { role: 'status' }, h('p', null, h('strong', null, 'Approvals are frozen. '), 'Nobody can verify a payee or approve a payment.'), state().me.role === 'owner' && btn('Open approvals again', async () => { await api('team.freeze', { on: false }); await load(); }));
  function overview() {
    const S = state(), P = S.payees, me = S.me.id, old = p => Date.now() - new Date(p.active_at) > YEAR, good = P.filter(p => p.status === 'active' && !p.pending && !old(p)).length, todo = [];
    const add = (t, d, b) => todo.push(h('li.item', null, h('div', null, h('h3', null, t), h('p', null, d)), b));
    for (const p of P) {
      if (p.pending && !p.called_by) add(`Call ${p.name}`, `They signed an account ending ${p.pending_last4} on ${when(p.pending_at)}.`, btn('Call and check', async () => callBox(p)));
      else if (p.pending && p.called_by !== me) add(`Approve ${p.name}`, 'A teammate made the call and the words matched.', btn('Approve with passkey', () => act('payee', p.id, 'Payee verified')));
      else if (p.status === 'active' && !p.pending && old(p)) add(`Check ${p.name} again`, 'It has been over a year since you verified them.', btn('Open payees', async () => go('Payees'), '.alt'));
    }
    const pay = S.payments.filter(m => m.status === 'waiting' && (!S.team.dual || m.requested_by !== me)).length;
    if (pay) add(`${pay} payment${pay > 1 ? 's' : ''} to approve`, 'Someone is waiting for your passkey.', btn('Open payments', async () => go('Payments')));
    if (S.members.length < 2) add('Add a second person', 'Most payment fraud works by rushing one person. Two people make that far harder.', btn('Open workspace', async () => go('Workspace'), '.alt'));
    const pct = P.length ? good / P.length : 0, ring = h('div.ring', { role: 'img', 'aria-label': `${good} of ${P.length} payees verified` }, h('div.disc'), h('div.disc'), h('div.disc'), h('p', null, h('strong', null, `${good}/${P.length}`), 'verified'));
    ring.style.setProperty('--p', pct);
    return [h('div.hero', null, h('div', null, h('h1', null, todo.length ? `${todo.length} thing${todo.length > 1 ? 's' : ''} need${todo.length > 1 ? '' : 's'} you` : !P.length ? 'Add your first payee' : good < P.length ? `Waiting on ${P.length - good} payee${P.length - good > 1 ? 's' : ''}` : 'Everything is checked'), h('p', null, P.length ? 'This ring fills as your payees pass the phone check.' : 'Start with the supplier you pay the most.'),
      h('div.row', null, btn(P.length ? 'Check a payment file' : 'Add a payee', async () => go(P.length ? 'Check' : 'Payees'), '.wood'), !S.team.frozen && btn('Freeze approvals', async () => { const d = modal('Freeze all approvals?', h('p', null, 'Use this if you think someone is attacking you right now. Nobody can verify a payee or approve a payment until the owner opens it again.'), form('Freeze now', [], async () => { await api('team.freeze', { on: true }); d.close(); await load(); })); }, '.ghost'))), ring), todo.length ? h('ul.list', null, todo) : null];
  }
  const SAY = { ok: ['good', 'Matches the signed account'], wrong: ['bad', 'Wrong account for this payee'], name: ['bad', 'This account belongs to another payee'], pending: ['wait', 'Their new bank details still need a call'], unknown: ['', 'Not one of your verified payees'] };
  function check() {
    const S = state(), out = h('div', { 'aria-live': 'polite' }), said = h('div', { role: 'status' });
    const run = async text => {
      const r = rows(text); if (!r.length) throw new Error('No account numbers found. Use a CSV file with a column for the account number.');
      const { results } = await api('run.check', { rows: r }), bad = results.filter(x => x.status === 'wrong' || x.status === 'name').length, ok = results.filter(x => x.status === 'ok').length;
      out.replaceChildren(h('div.scan', null, h('h2', null, bad ? `Stop. ${bad} account${bad > 1 ? 's do' : ' does'} not match` : `${ok} of ${r.length} match signed accounts`), h('ul.list', null, r.map((x, i) => { const [c, t] = SAY[results[i].status], li = h('li.item', null, h('div', null, h('h3', null, x.name || 'No name given'), h('p', null, `Account ending ${x.account.slice(-4)}`)), h('span.tag' + (c && '.' + c), null, results[i].payee && results[i].payee !== x.name ? `${t}: ${results[i].payee}` : t)); li.style.animationDelay = Math.min(i, 20) * 60 + 'ms'; return li; }))));
    };
    return [h('h1', null, 'Check before you pay'), h('div.two', null,
      h('section.panel', null, h('h2', null, 'A payment file'), h('p', null, 'Choose the file you are about to upload to your bank. We compare every account number with the one your payee signed. The file stays on this device. Only names and account numbers are sent to be compared, and they are not stored.'),
        form('Check these payments', [h('div.field', null, h('label', { htmlFor: 'csv' }, 'CSV file'), h('input', { id: 'csv', type: 'file', accept: '.csv,.txt,text/csv' })), field('Or paste the rows', { name: 'text', rows: 4, required: false, placeholder: 'name,account' })], async (v, f) => { const file = f.querySelector('#csv').files[0]; if (file && file.size > 2e6) throw new Error('That file is too large. Keep it under 2 MB.'); await run(file ? await file.text() : v.text); })),
      h('section.panel', null, h('h2', null, 'An email sender'), h('p', null, 'Paste the address a message came from. We look for swapped letters and copycat domains.'),
        form('Check this sender', field('Sender address', { name: 'mail', maxLength: 200, spellcheck: false, autocapitalize: 'none', placeholder: 'accounts@northside.com' }), async v => { const [c, t, d] = sender(v.mail, S.payees); said.replaceChildren(h('div.result' + (c && '.' + c), null, h('h3', null, t), h('p', null, d))); }), said, !S.payees.some(p => p.domain) && h('p.hint', null, 'Save an email domain when you add a payee, so there is something to compare with.'))), out];
  }
  const importer = () => { const d = modal('Import payees', h('p', null, 'One payee per line: name, known phone number, email domain. The domain is optional.'), form('Create their links', field('Payees', { name: 'text', rows: 7, placeholder: 'Northside Timber, +1 555 0100, northside.com' }), async v => {
    const list = v.text.split(/\r?\n/).filter(l => l.trim()).map(l => { const [name, contact, domain] = cells(l, l.includes('\t') ? '\t' : ','); return { name, contact, domain }; });
    const { links } = await api('payee.import', { rows: list }); d.close(); await load();
    modal('Links are ready', h('p', null, 'Send each payee their own link. They are shown only once.'), copyBox(links.map(l => `${l.name}: ${l.link}`).join('  ')), h('ul.list', null, links.map(l => h('li.item', null, h('h3', null, l.name), copyBox(l.link))))); toast(`${links.length} payees added`);
  })); };
  return { overview, check, importer, frozen };
}
