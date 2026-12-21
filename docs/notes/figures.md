# Figures and photos

Every picture file the app shows, where it appears, and how it was made. Every image file under `guides/` and `knots/` has one row in the tables below, and the smoke test checks this (test `figurliste`): a new file without a row, or a row naming a file that is gone, fails it. A new figure or photo gets its row in its own build. Figures drawn by the code are listed at the end; the test does not check those.

Kept since 21 Dec 2026 (started at build 238). Facts come from the code, `docs/notes/`, the project notes' change log and Archive, `knots/LICENSE.md`, and Svein Atle's own records. «Unknown, ask Svein Atle» means the notes do not say; it is never guessed. Not listed: icons, and the live views (the compass and the sky views in Kompass).

Columns: **Shown in** = guide › section, Norwegian / English. **Made** = how and by whom. **Checked against** = what the drawing itself was checked against; where only the guide text was checked, that is said. **Nattlys** = follows dark mode and Rødt and Grønt nattlys (SVGs through the `--sb-*` or `--knot-*` colour variables; photos through a tint or filter). **Credit** = a credit shown in the app next to the picture.

## Drawings in guides/

| File | Shown in | Shows | Made | Checked against | Build | Nattlys | Credit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| compass-parts.svg | Kart og kompass › Kompasset / Map and compass › The compass | A baseplate compass, parts numbered 1–5 with a legend list | Own drawing, drawn in code (SVG) | Drawing: not recorded. Guide text checked in build 186 (0.69.16) | 38 | Yes | No |
| compass-steps.svg | Kart og kompass › Ta ut kursen / Map and compass › Taking a bearing | Taking a bearing in three steps | Own drawing, drawn in code (SVG) | Drawing: not recorded. Guide text checked in build 186 (0.69.16) | 38 | Yes | No |
| pack-zones.svg | Pakk sekken › Slik pakker du / Packing your backpack › How to pack | The backpack's packing zones | Own drawing, drawn in code (SVG) | Drawing: not recorded. Guide text checked in build 187 (0.69.17), practical tips and Svein Atle's experience | 37 | Yes | No |
| firesteel.svg | Bål › Tennstål / Campfire › Fire steel | Striking a fire steel towards the tinder | Own drawing, drawn in code (SVG) | Drawing: not recorded. Guide text checked in build 186 (0.69.16) | 37 | Yes | No |
| edge-repair.svg | Reparasjoner på tur › Lapp på stoff / Repairs on the trip › Patching fabric | A tear at an edge, before and after the patch | Own drawing, drawn in code (SVG) | Not recorded; Svein Atle does not remember (21 Dec 2026) | 37 | Yes | No |
| sideleie.svg | Førstehjelp › Svarer ikke / First aid › Not responding | The recovery position in three panels seen from above | Own drawing, drawn in code (SVG); a first version, to be redrawn (Phase 2) | Helsenorge, «Førstehjelp ved bevisstløshet»; NRR 2026 | 210 (0.82.1) | Yes | No |
| ice-danger.svg | Is og elv › Farlige steder / Ice and rivers › Dangerous places | A frozen lake seen from above, the six dangerous places ringed and numbered, with a list | Own drawing, drawn in code (SVG) | NVE, Isskolen (varsom.no/is/isskolen), opened 21 Dec 2026; the source has no drawing | 239 (0.98.0) | Yes | No |
| river-crossing.svg | Is og elv › Velg stedet og vad / Ice and rivers › Choose the place and wade | A river seen from above running into a lake: the wide, shallow place to cross at an angle upstream, the outside of the bend, the narrow and deep stretch, with a list | Own drawing, drawn in code (SVG) | Metsähallitus, «Crossing watercourses» (luontoon.fi), opened 21 Dec 2026; the source has no drawing of this | 239 (0.98.0) | Yes | No |
| avalanche-terrain.svg | Topptur og skred › Terreng / Ski touring and avalanches › Terrain | Avalanche terrain from the side: a ridge with a cornice and a skier well back, a slope steeper than 30° (marked «>30°»), the runout zone far out on the flat ground, a stream bed as a terrain trap, with a list | Own drawing, drawn in code (SVG) | Varsom, Skredterreng, and Varsom skredkort, opened 21 Dec 2026; Varsom's own illustrations not copied. No measured runout, since neither source says how the three times is measured | 240 (0.99.0) | Yes | No |
| snow-trench.svg | Kantgrop › Slik bygger du den / Snow trench shelter › How to build it | A snow trench in two cuts: along it (roof blocks under loose snow, the front closed above a low entrance, the cold trap with steps up to the sleeping platform, the pole in the air vent, a marker pole outside) and across it (sloping walls and a flat floor like an A), with a list | Own drawing, drawn in code (SVG) | The guide text as checked against NIH in build 181 (Høyem 2025; Augestad, Høyem & Beames 2020); nothing beyond the text | 241 (0.99.1) | Yes | No |
| stove-board.svg | Brennerplate / Stove board (top of the page) | The stove board and its parts, numbered with a legend list | Own drawing, drawn in code (SVG), of Svein Atle's own design, from Svein Atle's own notes (13 Oct 2026) | Svein Atle's design and experience | An early chat version from 13 Oct 2026, before build numbers | Yes | No |
| stove-board-strap.svg | Brennerplate / Stove board (second figure) | How the strap holds the bottle, seen from the end of the bottle | Own drawing, drawn in code (SVG), of Svein Atle's own design, from Svein Atle's own notes (13 Oct 2026) | Svein Atle's design and experience | An early chat version from 13 Oct 2026, before build numbers | Yes | No |
| sky-north.svg | Retning om natta › Nord etter Polarstjernen / Directions at night › North by the North Star; Nattehimmelen › Nordlige himmel / The night sky › Northern sky | The Big Dipper pointing to Polaris, the Little Dipper, Cassiopeia, the Andromeda Galaxy | Own drawing, computed from J2000 star positions (stereographic projection, dot size from magnitude) | Catalogue star positions | 62 (0.14.0) | Yes | No |
| sky-south.svg | Retning om natta › Sør etter Sørkorset / Directions at night › South by the Southern Cross | The Southern Cross and the Pointers, the lines meeting at the south celestial pole | Own drawing, computed from J2000 star positions | Catalogue star positions | 62 (0.14.0) | Yes | No |
| sky-orion.svg | Retning om natta › Øst og vest etter Orions belte / Directions at night › East and west by Orion's Belt; Nattehimmelen › Klare stjerner / The night sky › Bright stars | Orion, with the belt line to Sirius one way and to Aldebaran and the Pleiades the other | Own drawing, computed from J2000 star positions | Catalogue star positions | 62 (0.14.0) | Yes | No |
| track-deer.svg | Dyrespor › Elg, rein og rådyr / Animal tracks › Moose, reindeer and roe deer | Moose, reindeer and roe deer prints at the same scale | Own drawing, drawn in code (SVG), 1 unit = 1 mm | Proportions checked by Svein Atle against Rovdata's and other illustrations (reference only); sizes from Landa 1999, Jensvoll 2022, Aronson 2024 (build 172) | 43 (0.8.0) | Yes | No |
| track-hare.svg | Dyrespor › Hare og ekorn / Animal tracks › Hare and squirrel | Hare front and hind foot, and the bounding pattern | As track-deer.svg | As track-deer.svg | 43 (0.8.0) | Yes | No |
| track-squirrel.svg | Dyrespor › Hare og ekorn / Animal tracks › Hare and squirrel | Squirrel prints | As track-deer.svg | As track-deer.svg | 43 (0.8.0) | Yes | No |
| track-foxdog.svg | Dyrespor › Rev og hund / Animal tracks › Fox and dog | A typical fox print and one example of a dog print | As track-deer.svg | As track-deer.svg; the caption «ett eksempel» from build 173 | 43 (0.8.0) | Yes | No |
| track-wolf.svg | Dyrespor › Ulv / Animal tracks › Wolf | Wolf front and hind foot | As track-deer.svg | As track-deer.svg | 43 (0.8.0) | Yes | No |
| track-lynx.svg | Dyrespor › Gaupe / Animal tracks › Lynx | Lynx front and hind foot | As track-deer.svg | As track-deer.svg | 43 (0.8.0) | Yes | No |
| track-wolverine.svg | Dyrespor › Jerv / Animal tracks › Wolverine | Wolverine front and hind foot | As track-deer.svg | As track-deer.svg | 43 (0.8.0) | Yes | No |
| track-bear.svg | Dyrespor › Brunbjørn / Animal tracks › Brown bear | Brown bear front and hind foot | As track-deer.svg | As track-deer.svg | 43 (0.8.0) | Yes | No |
| track-otter.svg | Dyrespor › Oter / Animal tracks › Otter | Otter hind foot | As track-deer.svg | As track-deer.svg | 43 (0.8.0) | Yes | No |
| track-grouse.svg | Dyrespor › Rype / Animal tracks › Ptarmigan | Ptarmigan print | As track-deer.svg | As track-deer.svg | 43 (0.8.0) | Yes | No |

## Photos and pictures in guides/

| File | Shown in | Shows | Made | Checked against | Build | Nattlys | Credit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| milkyway-hjerkinn.webp | Melkeveien › Mønstre å se etter / The Milky Way › Patterns to look for | The Milky Way from Hjerkinn, Dovre, facing south, with names laid over it by the code | Own photo, Svein Atle, Hjerkinn, Dovre, 26 Sep 2025; rights: all rights reserved (README) | Label places confirmed by Svein Atle's fit of the photo to the stars (build 97) | 95 | Yes (red or green tint) | Place and date in the caption; covered by Bildene in Innstillinger (no name) |
| milkyway-eso-band.webp | Melkeveien › Hele båndet / The Milky Way › The whole band | The whole Milky Way as a panorama, with names laid over it by the code | ESO, «The Milky Way panorama» (eso0932a), S. Brunier, CC BY 4.0; cut from ESO's 4K TIFF to the band | Projection checked against Svein Atle's check values | 98 (0.27.1) | Yes (red or green tint) | Yes, «Bilde: ESO/S. Brunier (CC BY 4.0)» with the changes |
| milkyway-eso-panorama.webp | Melkeveien nå (the sky view in Kompass) | The same ESO panorama, laid onto the sky | ESO, «The Milky Way panorama» (eso0932a), S. Brunier, CC BY 4.0 | As milkyway-eso-band.webp | 96 (0.26.1) | Yes (red or green tint) | Yes, the ESO credit with the changes |

## Knots in knots/

Sources, authors, licences and changes for the outside pictures are in `knots/LICENSE.md`; the credits show at the bottom of the Knuter and Fiske pages. Every knot picture is checked against the knot tied in real rope (`docs/notes/lists.md`; done before 0.10.0). Reference images from the web were used only to choose and draw the knots; none of them is in the app.

| File | Shown in | Shows | Made | Checked against | Build | Nattlys | Credit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| bowline.svg | Knuter › Pålestikk / Knots › Bowline | Bowline | Wikimedia Commons, Hella, CC BY-SA 2.5; cropped, colours set by the app | A knot tied in real rope by Svein Atle | An early chat version, mid-Oct 2026, before build numbers | Yes | Yes |
| taut-line.webp | Knuter › Teltstikk / Knots › Taut-line hitch | Taut-line hitch | Wikimedia Commons, Dontpanic, public domain; cropped, WebP | A knot tied in real rope by Svein Atle | An early chat version, mid-Oct 2026, before build numbers | Yes (filter) | Yes |
| clove-hitch.svg | Knuter › Dobbelt halvstikk / Knots › Clove hitch | Clove hitch | Wikimedia Commons, author not stated, CC BY-SA 3.0; cropped, colours set by the app | A knot tied in real rope by Svein Atle | An early chat version, mid-Oct 2026, before build numbers | Yes | Yes |
| sheet-bend.webp | Knuter › Flaggstikk / Knots › Sheet bend | Sheet bend | Wikimedia Commons, Markus Bärlocher, public domain; cropped, WebP | A knot tied in real rope by Svein Atle | An early chat version, mid-Oct 2026, before build numbers | Yes (filter) | Yes |
| prusik.webp | Knuter › Prusik / Knots › Prusik | Prusik | Wikimedia Commons, Agneta (de.wikipedia), CC BY-SA 3.0; cropped, lightened, WebP | A knot tied in real rope by Svein Atle | An early chat version, mid-Oct 2026, before build numbers | Yes (filter) | Yes |
| timber-hitch.webp | Knuter › Tømmerstikk / Knots › Timber hitch | Timber hitch | Wikimedia Commons, Pearson Scott Foresman, public domain; scaled, WebP | A knot tied in real rope by Svein Atle | An early chat version, mid-Oct 2026, before build numbers | Yes (filter) | Yes |
| figure-eight.svg | Knuter › Åttetallsknute / Knots › Figure-eight knot and loop | Figure-eight knot | Wikimedia Commons, Lucasbosch, CC BY-SA 3.0; colours set by the app | A knot tied in real rope by Svein Atle | An early chat version, mid-Oct 2026, before build numbers | Yes | Yes |
| figure-eight-loop.webp | Knuter › Åttetallsknute / Knots › Figure-eight knot and loop | Figure-eight loop on a karabiner | Wikimedia Commons, Markus Bärlocher, public domain; cropped, WebP | A knot tied in real rope by Svein Atle | An early chat version, mid-Oct 2026, before build numbers | Yes (filter) | Yes |
| improved-uni.svg | Fiske › Forbedret uniknute / Fishing › Improved uni knot | The finished improved uni knot | Own drawing, drawn in code (SVG) | A knot tied in real line by Svein Atle | By varde-v24 (Oct 2026), before build numbers | Yes | No (own drawing) |
| improved-uni-tie.svg | Fiske › Forbedret uniknute / Fishing › Improved uni knot | Tying the improved uni knot | Own drawing, drawn in code (SVG) | A knot tied in real line by Svein Atle | By varde-v24 (Oct 2026), before build numbers | Yes | No (own drawing) |
| palomar.webp | Fiske › Palomarknute / Fishing › Palomar knot | The finished Palomar knot | Wikimedia Commons, Vaughan Pratt, CC BY-SA 3.0; cropped from a sequence, WebP | A knot tied in real line by Svein Atle | By varde-v24 (Oct 2026), before build numbers | Yes (filter) | Yes |
| palomar-tie.webp | Fiske › Palomarknute / Fishing › Palomar knot | Tying the Palomar knot | Wikimedia Commons, Vaughan Pratt, CC BY-SA 3.0; cropped from a sequence, WebP | A knot tied in real line by Svein Atle | By varde-v24 (Oct 2026), before build numbers | Yes (filter) | Yes |

## Figures drawn by the code (not checked by the test)

| Where | Function | Shows | Checked against | Build |
| --- | --- | --- | --- | --- |
| Sol og UV › Filterkategorier / Sun and UV › Filter categories | `lensChart()` | Filter categories 0–4 against light conditions, with the light let through | DSB's uses and the EU standard's light figures (FOPH 2024) | 183 (0.69.13, rebuilt) |
| Melkeveien › Mønstre å se etter / The Milky Way › Patterns to look for | `mwPhotoBuild()` | Names and lines laid over the Hjerkinn photo (`MW_PH_LAB`) | Svein Atle's fit of the photo to the stars | 97 |
| Melkeveien › Hele båndet / The Milky Way › The whole band | `mwMapBuild()`, `mwMapDraw()` | Names, rings and lines laid over the ESO band, with zoom | Galactic coordinates; Svein Atle's check values | 96–98 |

Also by Svein Atle, outside this list: the landscape at the bottom of Innstillinger is drawn after his photo of Rondeslottet seen from Tron (Bildene says so; see «Landscape» in `look.md`).
