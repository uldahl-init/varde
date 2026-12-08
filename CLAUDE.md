# Varde – project notes for Claude Code

Varde (working name, may change) is an offline web app (PWA) for planning and packing outdoor trips: day hikes and shorter multi-day hikes with tent or under the open sky. Owner: Svein Atle. Published with GitHub Pages by a GitHub Actions workflow, only after the smoke test passes on `main`.

**This file holds rules only, and stays under 30 KB** (the smoke test fails above that). It is loaded into every session, so every line costs. How features work and why, build by build, is in `docs/notes/` (index: `docs/notes/README.md`): open only the file a task needs, or `grep -rn "## <title>" docs/notes`. A «see …» below names a section there. A new build's notes go in `docs/notes/`; it adds at most one line here, and only for a rule that every later build must follow.

## Files
- `index.html` – the whole app (HTML, CSS and JavaScript in one file, about 1 MB: never read it whole, search it). No build step, no external dependencies apart from Google Fonts.
- `sw.js` – service worker for offline use; `CACHE` carries the build number (`varde-b139`), `ASSETS` lists every file the app needs offline.
- `manifest.webmanifest`, `icon-*.png`, `apple-touch-icon.png`, `icon.svg` – built by `tools/make-icons.js` from `design/icons/` (see «App icon»).
- `guides/` – drawings and photos for the guides; the ESO Milky Way pictures are CC BY 4.0 and need their credit next to them (see «Files and assets in full»).
- `tests/` – the smoke test (`smoke.spec.js`, about 480 KB: search it); `tools/csp-hash.js` – the CSP hash; `docs/notes/` – the detailed notes; `README.md` – short user guide (Norwegian). None of these are part of the app.

## Standing rules
1. Every change to `index.html` raises the build number: `APP_BUILD` in `index.html` and `CACHE` in `sw.js` together, in the same commit, so installed apps fetch the update. The visible version `APP_VERSION` follows 0.x.y and changes only when a version is released to testers: middle number for new features, last number for fixes only. 1.0.0 is the first version outside testing, with the final name. Shown as «Versjon 0.1.0 (bygg 32)».
2. Never change the storage `KEY` (`outdoor-lists-v1`), not even if the app is renamed: it would wipe people's lists. Template changes only affect newly created lists.
3. Keep Norwegian and English in step: every text and template line exists in both. All Norwegian text in the app is Bokmål; Nynorsk sources may be used, never their wording.
4. No brand names or organisation symbols in the app or the lists, except the user's deliberate choices: Jervenduk, DNT key / Hyttetur (DNT), varsom.no, yr.no, inatur.no; link exceptions for guides: norgeskart.no, artsdatabanken.no, helsenorge.no, felleskatalogen.no, nrr.org.
5. Field-friendly design: comfortable tap targets, no gestures that need precision, undo for destructive actions. Must keep working offline.
6. Keep the app a single self-contained `index.html`. Check the JavaScript before committing (extract the `<script>` and run `node --check`).
7. Every change reaches `main` through a pull request (the ruleset requires one and a passing `smoke`), with a short, clear message. Commit summaries under 50 characters; details in the extended description.
8. Anything new that stores personal data goes into the backup (`bkData`, `bkRestore`, and `personalSig` if people would miss it), and restore adds without overwriting.

## Design and behaviour rules
Every page, feature and text follows these; when a rule changes, change it here too.
- **Two modes:** Utemodus off is the workspace where everything is set up; Utemodus on is for outdoors (bigger targets, editing locked, Lås listen on, screen kept on, strict tap filter, the Utemodus sign and Regnlås in the header, the light row: Rødt nattlys, Grønt nattlys, Bål). Each mode stays true to itself. Switching morphs the Utemodus button and the header (the gear into the Utemodus sign); both keep exactly the same size in both modes and through the morph.
- **Headings, three levels:** (1) page section `h2.sec-lbl` in `section.pg-sec`, with the thin line between sections (`.first` has none); (2) group `.grp`; (3) field label, the small grey label right above one field or one row of choices. Fold headers keep their own look.
- **Back:** a back button names the page it and the phone's back lead to, never a fixed tab name; draw it with `backBtn()`, and give a new kind of view a name in `pageTitle()` (see «Back buttons in full»). Nødmodus keeps «‹ Nødmodus». Back returns to the same spot on the page; a new tab starts at the top, and tapping the tab you are on goes to its main view, or scrolls to the top there (navigation only).
- **Navigation:** new screens and sheets use `go()` or `openSheet()` so the Android back keeps working (History API: `go`, `goBack`, `popstate`); sheets followed by navigation leave no history entry (`go()` reuses a closed sheet's entry). The app reopens the last page (`state.lastNav`); a fresh start opens Pakkliste (see «Start state and the Utemodus page»).
- **Nothing is moved or deleted unless the user clearly chooses it.** Every copy leaves the original where it is; copies start unticked.
- **Deleting:** a list, a category or a note asks first and can be undone with Angre; so do Start på nytt and Fjern avkrysninger. A single row, a link or a weight item goes at once, with Angre only.
- **Pakkliste's top:** the header is the way to Dine lister («Dine lister ›» with Utemodus off, «Pakkliste» with it on); the list's name stands in its box under the Utemodus button, the same box in both modes (with Utemodus on, a tap on it folds the list; share at its edge). Trip types come after the list's own categories, at the same level, told apart by the accent colour and the «turtype» mark; an own list added as a trip type folds as one group under its heading.
- **Main things and headings:** a thing with sub-items is a thing you tick (it counts, and ticks itself when everything under it is ticked) unless its «Overskrift» switch makes it a heading (`i.head`); the standard list's headings are headings. Sub-items are always indented under their group.
- **Rediger: the grip moves, the pencil edits, the add line adds.** A row is grip, tickbox, name and pencil; a category heading is grip, name and pencil; the pencils open «Endre tingen» / «Endre kategorien», both with «Flytt eller kopier …»; no other buttons on rows or under headings. Rekkefølge stays beside Ferdig.
- **Bags inside bags:** a bag is a row with its count that opens its own page; a category can go inside another, and that one can hold one more (`BAG_MAX` 2). A copy of a bag is a new bag, never a link. In Rediger a bag is one row with its count and ›, edited on its own page (`edit:<list id>/<bag id>`). **No noun on screen:** the user names each part; texts say «Ligger i …», «… og alt i den». Internally it stays «bag».
- **Flytt eller kopier:** one action on both pencils, one sheet with a Flytt / Kopier switch, this list first, then the other lists; a list's name gives a category of its own there, a category puts it inside. A single thing never becomes a bag.
- **Loose things:** every own list has a place for things without a category, first, with no heading and no fold. No automatic «Ting» category.
- **Message families:** each kind of message has its own icon and edge colour; the icon carries the meaning, the colour repeats it (never colour alone). Lagret: check mark, `--lit` with the accent. Lås: a lock, `--lichen`. Angre: the running light round Angre only. Plain information: no icon, no light. A message without Angre stands centred under the header; with Angre, Angre stands there and the message under it; no message ends with a full stop. A new family only when a meaning recurs.
- **Lagret confirms, Angre takes back:** «Lagret ✓» after every save of typed text, never with Angre; Angre is for edits you may want back (deleting, moving, copying, adding many, Rekkefølge, Start på nytt, Fjern avkrysninger, «Endringene er forkastet»).
- **A typing sheet has no ✕:** only Avbryt and Lagre; sheets without typing keep the ✕, which only closes.
- **One meaning per style** (see «Pinned notes move …»). The running light means «waiting for you, or happening now», one at a time, never in Utemodus or Nødmodus; every tab title breathes once on arrival; while Angre shows, the others wait.
- **Texts:** every string in Bokmål and English, written for a wide audience. Recurring words, always in this form: sola (not solen), månen, Utemodus, Regnlås, Nattlys (Rødt/Grønt nattlys), Nødmodus, Angre, Pakkliste, Dine lister, Turtype, Innstillinger.
- **Start på nytt** resets every fold, choice and view to its default.
- **Morph:** a thing that changes state or form in place morphs instead of jumping: about half a second, the same size before, during and after, taps taken at once, off with reduced motion, not on a fresh start or Start på nytt, never in Nødmodus, and nothing that moves rows under a finger in Utemodus; new pages, sheets and messages don't morph (`flipRows()`, `rowsMorph()`, `modeSlide()`, see «Morphing»).

## Folding
A fold is for what you don't need every time, so every fold starts closed; what must be seen every time is not a fold.
- One marker: the chevron on the right, down when closed and up when open.
- Content folds remember how you left them until a fresh start or Start på nytt: Pakkliste's categories (`setOpen`, Åpne alle / Lukk alle), the Utemodus list row, trip-type groups (`state.tgOpen`), Guider's groups (`state.gOpen`), and every `<details>` on a page (`state.fo` via `foldsApply()` and the `toggle` listener; only open ones are stored, through `persist()`). `foldStart()` empties them all.
- A tool panel (Turtype, `modesOpen`) closes when you leave the page and never opens with Åpne alle.
- A link, a search hit, Back (the afterglow) and the hemisphere still open their section.
- Kept apart: Dine lister (one card open at a time, all closed on arrival), sheets, bag pages and Rediger (always open, no chevron). Each compass mode ends with an «Om …» section of closed folds.
- Every new fold follows this; every new foldable section on Pakkliste follows Åpne alle / Lukk alle (apart from Turtype).

## Links
- **Inside the app, the word is the link:** a marker on words already in the sentence: `[[g:<guide>|words]]`, `[[g:<guide>#<section>|words]]`, `[[g:@compass|…]]` / `@stars` / `@mwsky` (`WL_PLACES`), `[[p:<tool>|words]]` for a calculator. `gLinks()` turns markers into `wordLink()` buttons; any renderer of such text passes it through `gLinks()`, and `gsPlain()` gives search the plain words. Never add a «Les mer om …» sentence or lead-in just to hold a link; where no word fits, a short standalone link. Converting a button leaves the text as short or shorter. One link per target per section, at the first mention; at most two or three in a paragraph.
- **Style by mode:** Utemodus off: the word in its guide group's colour (`--gc`) with a ›; on: the same link framed, with the group's icon (`GROUP_ICONS`). Class `.wlink` (`.wl` is the web-link row). A new kind of in-app link joins `GLOW_SEL` and calls `glowMark(b)` before `go()`.
- **Stays a button:** Nødmodus and everything in Nødsituasjon, the guide chips on the packing list (`link-btn`), the rows on Guider, and the other listed exceptions (see «Links inside the app in full»).
- **Calculators in Planlegg:** every link is built with `planLink(tool, from)` (light outline, the calculator's icon in its colour, its name, `data-nav`); never a plain button. Standard list lines link through `PLAN_LINKS` (changing a linked line's Norwegian text changes its id: update the map); a line with a guide link gets no calculator link. Look for natural links: food, fuel, pack weight, water mixing and wind chill.
- **Web links in guides** (`[[web:<url>|<label>]]`, `webMarks()`) also offer «Legg til i Dine lenker» (`sugRow()`), locked in Regnlås; the link row itself is navigation.

## Regnlås and navigation
Anything that only changes what you see (changing page, back, opening bags and guides, folds, Turtype, the list button, links that leave the app) carries `data-nav` (`<summary>` counts automatically); in Regnlås it works in the 3-second navigation window (`NAV_MS`) and renews it. Anything that changes data never gets `data-nav`. Opening or closing the window must not redraw the page (`lockUi()` only). Click handlers never match `closest('[data-skin]')` without a class (use `.skin-btn[data-skin]`).

## Typing saves itself
Leaving a typing sheet or field any way but Avbryt keeps what was typed (Lagre, Enter, a tap outside, Escape, the phone's back, another tab, Utemodus, the app going to the background), with «Lagret ✓» and no Angre (`savedToast()`). Avbryt with a change shows «Endringene er forkastet» with Angre; nothing changed means no message; empty fields never save. Not covered: passwords, the share sheet, Søk, yes/no questions. A new typing sheet uses `askText(…, full)` + `settleTyped()` (or `askEdit()`), or its own `sheetOnDismiss` returning `{how:'auto', val}` and `panel.dataset.auto`.

## Sources, safety and health texts
Safety texts are checked against official or scientific sources (SNL, Miljødirektoratet, Forsvaret, Helsedirektoratet, NIH, Mattilsynet, Varsom/NVE and the like) and the owner's experience; never popular or commercial sites, retailers, gear makers or magazines. Sources are kept in the project notes, never shown in the app. Practical tips may rest on the owner's experience alone. A figure that cannot be traced to a source is removed or written without the number. Health texts give no doses, recommend no choice between medicines, name their official source and link out when unsure; guide subtitles never name unchecked sources. Credits to official institutions and image licence credits stay. Sources checked so far: see «Sources checked for safety and health texts».

## Security
- **Content-Security-Policy** in a `<meta>` tag at the top of `<head>`: scripts only from the app plus the inline script by its SHA-256 hash; images `'self' data:`; no media, objects or frames. Inline event handlers (`onclick="…"`) do not run: use listeners.
- **The hash must follow the script:** with a stale hash the app does not start at all. After editing the script run `node tools/csp-hash.js --write` (`npm run csp`); `node tools/csp-hash.js` only checks.
- **Imported data gets the app's own ids** from `uid()` (backups, share links, notes, Sekkvekt items), since ids are written into HTML attributes unescaped. Planner figures from a file pass through `bkPlanClean()`. Look-ups with imported keys use `own()`, never a plain `MODES[k]`. Any other stored or imported text goes through `esc()`.

## Structure of index.html
- `UI` holds all interface text in `en` and `no`, one object per language: check that a new key is not already in use (a guide called `winter` once overwrote the season label).
- `friluftsliv(L)` – the template list as `[Norwegian, English]` pairs; prefixes: `> ` sub-item, `* ` in the light day-hike view, `@key ` links to a bag list; headings carry `head`. `MODES` (trip types), `CAT_ICONS`, `SKINS` (eight), `GUIDE_GROUPS` (the guides in Guider's order).
- Data lives in `localStorage` under `KEY`; every write goes through `persist()` (`save()` = `bkTrack()` + `persist()`), never `localStorage.setItem(KEY, …)` directly. Unreadable data is kept under `KEY + '-rescue'` (see «Index.html structure in full»).
- `body` uses the classes `field`, `night`, `ngreen`, `locked`, `listlock`, `navopen`, `notlist` and the attribute `data-skin`: never reuse these names elsewhere. `main.wrap` holds the bottom spacing for the tab bar: after any layout change, check that every page ends above it.

## Smoke test
- GitHub Actions (`.github/workflows/smoke.yml`) runs it on every pull request and push to `main`; the job `smoke` is the required check, and a red test stops publishing (the previous version stays live). Static checks first (script syntax, `APP_BUILD` = `CACHE`, the `KEY`, every file in `ASSETS`, the CSP hash, the size of this file), then every tab, guide, calculator and feature in both languages at phone size. Any page error, console error or failed request fails it (only files in `OPTIONAL` may be missing).
- Locally: `npm ci`, `npx playwright install chromium`, then only the tests that touch the change (`npx playwright test -g "…"`); the full suite runs on GitHub. `CHROMIUM_PATH` uses a machine's own Chromium.
- New guides and calculators are read from the page and need no test changes; a guide's first section must be in `guideIndex()`. A new tab or kind of page needs a test. Each build adds its own describe block (list by build: «Smoke test: what it checks, by build»).
- Test habits from flaky runs: wait for a new sheet's first field to have focus (`toBeFocused()`) before filling; after closing a sheet with Avbryt, open the next link in a new tab (`openLink()`), since its `history.back()` lands late; tests that start the compass answer `requestPermission` with `'granted'` (the headless shell denies it). See «Lessons learned in full».

## Publishing
GitHub Pages source is GitHub Actions: `deploy` runs only for a push to `main` after `smoke` passed. The ruleset for `main` requires a pull request and `smoke`, blocks force pushes and has no bypass. Actions are pinned to full commit SHAs with the tag in a comment, never a bare tag; minimal `permissions` per job; checkout with `persist-credentials: false`. A new file the app needs must be in `ASSETS` in `sw.js`. Details: «Publishing in full».

## Workflow
- Planning happens in a Claude chat: the spec in the project notes, mockups for anything visual, and Svein Atle's approval before any code. The chat's Claude then builds and tests the change, pushes it as one commit to a branch named after the build (`build-134` …) and opens the pull request to `main`. Review pictures stay in the chat, never in the repository.
- Svein Atle asks Claude Code for a security review of the pull request («Security review of pull request #70»; read it through `gh api`, since `gh pr diff` is refused), merges when `smoke` is green, and checks the app on his phone. Claude reminds him of the review before each merge.
- **Closing a build** (in the build's own commit, or right after the merge for the Doc): (1) its notes as a new section in the right `docs/notes/` file, with a line in `docs/notes/README.md`; (2) its smoke tests in «Smoke test: what it checks, by build» (`docs/notes/testing.md`); (3) CLAUDE.md only for a new standing rule, at most one line; then in the project notes Doc, after the merge: (4) a Change log row; (5) «Current state» updated; (6) the spec moved from the main tab to the end of Archive («Built specs»), checked word for word, then removed from the main tab, which holds only specs still being planned or built.
- Claude Code is otherwise used for checks and small edits. When a task is finished and the tests pass: commit, push to its branch and always open a pull request to `main` without asking; never merge it. End the report with the pull request link.

## Name
"Varde" is a working name until 1.0. All texts take it from `APP_NAME` (`${APP_NAME}` in UI strings); never write the name directly. A rename means `APP_NAME`, `<title>`, `application-name`, `apple-mobile-web-app-title`, `manifest.webmanifest` and the README (optionally the `CACHE` prefix). Never change the storage `KEY`. Keep the repository name `varde`: the Pages address and share links contain `/varde/`.
