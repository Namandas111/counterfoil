import { build } from 'esbuild';
import fs from 'node:fs';
fs.rmSync('public', { recursive: true, force: true });
fs.cpSync('web', 'public', { recursive: true, filter: f => !/\.(js|tpl|html|css)$/.test(f) });
fs.writeFileSync('public/style.css', ['style', 'stage'].map(n => fs.readFileSync(`web/${n}.css`, 'utf8')).join(''));
const layout = fs.readFileSync('web/layout.tpl', 'utf8');
// each page file: title, description, script, body class, header links, then the page itself
for (const p of fs.readdirSync('web').filter(f => f.endsWith('.html'))) {
  const [title, desc, js, cls, nav, ...body] = fs.readFileSync('web/' + p, 'utf8').split('\n');
  const v = { title, desc, cls, nav, body: body.join('\n'), js: js && `<script type="module" src="/${js}.js"></script>` };
  fs.writeFileSync('public/' + p, layout.replace(/\{(\w+)\}/g, (_, k) => v[k]));
}
const f = 'node_modules/@fontsource-variable/schibsted-grotesk/files/';
for (const s of ['latin', 'latin-ext']) fs.copyFileSync(`${f}schibsted-grotesk-${s}-wght-normal.woff2`, `public/${s}.woff2`);
await build({ entryPoints: ['home', 'stick', 'app', 'p', 'verify'].map(n => `web/${n}.js`), outdir: 'public', bundle: true, splitting: true, format: 'esm', minify: true, target: 'es2022' });
