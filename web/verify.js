import { $, h, api, notice } from './ui.js';
const out = $('#result'), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const say = (ok, t, d) => out.replaceChildren(h('div.result.' + (ok ? 'good' : 'bad'), null, h('h2', null, t), h('p', null, d)));
$('#file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return; out.textContent = 'Checking…';
  try {
    const j = JSON.parse(await f.text()); let prev = '0'.repeat(64);
    if (j.format !== 'counterfoil-ledger-1' || !Array.isArray(j.entries) || !j.entries.length) throw 0;
    for (const [i, x] of j.entries.entries()) {
      const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(prev + '\n' + x.body)));
      if (x.prev !== prev || x.hash !== hash || JSON.parse(x.body).seq !== i + 1) return say(false, `Entry ${i + 1} was changed`, 'It no longer matches its own fingerprint, so do not rely on anything from that entry on.');
      prev = hash;
    }
    const { known } = await api('verify', { team: j.team, seq: j.entries.length, hash: prev });
    known ? say(true, 'This file is genuine', `All ${j.entries.length} entries are intact and match the ledger we hold.`) : say(false, 'We do not recognise this file', 'The entries agree with each other, but our records do not hold this ledger. It may be forged, or the workspace was deleted.');
  } catch (x) { say(false, 'We could not read this file', x?.message && x.status ? x.message : 'Choose the .json evidence file that Counterfoil produced.'); }
});
notice();
