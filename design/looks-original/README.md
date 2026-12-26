# The original looks

The parts of the eight looks (Fjell, Mose, Fjord, Sommereng, Berg, Lett bris, Snø, Sand) that a newer version has replaced, kept as they were, so that they can be studied or brought back. Nothing here is loaded by the app.

**The whole app as it was:** the last build with everything original is **build 263** (0.99.23), commit `08489c6`. GitHub keeps it for good: open the commit in the repository and choose «Browse files», then Code → Download ZIP. That copy still works in a browser.

| Part | Last used in | Where |
|---|---|---|
| The sounds in full screen | build 263 | `sound.js`, the whole of `SkinSound` |
| The full-screen picture | build 263 | below |
| The patterns behind the pages | build 264 | `patterns.js`, the recipes, and what writes them into the styles |
| Bevegelse, the patterns in motion | build 264 | `movement.js` and `movement.css` |

## Bringing back one look's old background

Each look's background is a part of its own, so one can go back to the old one while the others keep the new. `bring-back.js` does it:

```
node design/looks-original/bring-back.js berg --to /tmp/index.html   (a copy, to look at first)
node design/looks-original/bring-back.js berg                        (index.html itself)
```

It takes the look's newer drawing out of the script, writes its old pattern back into the styles, adds the old movement (once, used only by looks that have no newer drawing) and renews the script's hash. Then, as for every change: a new build number in `index.html` and `sw.js`, the tests, and a line in the notes. The movement brings all eight looks' code with it, 33 KB; if a look is to keep its old background for good, take out the parts it does not use.

Tried with each of the eight looks when build 265 was made: the still page came back as in build 264, point for point, in light and dark mode, the old movement ran, and the other looks kept their newer drawings. A smoke test (`bakgrunner 0.99.25`) does the same with Berg on a copy each time it runs, so the way stays open as the app changes.

## The full-screen picture

Until build 263 the full-screen view had no picture of its own: it showed the look's background pattern alone, with stronger contrast, and the moving layer on top.

```css
body.skinview::before{content:'';position:fixed;inset:0;z-index:-2;pointer-events:none;background-image:inherit;background-size:inherit;background-position:inherit;background-repeat:inherit;filter:contrast(2.6)}
body.skinview[data-skin="sand"]::before{background-color:inherit;filter:contrast(3)}
body.skinview #pfx{--a:.3!important}
body.skinview[data-skin="fjell"] #pfx{--a:.45!important}
.slight.skinv{background:transparent!important}
.slight.skinv .sl-note{color:rgba(0,0,0,.55)}
.slight.skinv.dk .sl-note{color:rgba(255,255,255,.75)}
.slight.skinv.dk .sl-track{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.2)}
.slight.skinv.dk .sl-track span{color:rgba(255,255,255,.75)}
```

The motion ran in the view whether Bevegelse was on or not (`moving()` in the pattern's code):

```js
if (skinView) return patternShows();   // full screen moves even with Bevegelse off
```

Sand had more glints there than on the pages (`glints('sand')`):

```js
const n = kind === 'sand' && skinView ? 70 : cfg.n;   // Sand gets more glints in full screen,
if (kind === 'sand' && skinView){   // larger and longer-lived, and in light mode gold, since cream ones vanish on the light sand
  cfg.life = [1000, 2000]; cfg.shape = () => star(rnd(1.6, 2.8));
  if (!dark) cfg.col = '#B8923A';
}
```
