import { $, h, api, makeKey, useKey, field, form, notice } from './ui.js';
const root = $('#app'), show = (...k) => root.replaceChildren(h('div.narrow', null, ...k));
const tok = location.hash.slice(1); let id = new URLSearchParams(location.search).get('id');
const details = i => show(h('h1', null, i.active ? 'Change your bank details' : 'Sign your bank details'), h('p', null, `${i.team} will pay ${i.payee} into this account. Your passkey signs exactly what you type, so nobody can alter it on the way.`),
  i.waiting && h('p.note', null, 'You already have details waiting for a phone check. Signing again replaces them.'),
  form('Sign with passkey', [field('Account holder', { name: 'holder', maxLength: 120 }), field('Bank name', { name: 'bank', maxLength: 120 }), field('Country', { name: 'country', maxLength: 60 }), field('Account number or IBAN', { name: 'account', maxLength: 40, spellcheck: false }), field('Routing, IFSC or SWIFT code', { name: 'routing', maxLength: 40, spellcheck: false })], async d => {
    const r = await useKey('p.sign', { id, details: d });
    show(h('h1', null, 'Wait for the call'), h('p', null, `${r.team} will ring you on a number they already have. When they ask, read them these words:`), h('p.three', null, r.words), h('p.note', null, 'Only say them on that call. Do not email, text or screenshot them. If you did not expect this, tell them so.'), h('p', null, 'Keep this page open until you have spoken. Closed it? Sign again from ', h('a', { href: '/p?id=' + id }, 'your page'), ' to get new words.'));
  }));
async function start() {
  const i = await api('p.info', id ? { id } : { token: tok });
  if (!i.enrol) return details(i);
  show(h('h1', null, `${i.team} wants to pay you safely`), h('p', null, `This sets up a passkey for ${i.payee}. From then on, only this device can change where your money goes.`), h('ol.steps', null, h('li', null, 'Make a passkey with your fingerprint, face or PIN.'), h('li', null, 'Type your bank details and sign them.'), h('li', null, `Read three words aloud when ${i.team} calls you.`)), h('p.hint', null, 'It is free for you, and there is no account to create. Did you expect this link? If not, ring the company before going on.'),
    form('Create my passkey', [], async () => { id = (await makeKey('p.key', { token: tok })).id; history.replaceState(null, '', '/p?id=' + id); details(i); }));
}
notice(); start().catch(e => show(h('h1', null, 'This link does not work'), h('p', null, e.message)));
