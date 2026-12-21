// Lists the tests that failed first and passed on the retry (Playwright marks them «flaky») in the GitHub job summary,
// so a green smoke run with flaky tests says so. Reads the JSON report the smoke run writes in CI. Not part of the app.
const fs = require('fs');
const file = process.argv[2] || 'smoke-results.json';
let report;
try { report = JSON.parse(fs.readFileSync(file, 'utf8')); } catch(e){ console.log(`No report at ${file}: nothing to list.`); process.exit(0); }
const flaky = [], failed = [];
(function walk(suite, path){
  for (const spec of suite.specs || []) for (const t of spec.tests || []){
    const name = [...path, spec.title].filter(Boolean).join(' › ') + ` (line ${spec.line})`;
    if (t.status === 'flaky') flaky.push(name); else if (t.status === 'unexpected') failed.push(name);
  }
  for (const s of suite.suites || []) walk(s, [...path, s.title]);
})({suites: report.suites || []}, []);
const st = report.stats || {};
const lines = [`### Smoke: ${st.expected || 0} passed, ${flaky.length} flaky, ${failed.length} failed`];
if (flaky.length) lines.push('', 'Passed only on the retry:', ...flaky.map(n => `- ${n}`));
if (failed.length) lines.push('', 'Failed:', ...failed.map(n => `- ${n}`));
const out = lines.join('\n') + '\n';
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, out);
console.log(out);
if (flaky.length) console.log(`::warning::${flaky.length} test(s) passed only on the retry; see the job summary`);
