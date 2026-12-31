// Varde: the build number must go up when the app changes, or phones that have it installed never fetch the change
// (rule 1 in CLAUDE.md). Compares the files here with a commit, in the smoke job with what `main` holds now.
// Not part of the app.
//   node tools/build-up.js <commit>   exit code 1 if a file the app uses has changed and APP_BUILD is not higher there
const fs = require('fs'), path = require('path'), {execFileSync} = require('child_process');
const ROOT = path.join(__dirname, '..'), ref = process.argv[2];
if (!ref){ console.error('Say which commit to compare with, for example: node tools/build-up.js origin/main'); process.exit(1); }
const git = (...a) => execFileSync('git', a, {cwd:ROOT, encoding:'utf8', maxBuffer:64 * 1024 * 1024});
const here = f => fs.readFileSync(path.join(ROOT, f), 'utf8'), there = f => git('show', `${ref}:${f}`);
const build = html => { const m = html.match(/const APP_BUILD\s*=\s*(\d+)/); if (!m) throw new Error('no APP_BUILD in index.html'); return +m[1]; };
// every file the app holds for offline use, before and after the change
const assets = sw => { const m = sw.match(/const ASSETS\s*=\s*\[([\s\S]*?)\]/); if (!m) throw new Error('no ASSETS in sw.js'); return [...m[1].matchAll(/'\.\/([^']+)'/g)].map(x => x[1]); };
const files = [...new Set(['index.html', 'sw.js', ...assets(here('sw.js')), ...assets(there('sw.js'))])];
const changed = git('diff', '--name-only', ref, '--', ...files).split('\n').filter(Boolean);
const now = build(here('index.html')), was = build(there('index.html'));
if (!changed.length) console.log(`The app itself has not changed (build ${now}).`);
else if (now > was) console.log(`Build ${was} -> ${now}.`);
else { console.error(`The app has changed (${changed.join(', ')}), but the build number has not gone up: it is ${now}, and was ${was}.\nRaise APP_BUILD in index.html and CACHE in sw.js together.`); process.exit(1); }
