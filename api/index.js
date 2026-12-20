import { neon } from '@neondatabase/serverless';
import * as W from '@simplewebauthn/server';
import crypto from 'node:crypto';
import { WORDS } from '../lib/words.js';

const env = process.env;
const SITE = env.SITE_URL, RP = new URL(SITE).hostname, NAME = 'Counterfoil';
export const PLANS = {
  free: { label: 'Free', price: 0, payees: 3, members: 2 },
  team: { label: 'Team', price: 49, payees: 50, members: 10 },
  firm: { label: 'Firm', price: 149, payees: 100000, members: 100 },
};
const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'SGD', 'AED', 'CHF', 'JPY', 'NPR', 'ZAR'];

let q;
export const setDb = f => { q = f; };
if (env.DATABASE_URL) { const s = neon(env.DATABASE_URL); q = (t, p = []) => s.query(t, p); }
const one = async (t, p) => (await q(t, p))[0];

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (ok, msg, status = 400) => { if (!ok) throw new Fail(status, msg); };

/* crypto */
const KEY = Buffer.from(env.APP_KEY || '', 'hex');
if (KEY.length !== 32) throw new Error('APP_KEY must be 32 bytes of hex');
const mac = (...a) => crypto.createHmac('sha256', KEY).update(JSON.stringify(a)).digest();
const sha = s => crypto.createHash('sha256').update(s).digest();
const token = () => crypto.randomBytes(32).toString('base64url');
const hid = t => sha('t:' + t).toString('hex');
const BOX = mac('box');
const seal = o => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', BOX, iv);
  return Buffer.concat([iv, c.update(JSON.stringify(o), 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
};
const open = s => {
  const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', BOX, b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8'));
};
const words = (buf, n) => [...buf.subarray(0, n)].map(i => WORDS[i]).join(' ');
const payeeWords = p => words(mac('payee', p.id, p.version + 1, p.pending_fp, p.pending_cred, new Date(p.pending_at).getTime()), 3);

/* input */
const str = (v, label, max, min = 1) => {
  v = typeof v === 'string' ? v.normalize('NFC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim() : '';
  need(v.length >= min, `${label} is missing.`); need(v.length <= max, `${label} is too long (${max} characters at most).`);
  return v;
};
const email = v => { v = str(v, 'Email', 200).toLowerCase(); need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'That email address does not look right.'); return v; };
const uuid = v => { need(/^[0-9a-f-]{36}$/.test(v || ''), 'That link is not valid.', 404); return v; };

async function limit(key, max, secs) {
  const r = await one(`insert into limits values($1,1,now()+$2*interval '1 second') on conflict(key) do update set
    n=case when limits.reset<now() then 1 else limits.n+1 end, reset=case when limits.reset<now() then excluded.reset else limits.reset end returning n`, [key, secs]);
  need(r.n <= max, 'Too many attempts. Wait a few minutes and try again.', 429);
}

/* ledger: each entry's hash covers the previous hash, so edits and gaps show */
async function log(team, actor, kind, data = {}) {
  for (let i = 0; i < 8; i++) {
    const last = await one('select seq,hash from events where team_id=$1 order by seq desc limit 1', [team]) || { seq: 0, hash: '0'.repeat(64) };
    const body = JSON.stringify({ seq: last.seq + 1, at: new Date().toISOString(), actor, kind, ...data });
    const r = await q('insert into events values($1,$2,$3,$4,$5) on conflict do nothing returning seq', [team, last.seq + 1, body, last.hash, sha(last.hash + '\n' + body).toString('hex')]);
    if (r.length) return alert(team, actor, kind, data);
  }
  throw new Error('ledger busy');
}

/* Slack or Discord message for the events someone must act on */
const ALERTS = {
  'payee.signed': d => `${d.payee} signed bank details ending ${d.ending}. Call them on your saved number.`,
  'call.matched': d => `${d.payee}: the words matched. A second person has to approve.`,
  'call.mismatch': d => `Wrong words on a call about ${d.payee}. Someone may be pretending to be them.`,
  'payment.requested': d => `Payment of ${d.amount} ${d.currency} to ${d.payee} is waiting for approval.`,
  'run.checked': d => d.bad ? `A payment file has ${d.bad} account${d.bad > 1 ? 's' : ''} that do not match your verified payees.` : null,
  'team.frozen': () => 'All approvals are frozen.', 'team.unfrozen': () => 'Approvals are open again.', 'payee.key_reset': d => `The passkey for ${d.payee} was reset.`,
};
const post = (url, text) => fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000), headers: { 'content-type': 'application/json' },
  body: JSON.stringify(url.startsWith('https://hooks.slack.com/') ? { text: text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') } : { content: text.slice(0, 1900), allowed_mentions: { parse: [] } }) });
async function alert(team, actor, kind, data) {
  const text = ALERTS[kind]?.(data); if (!text) return;
  const t = await one('select alert from teams where id=$1 and plan<>$2', [team, 'free']); if (!t?.alert) return;
  try { await post(open(t.alert), `Counterfoil: ${text} (${actor})`); } catch (e) { console.error('alert failed', e.name); }
}

/* one-time flows */
async function flow(kind, data) {
  const id = token();
  await q(`insert into flows values($1,$2,$3,now()+interval '5 minutes')`, [hid(id), kind, seal(data)]);
  return id;
}
async function take(id, kind) {
  const r = await one('delete from flows where id=$1 and kind=$2 and expires>now() returning data', [hid(String(id)), kind]);
  need(r, 'This step timed out. Start it again.');
  return open(r.data);
}

/* passkeys */
const regOptions = (id, userName, displayName, exclude = []) => W.generateRegistrationOptions({
  rpName: NAME, rpID: RP, userID: Buffer.from(id), userName, userDisplayName: displayName, attestationType: 'none',
  excludeCredentials: exclude, authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
});
async function register(response, challenge) {
  let v; try { v = await W.verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: SITE, expectedRPID: RP, requireUserVerification: true }); } catch { }
  need(v?.verified, 'Your device did not confirm the passkey. Try again.');
  const c = v.registrationInfo.credential;
  return { id: c.id, key: Buffer.from(c.publicKey).toString('base64url'), counter: c.counter, transports: JSON.stringify(c.transports || []) };
}
const saveCred = (c, user, payee) => q('insert into creds(id,user_id,payee_id,public_key,counter,transports) values($1,$2,$3,$4,$5,$6)', [c.id, user, payee, c.key, c.counter, c.transports]);
const authOptions = (challenge, creds) => W.generateAuthenticationOptions({
  rpID: RP, userVerification: 'required', challenge,
  allowCredentials: creds?.map(c => ({ id: c.id, transports: JSON.parse(c.transports) })),
});
async function assert(response, challenge, column, owner) {
  const c = await one(`select * from creds where id=$1 and ${column} is not null`, [String(response?.id)]);
  need(c && (!owner || c[column] === owner), 'That passkey does not belong here.', 403);
  let v; try {
    v = await W.verifyAuthenticationResponse({ response, expectedChallenge: challenge, expectedOrigin: SITE, expectedRPID: RP, requireUserVerification: true,
      credential: { id: c.id, publicKey: Buffer.from(c.public_key, 'base64url'), counter: Number(c.counter), transports: JSON.parse(c.transports) } });
  } catch { }
  need(v?.verified, 'The passkey check failed. Try again.', 403);
  await q('update creds set counter=$2 where id=$1', [c.id, v.authenticationInfo.newCounter]);
  const r = response.response;
  return { cred: c, proof: { key: c.public_key, authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature } };
}
/* a signature over a statement: the passkey challenge is the statement's hash */
async function signStart(kind, data, statement, creds) {
  const challenge = sha(statement);
  return { flow: await flow(kind, { ...data, statement, challenge: challenge.toString('base64url') }), options: await authOptions(challenge, creds) };
}

/* sessions */
const cookie = (v, age) => `__Host-cf=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
async function session(x, user) {
  const t = token();
  await q(`insert into sessions values($1,$2,now()+interval '7 days')`, [hid(t), user]);
  x.cookie = cookie(t, 604800);
}
const recovery = () => crypto.randomBytes(16).toString('hex').match(/.{8}/g).join('-');
const normal = c => str(c, 'Recovery code', 60).toLowerCase().replace(/[^0-9a-f]/g, '');

/* Stripe, over plain HTTPS so there is no SDK to ship */
async function stripe(method, path, params) {
  need(env.STRIPE_SECRET_KEY, 'Card payments are not switched on yet. Your free plan keeps working.', 503);
  const form = new URLSearchParams();
  const add = (k, v) => v && typeof v === 'object' ? Object.entries(v).forEach(([a, b]) => add(`${k}[${a}]`, b)) : v !== undefined && v !== null && form.append(k, String(v));
  Object.entries(params || {}).forEach(([k, v]) => add(k, v));
  const r = await fetch('https://api.stripe.com/v1/' + path, { method, headers: { authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded' }, body: method === 'POST' ? form : undefined, signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  if (!r.ok) { console.error('stripe', r.status, j.error?.type, j.error?.code, j.error?.message); throw new Fail(502, 'The payment provider did not accept that. Nothing was charged.'); }
  return j;
}
/* Pull the truth from Stripe: after checkout, and every 6 hours for paying teams. */
async function syncBilling(t, force) {
  if (!env.STRIPE_SECRET_KEY || (!t.stripe_session && !t.stripe_sub)) return t;
  if (!force && !t.stripe_session && Date.now() - new Date(t.sub_checked || 0) < 216e5) return t;
  let sub = t.stripe_sub, customer = t.stripe_customer, pend = t.stripe_session;
  if (pend) {
    const s = await stripe('GET', 'checkout/sessions/' + pend);
    if (s.status === 'complete' && s.client_reference_id === t.id) {
      if (sub && sub !== s.subscription) await stripe('DELETE', `subscriptions/${sub}?prorate=true&invoice_now=true`);
      sub = s.subscription; customer = s.customer; pend = null;
    } else if (s.status === 'expired') pend = null;
  }
  let plan = 'free', cancel = null;
  if (sub) {
    const s = await stripe('GET', 'subscriptions/' + sub);
    if (['active', 'trialing', 'past_due'].includes(s.status) && PLANS[s.metadata?.plan]) {
      plan = s.metadata.plan;
      const end = s.cancel_at || (s.cancel_at_period_end ? s.current_period_end || s.items?.data?.[0]?.current_period_end : null);
      cancel = end ? new Date(end * 1000).toISOString() : null;
    } else sub = null;
  }
  if (plan !== t.plan) await log(t.id, 'Billing', 'plan.changed', { from: t.plan, to: plan });
  return one('update teams set plan=$2,stripe_sub=$3,stripe_customer=$4,stripe_session=$5,sub_checked=now(),cancel_at=$6 where id=$1 returning *', [t.id, plan, sub, customer, pend, cancel]);
}

const count = async (table, team) => Number((await one(`select count(*) n from ${table} where team_id=$1`, [team])).n);
const owner = x => need(x.u.role === 'owner', 'Only the workspace owner can do that.', 403);
const thawed = x => need(!x.t.frozen, 'Approvals are frozen. The workspace owner can open them again.', 423);
const domain = v => { v = str(v, 'Email domain', 120, 0).toLowerCase().replace(/^.*@/, ''); need(!v || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v), 'Write the email domain like northside.com.'); return v || null; };
const getPayee = async (x, id) => { const p = await one('select * from payees where id=$1 and team_id=$2', [uuid(id), x.t.id]); need(p, 'Payee not found.', 404); return p; };
async function invite(team, payee, days) {
  const t = token();
  await q(`insert into invites values($1,$2,$3,now()+$4*interval '1 day')`, [hid(t), team, payee, days]);
  return `${SITE}/${payee ? 'p' : 'app'}#${t}`;
}
const getInvite = async (t, payee) => {
  const i = await one(`select i.*,t.name team,t.plan,t.locked from invites i join teams t on t.id=i.team_id where hash=$1 and expires>now() and payee_id is ${payee ? 'not ' : ''}null`, [hid(String(t))]);
  need(i && !i.locked, 'This invitation has expired or was already used. Ask for a new link.', 404); return i;
};
async function activate(p, actor, how, evidence) {
  const r = await q(`update payees set status='active',version=version+1,current=pending,fp=pending_fp,last4=pending_last4,active_at=now(),pending=null,pending_fp=null,pending_last4=null,pending_cred=null,pending_at=null,called_by=null,tries=0
    where id=$1 and pending_at=$2 returning version`, [p.id, p.pending_at]);
  need(r.length, 'These details changed while you were checking. Reload and start again.', 409);
  await log(p.team_id, actor, 'payee.verified', { payee: p.name, payeeId: p.id, version: r[0].version, ending: p.pending_last4, how, ...evidence });
}

const anyone = f => Object.assign(f, { anyone: true });
const OPS = {
  /* accounts */
  'signup.start': anyone(async x => {
    await limit('su:' + x.ip, 20, 3600);
    await q('delete from flows where expires<now()'); await q('delete from sessions where expires<now()'); await q('delete from limits where reset<now()');
    const d = { id: crypto.randomUUID(), name: str(x.b.name, 'Your name', 80), email: email(x.b.email) };
    if (x.b.invite) { await getInvite(x.b.invite, false); d.invite = x.b.invite; } else d.team = str(x.b.team, 'Company name', 80);
    const options = await regOptions(d.id, d.email, d.name);
    return { options, flow: await flow('signup', { ...d, challenge: options.challenge }) };
  }),
  'signup.finish': anyone(async x => {
    const d = await take(x.b.flow, 'signup'), c = await register(x.b.response, d.challenge);
    let team, role = 'owner';
    if (d.invite) {
      const i = await getInvite(d.invite, false);
      need(await count('users', i.team_id) < PLANS[i.plan].members, 'This workspace is full. Ask the owner to upgrade.', 402);
      need((await q('delete from invites where hash=$1 returning 1', [i.hash])).length, 'This invitation was already used.', 409);
      team = i.team_id; role = 'member';
      if (await count('users', team) === 1) await q('update teams set dual=true where id=$1', [team]); // two people now: switch on the second-person rule
    } else team = (await one('insert into teams(name) values($1) returning id', [d.team])).id;
    const code = recovery();
    await q('insert into users(id,team_id,name,email,role,recovery_hash) values($1,$2,$3,$4,$5,$6)', [d.id, team, d.name, d.email, role, hid(normal(code))]);
    await saveCred(c, d.id, null);
    await log(team, d.name, role === 'owner' ? 'workspace.created' : 'member.joined');
    await session(x, d.id);
    return { recovery: code };
  }),
  'invite.info': anyone(async x => { await limit('ii:' + x.ip, 60, 600); return { team: (await getInvite(x.b.token, false)).team }; }),
  'login.start': anyone(async x => {
    await limit('li:' + x.ip, 60, 600);
    const options = await authOptions();
    return { options, flow: await flow('login', { challenge: options.challenge }) };
  }),
  'login.finish': anyone(async x => {
    const d = await take(x.b.flow, 'login'), { cred } = await assert(x.b.response, d.challenge, 'user_id');
    await session(x, cred.user_id); return {};
  }),
  'recover.start': anyone(async x => {
    await limit('rc:' + x.ip, 10, 3600);
    const h = hid(normal(x.b.code)), u = await one('select * from users where recovery_hash=$1', [h]);
    need(u, 'That recovery code does not match an account.', 403);
    const options = await regOptions(u.id, u.email, u.name);
    return { options, flow: await flow('recover', { user: u.id, h, challenge: options.challenge }) };
  }),
  'recover.finish': anyone(async x => {
    const d = await take(x.b.flow, 'recover'), c = await register(x.b.response, d.challenge), code = recovery();
    const u = await one('update users set recovery_hash=$3 where id=$1 and recovery_hash=$2 returning *', [d.user, d.h, hid(normal(code))]);
    need(u, 'That recovery code was already used.', 403);
    await q('delete from creds where user_id=$1', [u.id]); await q('delete from sessions where user_id=$1', [u.id]);
    await saveCred(c, u.id, null); await log(u.team_id, u.name, 'member.recovered'); await session(x, u.id);
    return { recovery: code };
  }),
  'key.start': async x => {
    const options = await regOptions(x.u.id, x.u.email, x.u.name, await q('select id from creds where user_id=$1', [x.u.id]));
    return { options, flow: await flow('key', { user: x.u.id, challenge: options.challenge }) };
  },
  'key.finish': async x => {
    const d = await take(x.b.flow, 'key'); need(d.user === x.u.id, 'Start again.');
    await saveCred(await register(x.b.response, d.challenge), x.u.id, null); await log(x.t.id, x.u.name, 'member.key_added'); return {};
  },
  logout: async x => { await q('delete from sessions where hash=$1', [x.sid]); x.cookie = cookie('', 0); return {}; },

  /* workspace */
  home: async x => {
    let billingError;
    try { x.t = await syncBilling(x.t, x.b.sync); } catch (e) { billingError = true; console.error('billing sync', e.message); }
    const [members, payees, payments, events] = await Promise.all([
      q('select id,name,email,role from users where team_id=$1 order by created_at', [x.t.id]),
      q('select * from payees where team_id=$1 order by created_at desc', [x.t.id]),
      q('select * from payments where team_id=$1 order by created_at desc limit 200', [x.t.id]),
      q('select body,hash from events where team_id=$1 order by seq desc limit 100', [x.t.id]),
    ]);
    const { id, name, plan, dual, cancel_at, frozen } = x.t;
    return {
      me: { id: x.u.id, name: x.u.name, role: x.u.role, admin: x.u.is_admin }, team: { id, name, plan, dual, cancel_at, frozen, alert: !!x.t.alert, paying: !!x.t.stripe_sub }, plans: PLANS, currencies: CURRENCIES, billing: !!env.STRIPE_SECRET_KEY, billingError,
      members, payments, events: events.map(e => ({ ...JSON.parse(e.body), hash: e.hash })),
      payees: payees.map(p => ({ id: p.id, name: p.name, contact: open(p.contact), domain: p.domain, status: p.status, version: p.version, last4: p.last4, active_at: p.active_at, pending: !!p.pending, pending_at: p.pending_at, pending_last4: p.pending_last4, called_by: p.called_by, tries: p.tries })),
    };
  },
  live: async x => {
    const step = 60000, w = Math.floor(Date.now() / step), m = await q('select id,name from users where team_id=$1 and id<>$2 order by name', [x.t.id, x.u.id]);
    const say = (a, b) => words(mac('live', x.t.id, a, b, w), 2);
    return { left: Math.ceil(((w + 1) * step - Date.now()) / 1000), people: m.map(o => ({ name: o.name, say: say(x.u.id, o.id), hear: say(o.id, x.u.id) })) };
  },
  'team.invite': async x => {
    owner(x); need(await count('users', x.t.id) < PLANS[x.t.plan].members, 'Your plan is full. Upgrade to add more people.', 402);
    const link = await invite(x.t.id, null, 7); await log(x.t.id, x.u.name, 'member.invited'); return { link };
  },
  'team.remove': async x => {
    owner(x); need(x.b.id !== x.u.id, 'You cannot remove yourself.');
    const r = await one('delete from users where id=$1 and team_id=$2 returning name', [uuid(x.b.id), x.t.id]); need(r, 'Person not found.', 404);
    await log(x.t.id, x.u.name, 'member.removed', { person: r.name }); return {};
  },
  'team.dual': async x => {
    owner(x); const on = x.b.on === true;
    await q('update teams set dual=$2 where id=$1', [x.t.id, on]); await log(x.t.id, x.u.name, 'rule.second_person', { on }); return {};
  },
  /* anyone can pull the brake; only the owner can release it */
  'team.freeze': async x => {
    const on = x.b.on === true; if (!on) owner(x);
    await q('update teams set frozen=$2 where id=$1', [x.t.id, on]); await log(x.t.id, x.u.name, on ? 'team.frozen' : 'team.unfrozen'); return {};
  },
  'team.alert': async x => {
    owner(x); const url = str(x.b.url, 'Webhook address', 400, 0);
    if (url) {
      need(x.t.plan !== 'free', 'Alerts come with the Team plan.', 402);
      need(/^https:\/\/hooks\.slack\.com\/services\/[\w/]+$/.test(url) || /^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url), 'Paste a webhook address from Slack or Discord.');
      let ok; try { ok = (await post(url, 'Counterfoil alerts are on for ' + x.t.name)).ok; } catch { } need(ok, 'That address did not accept a test message.');
    }
    await q('update teams set alert=$2 where id=$1', [x.t.id, url ? seal(url) : null]); await log(x.t.id, x.u.name, 'rule.alerts', { on: !!url }); return {};
  },
  'team.delete': async x => {
    owner(x); need(x.b.confirm === x.t.name, 'Type the workspace name exactly to delete it.');
    if (x.t.stripe_sub) await stripe('DELETE', 'subscriptions/' + x.t.stripe_sub);
    await q('select delete_team($1)', [x.t.id]); x.cookie = cookie('', 0); return {};
  },

  /* payees */
  'payee.add': async x => {
    const name = str(x.b.name, 'Payee name', 100), contact = str(x.b.contact, 'Known phone number', 120, 5), dom = domain(x.b.domain);
    need(await count('payees', x.t.id) < PLANS[x.t.plan].payees, `Your ${PLANS[x.t.plan].label} plan covers ${PLANS[x.t.plan].payees} payees. Upgrade to add more.`, 402);
    const p = await one('insert into payees(team_id,name,contact,domain) values($1,$2,$3,$4) returning id', [x.t.id, name, seal(contact), dom]);
    await log(x.t.id, x.u.name, 'payee.added', { payee: name, payeeId: p.id });
    return { id: p.id, link: await invite(x.t.id, p.id, 14) };
  },
  'payee.import': async x => {
    const rows = x.b.rows; need(Array.isArray(rows) && rows.length && rows.length <= 50, 'Add between 1 and 50 payees at a time.');
    const clean = rows.map((r, i) => { try { return { name: str(r?.name, 'Payee name', 100), contact: str(r?.contact, 'Known phone number', 120, 5), domain: domain(r?.domain) }; } catch (e) { throw new Fail(400, `Line ${i + 1}: ${e.message}`); } });
    need(await count('payees', x.t.id) + clean.length <= PLANS[x.t.plan].payees, `Your ${PLANS[x.t.plan].label} plan covers ${PLANS[x.t.plan].payees} payees. Upgrade to add this many.`, 402);
    const links = [];
    for (const c of clean) { x.b = c; links.push({ name: c.name, link: (await OPS['payee.add'](x)).link }); }
    return { links };
  },
  /* compare account numbers in a payment file with the signed ones */
  'run.check': async x => {
    const rows = x.b.rows, max = x.t.plan === 'free' ? 10 : 500; need(Array.isArray(rows) && rows.length, 'No account numbers found.');
    need(rows.length <= max, x.t.plan === 'free' ? 'The free plan checks 10 payments at a time. Upgrade to check 500.' : 'Check up to 500 payments at a time.', x.t.plan === 'free' ? 402 : 400);
    const flat = v => String(v ?? '').slice(0, 200).toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
    const known = (await q(`select name,current,pending is not null pending from payees where team_id=$1 and status='active' and current is not null`, [x.t.id])).map(p => { const d = open(p.current); return { name: p.name, pending: p.pending, acc: d.account, keys: [flat(p.name), flat(d.holder)] }; });
    const same = (k, n) => n.length > 2 && k.keys.some(a => a === n || (Math.min(a.length, n.length) > 4 && (a.includes(n) || n.includes(a))));
    const out = rows.map(r => {
      const acc = flat(r?.account), n = flat(r?.name), hits = known.filter(k => k.acc === acc), hit = hits.find(k => same(k, n)) || hits[0], named = known.find(k => same(k, n));
      if (hit && n && !same(hit, n)) return { status: 'name', payee: hit.name };
      if (hit) return { status: hit.pending ? 'pending' : 'ok', payee: hit.name };
      return named ? { status: 'wrong', payee: named.name } : { status: 'unknown' };
    });
    const bad = out.filter(o => o.status === 'wrong' || o.status === 'name').length;
    await log(x.t.id, x.u.name, 'run.checked', { rows: out.length, good: out.filter(o => o.status === 'ok').length, bad }); return { results: out };
  },
  'payee.reset': async x => {
    const p = await getPayee(x, x.b.id);
    await q('delete from creds where payee_id=$1', [p.id]); await q('delete from invites where payee_id=$1', [p.id]);
    await q(`update payees set status='invited',pending=null,pending_fp=null,pending_last4=null,pending_cred=null,pending_at=null,called_by=null,tries=0 where id=$1`, [p.id]);
    await log(x.t.id, x.u.name, 'payee.key_reset', { payee: p.name, payeeId: p.id });
    return { link: await invite(x.t.id, p.id, 14) };
  },
  'payee.remove': async x => {
    owner(x); const p = await getPayee(x, x.b.id); await q('delete from payees where id=$1', [p.id]);
    await log(x.t.id, x.u.name, 'payee.removed', { payee: p.name, payeeId: p.id }); return {};
  },
  'payee.reveal': async x => {
    const p = await getPayee(x, x.b.id); need(p.current && p.status === 'active', 'No verified details yet.');
    await log(x.t.id, x.u.name, 'payee.viewed', { payee: p.name, payeeId: p.id, version: p.version }); return open(p.current);
  },
  /* The words are never sent to the payer. They must be heard on the call and typed. */
  'payee.words': async x => {
    thawed(x); const p = await getPayee(x, x.b.id); need(p.pending && !p.called_by, 'Nothing is waiting for a call.');
    const r = await one('update payees set tries=tries+1 where id=$1 and tries<5 and pending_at=$2 returning tries', [p.id, p.pending_at]);
    need(r, 'Five wrong tries. Decline these details and ask the payee to sign again.', 429);
    const said = str(x.b.words, 'The three words', 80).toLowerCase().split(/[^a-z]+/).filter(Boolean).join(' ');
    if (!crypto.timingSafeEqual(sha(said), sha(payeeWords(p)))) {
      await log(x.t.id, x.u.name, 'call.mismatch', { payee: p.name, payeeId: p.id, tries: r.tries });
      throw new Fail(400, `Those words do not match. ${5 - r.tries} tries left. If the person on the line cannot read them from their own screen, hang up.`);
    }
    if (x.t.dual) {
      await q('update payees set called_by=$2 where id=$1 and pending_at=$3', [p.id, x.u.id, p.pending_at]);
      await log(x.t.id, x.u.name, 'call.matched', { payee: p.name, payeeId: p.id, ending: p.pending_last4 }); return { second: true };
    }
    await activate(p, x.u.name, 'call'); return {};
  },
  'payee.decline': async x => {
    const p = await getPayee(x, x.b.id); need(p.pending, 'Nothing to decline.');
    await q('update payees set pending=null,pending_fp=null,pending_last4=null,pending_cred=null,pending_at=null,called_by=null,tries=0 where id=$1', [p.id]);
    await log(x.t.id, x.u.name, 'payee.declined', { payee: p.name, payeeId: p.id, ending: p.pending_last4 }); return {};
  },

  /* the payee's side: no account, one passkey */
  'p.info': anyone(async x => {
    await limit('pi:' + x.ip, 120, 600);
    if (x.b.token) { const i = await getInvite(x.b.token, true), p = await one('select name from payees where id=$1', [i.payee_id]); return { team: i.team, payee: p.name, enrol: true }; }
    const p = await one('select p.*,t.name team,t.locked from payees p join teams t on t.id=p.team_id where p.id=$1', [uuid(x.b.id)]);
    need(p && !p.locked && p.status !== 'invited', 'This page is not active. Ask the company that pays you for a new link.', 404);
    return { team: p.team, payee: p.name, active: p.version > 0, waiting: !!p.pending };
  }),
  'p.key.start': anyone(async x => {
    await limit('pk:' + x.ip, 30, 3600);
    const i = await getInvite(x.b.token, true), p = await one('select * from payees where id=$1', [i.payee_id]);
    const options = await regOptions(p.id, `${p.name} for ${i.team}`.slice(0, 64), p.name);
    return { options, flow: await flow('pkey', { token: x.b.token, challenge: options.challenge }) };
  }),
  'p.key.finish': anyone(async x => {
    const d = await take(x.b.flow, 'pkey'), c = await register(x.b.response, d.challenge), i = await getInvite(d.token, true);
    need((await q('delete from invites where hash=$1 returning 1', [i.hash])).length, 'This invitation was already used.', 409);
    const p = await one(`update payees set status='keyed' where id=$1 and status='invited' returning *`, [i.payee_id]); need(p, 'Already set up.', 409);
    await saveCred(c, null, p.id); await log(p.team_id, p.name + ' (payee)', 'payee.key_created', { payee: p.name, payeeId: p.id });
    return { id: p.id };
  }),
  'p.sign.start': anyone(async x => {
    await limit('ps:' + x.ip, 30, 3600);
    const p = await one('select p.* from payees p join teams t on t.id=p.team_id where p.id=$1 and not t.locked', [uuid(x.b.id)]), b = x.b.details || {};
    need(p && p.status !== 'invited', 'This page is not active.', 404);
    const details = { holder: str(b.holder, 'Account holder', 120), bank: str(b.bank, 'Bank name', 120), country: str(b.country, 'Country', 60), account: str(b.account, 'Account number or IBAN', 40, 4).toUpperCase().replace(/[\s-]/g, ''), routing: str(b.routing, 'Routing, IFSC or SWIFT code', 40, 3).toUpperCase().replace(/[\s-]/g, '') };
    need(/^[A-Z0-9]{4,40}$/.test(details.account), 'The account number should only have letters and digits.');
    const fp = mac('fp', p.team_id, details).toString('hex');
    const statement = JSON.stringify({ type: 'bank-details', payee: p.id, version: p.version + 1, fingerprint: fp, nonce: token() });
    return signStart('psign', { payee: p.id, details, fp }, statement, await q('select id,transports from creds where payee_id=$1', [p.id]));
  }),
  'p.sign.finish': anyone(async x => {
    const d = await take(x.b.flow, 'psign'), { cred, proof } = await assert(x.b.response, d.challenge, 'payee_id', d.payee), last4 = d.details.account.slice(-4);
    const p = await one(`update payees set pending=$2,pending_fp=$3,pending_last4=$4,pending_cred=$5,pending_at=date_trunc('milliseconds',now()),called_by=null,tries=0 where id=$1 returning *`, [d.payee, seal(d.details), d.fp, last4, cred.id]);
    need(p, 'This page is not active.', 404);
    await log(p.team_id, p.name + ' (payee)', 'payee.signed', { payee: p.name, payeeId: p.id, ending: last4, statement: d.statement, proof });
    return { words: payeeWords(p), team: (await one('select name from teams where id=$1', [p.team_id])).name };
  }),

  /* payments */
  'pay.add': async x => {
    thawed(x);
    const p = await getPayee(x, x.b.payee), amount = String(x.b.amount ?? '').trim(), currency = String(x.b.currency), note = str(x.b.note, 'What it is for', 200);
    need(p.status === 'active' && p.current, 'This payee has not been verified yet.');
    need(!p.pending, 'This payee has a bank change waiting. Settle that before paying them.');
    need(/^\d{1,11}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0, 'Enter the amount as a number, like 1250.00.'); need(CURRENCIES.includes(currency), 'Choose a currency.');
    const r = await one('insert into payments(team_id,payee_id,version,amount,currency,note,requested_by) values($1,$2,$3,$4,$5,$6,$7) returning id,amount', [x.t.id, p.id, p.version, amount, currency, note, x.u.id]);
    await log(x.t.id, x.u.name, 'payment.requested', { payment: r.id, payee: p.name, amount: r.amount, currency, note }); return {};
  },
  'pay.decline': async x => {
    const r = await one(`update payments set status='declined',decided_by=$3,decided_at=now() where id=$1 and team_id=$2 and status='waiting' returning *`, [uuid(x.b.id), x.t.id, x.u.id]);
    need(r, 'This payment was already settled.', 409); await log(x.t.id, x.u.name, 'payment.declined', { payment: r.id, amount: r.amount, currency: r.currency }); return {};
  },

  /* approve with a passkey signature over exactly what is on screen */
  'act.start': async x => {
    thawed(x);
    const creds = await q('select id,transports from creds where user_id=$1', [x.u.id]);
    if (x.b.kind === 'payee') {
      const p = await getPayee(x, x.b.id); need(p.pending && p.called_by, 'The call comes first.');
      need(p.called_by !== x.u.id, 'You made the call, so someone else has to approve it.', 403);
      return signStart('act', { user: x.u.id, kind: 'payee', id: p.id, at: p.pending_at }, JSON.stringify({ type: 'approve-payee', payee: p.id, version: p.version + 1, fingerprint: p.pending_fp, nonce: token() }), creds);
    }
    const m = await one(`select m.*,p.version v,p.fp,p.status ps,p.pending from payments m join payees p on p.id=m.payee_id where m.id=$1 and m.team_id=$2 and m.status='waiting'`, [uuid(x.b.id), x.t.id]);
    need(m, 'This payment was already settled.', 409);
    need(!x.t.dual || m.requested_by !== x.u.id, 'You asked for this payment, so someone else has to approve it.', 403);
    need(m.v === m.version && m.ps === 'active' && !m.pending, 'The payee\'s bank details changed after this was requested. Decline it and ask again.', 409);
    return signStart('act', { user: x.u.id, kind: 'payment', id: m.id }, JSON.stringify({ type: 'approve-payment', payment: m.id, payee: m.payee_id, version: m.version, fingerprint: m.fp, amount: m.amount, currency: m.currency, nonce: token() }), creds);
  },
  'act.finish': async x => {
    thawed(x);
    const d = await take(x.b.flow, 'act'); need(d.user === x.u.id, 'Start again.', 403);
    const { proof } = await assert(x.b.response, d.challenge, 'user_id', x.u.id), evidence = { statement: d.statement, proof };
    if (d.kind === 'payee') {
      const p = await getPayee(x, d.id);
      need(p.pending && p.called_by && p.called_by !== x.u.id && new Date(p.pending_at).getTime() === new Date(d.at).getTime(), 'These details changed while you were checking. Reload and start again.', 409);
      await activate(p, x.u.name, 'call and second person', evidence); return {};
    }
    const m = await one(`update payments m set status='approved',decided_by=$3,decided_at=now() from payees p where m.id=$1 and m.team_id=$2 and m.status='waiting' and p.id=m.payee_id and p.version=m.version and p.status='active' and p.pending is null returning m.*,p.name payee`, [d.id, x.t.id, x.u.id]);
    need(m, 'This payment can no longer be approved. Reload to see why.', 409);
    await log(x.t.id, x.u.name, 'payment.approved', { payment: m.id, payee: m.payee, amount: m.amount, currency: m.currency, ...evidence }); return {};
  },

  /* evidence */
  export: async x => {
    need(x.t.plan !== 'free', 'Evidence files come with the Team plan.', 402);
    await log(x.t.id, x.u.name, 'ledger.exported');
    return { format: 'counterfoil-ledger-1', team: x.t.id, name: x.t.name, entries: await q('select body,prev,hash from events where team_id=$1 order by seq', [x.t.id]) };
  },
  verify: anyone(async x => {
    await limit('vf:' + x.ip, 60, 600);
    need(Number.isInteger(x.b.seq) && x.b.seq > 0 && x.b.seq < 2e9, 'That file is not a Counterfoil ledger.');
    return { known: !!await one('select 1 from events where team_id=$1 and seq=$2 and hash=$3', [uuid(x.b.team), x.b.seq, String(x.b.hash)]) };
  }),

  /* billing */
  'billing.start': async x => {
    owner(x); const plan = x.b.plan, P = PLANS[plan]; need(P?.price, 'Choose a plan.'); x.t = await syncBilling(x.t, true); need(plan !== x.t.plan, 'You are already on this plan.');
    const s = await stripe('POST', 'checkout/sessions', {
      mode: 'subscription', client_reference_id: x.t.id, customer: x.t.stripe_customer, customer_email: x.t.stripe_customer ? null : x.u.email, billing_address_collection: 'required',
      success_url: SITE + '/app?billing=done', cancel_url: SITE + '/app?billing=back',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: P.price * 100, recurring: { interval: 'month' }, product_data: { name: `Counterfoil ${P.label}` } } }],
      subscription_data: { metadata: { plan, team: x.t.id } },
    });
    await q('update teams set stripe_session=$2 where id=$1', [x.t.id, s.id]); return { url: s.url };
  },
  'billing.cancel': async x => {
    owner(x); need(x.t.stripe_sub, 'There is no subscription to cancel.');
    await stripe('POST', 'subscriptions/' + x.t.stripe_sub, { cancel_at_period_end: x.b.undo !== true });
    await syncBilling(x.t, true); return {};
  },
  contact: anyone(async x => {
    await limit('ct:' + x.ip, 5, 3600);
    await q('insert into messages(email,body) values($1,$2)', [email(x.b.email), str(x.b.body, 'Message', 3000, 5)]); return {};
  }),

  /* site admin: sees counts and workspace names, never payees or bank details */
  'admin.claim': async x => {
    await limit('ad:' + x.u.id, 5, 3600); await limit('ad:' + x.ip, 10, 3600);
    need(env.ADMIN_CLAIM_TOKEN && crypto.timingSafeEqual(sha(String(x.b.token)), sha(env.ADMIN_CLAIM_TOKEN)), 'Not found.', 404);
    need((await q('update users set is_admin=true where id=$1 and not exists(select 1 from users where is_admin) returning 1', [x.u.id])).length, 'An admin already exists.', 409); return {};
  },
  'admin.home': async x => {
    need(x.u.is_admin, 'Not found.', 404);
    const [teams, messages, n] = await Promise.all([
      q(`select t.id,t.name,t.plan,t.locked,t.created_at,(select count(*)::int from users u where u.team_id=t.id) members,(select count(*)::int from payees p where p.team_id=t.id) payees from teams t order by created_at desc limit 200`),
      q('select * from messages order by id desc limit 100'),
      q('select plan,count(*)::int n from teams group by plan'),
    ]);
    return { teams, messages, plans: n, monthly: n.reduce((a, r) => a + r.n * PLANS[r.plan].price, 0), stripe: !!env.STRIPE_SECRET_KEY };
  },
  'admin.lock': async x => {
    need(x.u.is_admin, 'Not found.', 404); need(x.b.id !== x.t.id, 'You cannot lock your own workspace.');
    await q('update teams set locked=$2 where id=$1', [uuid(x.b.id), x.b.on === true]); return {};
  },
};

const reply = (status, body, cookie) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...(cookie && { 'set-cookie': cookie }) } });

export async function handle(req) {
  try {
    need(req.method === 'POST', 'Not found.', 404);
    need(req.headers.get('origin') === SITE, 'Request blocked.', 403);
    const raw = await req.text(); need(raw.length < 90000, 'That is too much data.', 413);
    let b; try { b = JSON.parse(raw); } catch { } need(b && typeof b === 'object', 'Bad request.');
    const f = Object.hasOwn(OPS, b.op) && OPS[b.op]; need(f, 'Not found.', 404);
    const x = { b, ip: mac('ip', req.headers.get('x-real-ip') || 'local').toString('hex').slice(0, 24) };
    if (!f.anyone) {
      x.sid = hid((req.headers.get('cookie') || '').match(/(?:^|;\s*)__Host-cf=([\w-]{43})/)?.[1] || '');
      x.u = await one('select u.* from sessions s join users u on u.id=s.user_id where s.hash=$1 and s.expires>now()', [x.sid]);
      need(x.u, 'Sign in to continue.', 401);
      x.t = await one('select * from teams where id=$1', [x.u.team_id]); need(!x.t.locked || b.op === 'logout', 'This workspace is locked. Use the contact form to reach us.', 403);
      await limit('u:' + x.u.id, 300, 300);
    }
    return reply(200, await f(x), x.cookie);
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { error: e.message });
    console.error(e); return reply(500, { error: 'Something broke on our side. Reload the page to see what was saved, then try again.' });
  }
}
export default { fetch: handle };
