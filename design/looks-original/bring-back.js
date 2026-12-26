// Puts the old background of one or more looks back into the app, beside the newer ones of the other looks. Not part of the app.
//   node design/looks-original/bring-back.js berg              changes index.html
//   node design/looks-original/bring-back.js berg --to <file>  writes a changed copy instead, to try first
// For each look: its newer drawing is taken out of the script, so that the engine leaves the look alone, and its old pattern goes back
// into the styles (patterns.js). The old movement goes in once, for the looks that have no newer drawing (movement.js, movement.css);
// #pfx and .pfx-h belong to the newer backgrounds now, so the old layers are called #pfo and .pfo-h. README.md says what to do after.
'use strict';
const fs = require('fs'), path = require('path'), {execFileSync} = require('child_process');
const {css, LOOKS} = require('./patterns.js');
const ROOT = path.join(__dirname, '..', '..'), INDEX = path.join(ROOT, 'index.html'), old = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\bpfx\b/g, 'pfo').trimEnd() + '\n';
const stop = why => { console.error(why); process.exit(1); };
const args = process.argv.slice(2), i = args.indexOf('--to'), to = i < 0 ? INDEX : path.resolve(args.splice(i, 2)[1] || stop('--to needs a file name')), looks = args;
if (!looks.length || looks.some(k => !LOOKS.includes(k))) stop(`Name one or more of the looks: ${LOOKS.join(', ')}`);
let html = fs.readFileSync(INDEX, 'utf8');
// text that must be there exactly once: when the app has changed so much that it is not, nothing is written
const once = (s, a, b) => { const n = s.split(a).length - 1; if (n !== 1) stop(`Found ${n} times, not once: ${a.trim().slice(0, 90)}`); return s.replace(a, () => b); };

for (const k of looks){
  const at = html.indexOf(`\nQuiet.add('${k}', `); if (at < 0) stop(`${k} has no newer drawing in index.html: it is brought back already`);
  html = html.slice(0, html.lastIndexOf('/* ---------- ', at)) + html.slice(html.indexOf('\n});\n', at) + 5).replace(/^\n+/, '');
}
const first = !html.includes('const pmOld = '), RULES = ':root body.night.night{--hd-btn:', END = "try { if (window.__vardeTest && typeof window.__vardeTest === 'object') window.__vardeTest.bg = bgSync; } catch(e){}\n";
html = once(html, RULES, css(looks) + (first ? old('movement.css') : '') + RULES);
if (first){
  let js = old('movement.js');
  js = once(js, 'pmSyncFn = (function(){', 'const pmOld = (function(){');
  js = once(js, "  if (skinView) return false;", "  if (skinView || Quiet.has(document.body.getAttribute('data-skin'))) return false;");
  html = once(html, END, js + '{ const now = bgSync; bgSync = Object.assign(() => { now(); pmOld(); }, now); }   // the old movement follows the app in the same way\n' + END);
}
fs.writeFileSync(to, html);
process.stdout.write(execFileSync(process.execPath, [path.join(ROOT, 'tools', 'csp-hash.js'), '--write', to]));
console.log(`${looks.join(', ')}: the old background is back in ${path.relative(process.cwd(), to) || to}`);
