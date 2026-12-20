import { $, h, api, makeKey, useKey, field, form, modal, toast, copyBox, notice } from './ui.js';
import { foil } from './foil.js';
import { tools } from './tools.js';
const root = $('#app'); let S, tab = 'Overview', timer;
try { tab = sessionStorage.getItem('tab') || tab; } catch { }
const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const money = (a, c) => new Intl.NumberFormat([], { style: 'currency', currency: c }).format(a);
const show = (...k) => { clearInterval(timer); root.replaceChildren(...k); };
const guard = f => async e => { const b = e.currentTarget; b.disabled = true; try { await f(); } catch (x) { toast(x.message); } finally { b.disabled = false; } };
const btn = (t, f, c = '') => h('button.btn' + c, { type: 'button', onclick: guard(f) }, t);
const link = (t, f) => h('button.link', { type: 'button', onclick: guard(f) }, t);

/* signed out */
function saved(code) {
  show(h('div.narrow', null, h('h1', null, 'Save your recovery code'), h('p', null, 'If you lose every device that holds your passkey, this code is the only way back in. We cannot see it or send it again.'), copyBox(code),
    form('Open my workspace', h('label.check', null, h('input', { type: 'checkbox', required: true }), 'I have stored this code somewhere safe'), load)));
}
async function join(mode) {
  const tok = location.hash.slice(1); let inv;
  if (tok && mode !== 'in' && mode !== 'lost') try { inv = (await api('invite.info', { token: tok })).team; } catch (e) { toast(e.message); }
  const swap = h('p.swap', null, mode === 'in' ? ['New here? ', link('Create a workspace', () => join('up'))] : ['Already have a passkey? ', link('Sign in', () => join('in'))]);
  if (mode === 'in') return show(h('div.narrow', null, h('h1', null, 'Sign in'), h('p', null, 'Use the fingerprint, face or PIN you already use on this device.'), form('Sign in with passkey', [], async () => { await useKey('login'); await load(); }), swap, h('p.swap', null, link('I lost my device', () => join('lost')))));
  if (mode === 'lost') return show(h('div.narrow', null, h('h1', null, 'Recover your account'), h('p', null, 'This replaces your old passkeys and signs out every other device.'), form('Create a new passkey', field('Recovery code', { name: 'code' }), async d => saved((await makeKey('recover', d)).recovery)), swap));
  show(h('div.narrow', null, h('h1', null, inv ? `Join ${inv}` : 'Create your workspace'), h('p', null, 'There is no password to steal. Your device makes a passkey and keeps it.'),
    form(inv ? 'Join with a passkey' : 'Create with a passkey', [!inv && field('Company name', { name: 'team', maxLength: 80, autocomplete: 'organization' }), field('Your name', { name: 'name', maxLength: 80, autocomplete: 'name' }), field('Work email', { name: 'email', type: 'email', autocomplete: 'email' }),
      h('label.check', null, h('input', { type: 'checkbox', required: true }), h('span', null, 'I agree to the ', h('a', { href: '/legal#terms', target: '_blank' }, 'terms'), ' and ', h('a', { href: '/legal#privacy', target: '_blank' }, 'privacy policy')))],
      async d => { const r = await makeKey('signup', { ...d, invite: inv && tok }); history.replaceState(null, '', '/app'); saved(r.recovery); }), swap));
}

/* signed in */
const who = id => S.members.find(m => m.id === id)?.name || 'Former member';
const sendLink = (name, url) => modal(`Link for ${name}`, h('p', null, 'Send this to them however you like. It works once and expires in 14 days. Anyone who steals it still has to pass your phone call.'), copyBox(url));
const act = async (kind, id, done) => { await useKey('act', { kind, id }); toast(done); await load(); };

function callBox(p) {
  const d = modal(`Call ${p.name}`, h('p', null, 'Ring the number you already trusted, not one from an email or message:'), h('p.phone', null, p.contact),
    h('p', null, `Ask them to read the three words on their screen. They signed an account ending ${p.pending_last4}.`),
    form('Check the words', field('Words you hear', { name: 'words', placeholder: 'three words', autocapitalize: 'none', spellcheck: false }), async v => {
      const r = await api('payee.words', { id: p.id, ...v }); d.close(); toast(r.second ? 'Words match. A second person now has to approve.' : 'Words match. Payee verified.'); await load();
    }));
}
function payees() {
  const add = () => { const d = modal('Add a payee', form('Create their link', [field('Payee name', { name: 'name', maxLength: 100 }), field('Known phone number', { name: 'contact', maxLength: 120 }, 'Take it from a signed contract or an old invoice. Never from the message that asked for the change.'), field('Their email domain (optional)', { name: 'domain', maxLength: 120, required: false, placeholder: 'northside.com' }, 'Lets you spot lookalike senders later.')], async v => { const r = await api('payee.add', v); d.close(); sendLink(v.name, r.link); await load(); })); };
  const row = p => {
    const st = p.pending ? (p.called_by ? ['Needs a second person', 'wait'] : [p.version ? 'New bank details, call them' : 'Signed, call them', 'wait']) : p.status === 'active' ? ['Verified', 'good'] : p.status === 'keyed' ? ['Passkey made, not signed yet', ''] : ['Waiting for them to open the link', ''];
    return h('li.item', null, h('div', null, h('h3', null, p.name, p.status === 'active' && !p.pending && h('span.seal', { title: 'Verified' })), h('p', null, h('span.tag' + (st[1] && '.' + st[1]), null, st[0]), p.version > 0 && ` Account ending ${p.last4}, verified ${when(p.active_at)}`)),
      h('div.row', null,
        p.pending && !p.called_by && btn('Call and check', () => callBox(p)),
        p.pending && p.called_by && p.called_by !== S.me.id && btn('Approve with passkey', () => act('payee', p.id, 'Payee verified')),
        p.pending && p.called_by === S.me.id && h('span.hint', null, 'You made the call. Ask a teammate to approve.'),
        p.pending && btn('Decline', async () => { await api('payee.decline', { id: p.id }); await load(); }, '.alt'),
        p.status === 'active' && !p.pending && btn('Show details', async () => { const d = await api('payee.reveal', { id: p.id }); modal(p.name, h('dl', null, Object.entries({ 'Account holder': d.holder, Bank: d.bank, Country: d.country, Account: d.account, 'Routing, IFSC or SWIFT': d.routing }).flatMap(([a, b]) => [h('dt', null, a), h('dd', null, b)]))); }, '.alt'),
        p.status !== 'invited' && link('Copy their page', async () => { modal(`${p.name}'s page`, h('p', null, 'They can use this page to sign new bank details with the passkey they already have.'), copyBox(`${location.origin}/p?id=${p.id}`)); }),
        link('New link', async () => { const d = modal(`Reset ${p.name}?`, h('p', null, 'Their current passkey stops working and they start again from a new link. You cannot approve payments to them until they are verified again.'), form('Reset and create link', [], async () => { const r = await api('payee.reset', { id: p.id }); d.close(); sendLink(p.name, r.link); await load(); })); }),
        S.me.role === 'owner' && link('Remove', async () => { const d = modal(`Remove ${p.name}?`, h('p', null, 'This deletes their bank details and payment requests for good. The ledger keeps its entries.'), form('Remove payee', [], async () => { await api('payee.remove', { id: p.id }); d.close(); await load(); })); })));
  };
  return [h('div.bar', null, h('h1', null, 'Payees'), h('div.row', null, btn('Import a list', async () => T.importer(), '.alt'), btn('Add a payee', add))), S.payees.length ? h('ul.list', null, S.payees.map(row)) : h('div.empty', null, h('h2', null, 'Start with the supplier you pay the most'), h('p', null, 'Add them, send the link, then make one phone call. After that, nobody can swap their bank details by email.'))];
}
function payments() {
  const ready = S.payees.filter(p => p.status === 'active' && !p.pending);
  const add = () => { const d = modal('Request a payment', form('Request payment', [h('div.field', null, h('label', { htmlFor: 'pp' }, 'Payee'), h('select', { id: 'pp', name: 'payee' }, ready.map(p => h('option', { value: p.id }, `${p.name} (ending ${p.last4})`)))), field('Amount', { name: 'amount', inputMode: 'decimal', placeholder: '1250.00' }), h('div.field', null, h('label', { htmlFor: 'pc' }, 'Currency'), h('select', { id: 'pc', name: 'currency' }, S.currencies.map(c => h('option', null, c)))), field('What it is for', { name: 'note', maxLength: 200 })], async v => { await api('pay.add', v); d.close(); toast('Payment requested'); await load(); })); };
  return [h('div.bar', null, h('h1', null, 'Payments'), ready.length > 0 && btn('Request a payment', add)), h('p.lead', null, 'Counterfoil records who asked and who approved. You still send the money from your own bank.'),
    S.payments.length ? h('ul.list', null, S.payments.map(m => h('li.item', null, h('div', null, h('h3', null, `${money(m.amount, m.currency)} to ${S.payees.find(p => p.id === m.payee_id)?.name}`), h('p', null, h('span.tag' + (m.status === 'approved' ? '.good' : m.status === 'waiting' ? '.wait' : '.bad'), null, m.status[0].toUpperCase() + m.status.slice(1)), ` ${m.note}. Asked by ${who(m.requested_by)}, ${when(m.created_at)}`, m.decided_by && `. Settled by ${who(m.decided_by)}`)),
      m.status === 'waiting' && h('div.row', null, (!S.team.dual || m.requested_by !== S.me.id) ? btn('Approve with passkey', () => act('payment', m.id, 'Payment approved')) : h('span.hint', null, 'Waiting for a teammate'), btn('Decline', async () => { await api('pay.decline', { id: m.id }); await load(); }, '.alt')))))
      : h('div.empty', null, h('h2', null, 'No payments yet'), h('p', null, ready.length ? 'Request one and a teammate approves it with their passkey.' : 'You need a verified payee first.'))];
}
function live() {
  const box = h('div');
  const tick = async () => {
    const r = await api('live'); let left = r.left; const c = h('p.hint', null, `New words in ${left}s`);
    box.replaceChildren(r.people.length ? h('ul.list', null, r.people.map(p => h('li.item', null, h('h3', null, p.name), h('dl.words', null, h('dt', null, 'They must say'), h('dd', null, p.hear), h('dt', null, 'You say back'), h('dd', null, p.say))))) : h('div.empty', null, h('h2', null, 'Invite a teammate first'), h('p', null, 'Every pair of people gets their own words, and they change each minute.')), c);
    clearInterval(timer); timer = setInterval(() => { if (--left > 0) c.textContent = `New words in ${left}s`; else { clearInterval(timer); tick().catch(e => toast(e.message)); } }, 1000);
  };
  tick().catch(e => toast(e.message));
  return [h('h1', null, 'Live check'), h('p.lead', null, 'Someone calls and sounds like your boss? Ask for their two words. A cloned voice cannot know them.'), box];
}
const LABEL = { 'workspace.created': 'Workspace created', 'member.joined': 'Joined the workspace', 'member.invited': 'Created a team invitation', 'member.removed': 'Removed a person', 'member.recovered': 'Recovered their account', 'member.key_added': 'Added a passkey', 'payee.added': 'Added payee', 'payee.key_created': 'Payee made a passkey', 'payee.signed': 'Payee signed bank details', 'payee.verified': 'Payee verified', 'payee.viewed': 'Viewed bank details', 'payee.declined': 'Declined bank details', 'payee.key_reset': 'Reset payee passkey', 'payee.removed': 'Removed payee', 'call.matched': 'Words matched on the call', 'call.mismatch': 'Wrong words on the call', 'payment.requested': 'Requested payment', 'payment.approved': 'Approved payment', 'payment.declined': 'Declined payment', 'rule.second_person': 'Changed the second-person rule', 'ledger.exported': 'Downloaded the evidence file', 'plan.changed': 'Plan changed', 'run.checked': 'Checked a payment file', 'team.frozen': 'Froze all approvals', 'team.unfrozen': 'Opened approvals again', 'rule.alerts': 'Changed alerts' };
const save = (name, text, type) => { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const cell = v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replaceAll('"', '""') + '"'; };
function ledger() {
  const free = S.team.plan === 'free';
  return [h('div.bar', null, h('h1', null, 'Ledger'), h('div.row.noprint', null, btn('Evidence file', async () => { if (free) { tab = 'Workspace'; draw(); throw new Error('Evidence files come with the Team plan.'); } const r = await api('export'); save('counterfoil-ledger.json', JSON.stringify(r), 'application/json'); save('counterfoil-ledger.csv', [['Number', 'Time (UTC)', 'Person', 'What happened', 'Payee', 'Amount', 'Currency', 'Hash'], ...r.entries.map(e => { const b = JSON.parse(e.body); return [b.seq, b.at, b.actor, LABEL[b.kind] || b.kind, b.payee, b.amount, b.currency, e.hash]; })].map(l => l.map(cell).join(',')).join('\r\n'), 'text/csv'); }), btn('Print', async () => print(), '.alt'))),
    h('p.lead', null, 'Each entry is locked to the one before it. Change or delete one and every entry after it stops matching. ', h('a', { href: '/verify' }, 'Check a file')),
    h('ol.ledger', null, S.events.map(e => h('li', { value: e.seq }, h('div', null, h('strong', null, LABEL[e.kind] || e.kind), h('span', null, [e.payee, e.person, e.amount && money(e.amount, e.currency), e.ending && `account ending ${e.ending}`, e.to && `to ${e.to}`, 'on' in e && (e.on ? 'on' : 'off')].filter(Boolean).join(', '))), h('p', null, `${e.actor}, ${when(e.at)}`), h('code', null, e.hash.slice(0, 16)))))];
}
function workspace() {
  const own = S.me.role === 'owner', P = S.plans;
  return [h('h1', null, S.team.name),
    h('section', null, h('h2', null, 'People'), h('ul.list', null, S.members.map(m => h('li.item', null, h('div', null, h('h3', null, m.name), h('p', null, `${m.email}, ${m.role}`)), own && m.id !== S.me.id && link('Remove', async () => { const d = modal(`Remove ${m.name}?`, h('p', null, 'They lose access straight away.'), form('Remove person', [], async () => { await api('team.remove', { id: m.id }); d.close(); await load(); })); })))),
      own && btn('Invite a teammate', async () => { const r = await api('team.invite'); modal('Invitation', h('p', null, 'It works once and expires in 7 days. Send it to one person you trust.'), copyBox(r.link)); await load(); })),
    h('section', null, h('h2', null, 'Second-person rule'), h('p', null, S.team.dual ? 'On. Whoever makes the call or asks for a payment cannot also approve it.' : 'Off. One person can verify and approve alone.'), own && btn(S.team.dual ? 'Turn off' : 'Turn on', async () => { if (!S.team.dual && S.members.length < 2) throw new Error('Invite a teammate first, or nobody could approve anything.'); await api('team.dual', { on: !S.team.dual }); await load(); }, '.alt')),
    own && h('section', null, h('h2', null, 'Slack or Discord alerts'), h('p', null, S.team.alert ? 'On. Your channel hears about new bank details, wrong words, payment requests and bad payment files.' : 'Get a message the moment bank details change or someone fails a phone check.'),
      S.team.alert ? btn('Turn off alerts', async () => { await api('team.alert', { url: '' }); await load(); }, '.alt') : S.team.plan === 'free' ? h('p.hint', null, 'Alerts come with the Team plan.') : form('Turn on alerts', field('Webhook address', { name: 'url', type: 'url', maxLength: 400 }, 'Create an incoming webhook in Slack or Discord and paste its address.'), async v => { await api('team.alert', v); toast('Alerts are on'); await load(); })),
    h('section', null, h('h2', null, 'Plan'), S.billingError && h('p.error', null, 'We could not reach the payment provider just now. Your plan has not changed.'), h('p', null, `You are on ${P[S.team.plan].label}: ${S.payees.length} of ${P[S.team.plan].payees >= 1e5 ? 'unlimited' : P[S.team.plan].payees} payees, ${S.members.length} of ${P[S.team.plan].members} people.`, S.team.cancel_at && ` It ends on ${when(S.team.cancel_at)}.`),
      !S.billing && h('p.hint', null, 'Card payments are not switched on yet. The free plan works in full.'),
      own && S.billing && h('div.row', null, ['team', 'firm'].filter(k => k !== S.team.plan).map(k => btn(`Switch to ${P[k].label}, $${P[k].price} a month`, async () => { location.href = (await api('billing.start', { plan: k })).url; })), S.team.paying && btn(S.team.cancel_at ? 'Keep my plan' : 'Cancel plan', async () => { await api('billing.cancel', { undo: !!S.team.cancel_at }); await load(); }, '.alt'))),
    h('section', null, h('h2', null, 'Your passkeys'), h('p', null, 'Add one on a second device so a lost phone does not lock you out.'), btn('Add a passkey', async () => { await makeKey('key'); toast('Passkey added'); }, '.alt')),
    own && h('section', null, h('h2', null, 'Delete workspace'), h('p', null, 'This erases every person, payee, payment and ledger entry, and cancels your plan.'), btn('Delete workspace', async () => modal('Delete this workspace?', h('p', null, 'Nothing can be restored afterwards. Download your evidence file first if you need it.'), form('Delete for good', field(`Type ${S.team.name} to confirm`, { name: 'confirm' }), async v => { await api('team.delete', v); location.href = '/'; })), '.danger'))];
}
function admin() {
  const box = h('div');
  (async () => { const a = await api('admin.home'); box.replaceChildren(
    h('p.lead', null, `${a.teams.length} workspaces. ${money(a.monthly, 'USD')} a month in plans. Stripe is ${a.stripe ? 'connected' : 'not connected'}.`),
    h('ul.list', null, a.teams.map(t => h('li.item', null, h('div', null, h('h3', null, t.name), h('p', null, `${S.plans[t.plan].label}, ${t.members} people, ${t.payees} payees, since ${when(t.created_at)}`)), t.id !== S.team.id && btn(t.locked ? 'Unlock' : 'Lock', async () => { await api('admin.lock', { id: t.id, on: !t.locked }); draw(); }, '.alt')))),
    h('h2', null, 'Messages'), a.messages.length ? h('ul.list', null, a.messages.map(m => h('li.item', null, h('div', null, h('h3', null, m.email), h('p', null, m.body), h('p.hint', null, when(m.created_at)))))) : h('p', null, 'No messages.')); })().catch(e => toast(e.message));
  return [h('h1', null, 'Site admin'), box];
}
const go = t => { tab = t; draw(); };
const T = tools({ state: () => S, btn, when, money, load, go, callBox, act, save });
const TABS = { Overview: T.overview, Check: T.check, Payees: payees, Payments: payments, 'Live check': live, Ledger: ledger, Workspace: workspace };
function draw() {
  const all = S.me.admin ? { ...TABS, Admin: admin } : TABS; if (!all[tab]) tab = 'Overview';
  try { sessionStorage.setItem('tab', tab); } catch { }
  show(h('nav.tabs', { 'aria-label': 'Workspace' }, Object.keys(all).map(k => h('button', { type: 'button', 'aria-current': k === tab && 'page', onclick: () => { tab = k; draw(); } }, k)), h('button.out', { type: 'button', onclick: guard(async () => { await api('logout'); location.href = '/'; }) }, 'Sign out')), h('div.view', null, S.team.frozen && T.frozen(), all[tab]()));
}
async function load() {
  const b = new URLSearchParams(location.search).get('billing');
  S = await api('home', { sync: b === 'done' });
  if (b) { history.replaceState(null, '', '/app'); tab = 'Workspace'; if (b === 'done') toast(S.team.plan === 'free' ? 'Payment is still processing. Reload in a minute.' : 'Plan updated'); }
  draw();
}
function claim() {
  show(h('div.narrow', null, h('h1', null, 'Claim site admin'), h('p', null, 'This works once, for the person who runs this website.'), form('Claim admin', field('Claim token', { name: 'token', type: 'password' }), async v => { await api('admin.claim', v); history.replaceState(null, '', '/app'); tab = 'Admin'; await load(); })));
}
notice(); foil();
load().then(() => location.hash === '#claim' && !S.me.admin && claim()).catch(e => { if (e.status === 401) { if (location.hash === '#claim') history.replaceState(null, '', '/app'); join(location.hash.length > 1 || new URLSearchParams(location.search).has('new') ? 'up' : 'in'); } else show(h('div.narrow', null, h('h1', null, 'Could not open your workspace'), h('p', null, e.message), btn('Try again', async () => location.reload()))); });
