# Orion Intelligence Interface: audit before the transformation

What was found in version 0.5.0 on 31 December 2026, before anything was changed. Each line rests on the code named beside it or on a test that was run.

**VERIFIED**: seen working in a test. **PARTIAL**: works, with a limit. **INFERRED**: read from the code, not run here. **PROPOSED**: does not exist yet. **BLOCKED**: needs something that is not available.

**Checks run first:** type check clean, 360 of 360 logic tests, 27 of 27 phone page tests. The Windows, Android and Linux desktop suites run on GitHub, not here.

| # | Area | Status | Finding |
|---|---|---|---|
| 1 | Architecture | VERIFIED | One React interface (`src/renderer`) in three shells: Electron, an Android WebView app, and the page at `/jarvis/`. They differ only in the bridge `window.jarvis` (`src/core/ipc.ts`) |
| 2 | Components | VERIFIED | `App.tsx` (home), `desk.tsx` (Holo Desk), `charts.tsx`, `panels.tsx`, `Settings.tsx`. State is one small store (`store.ts`) |
| 3 | Holo Desk | VERIFIED | Windows move, resize, minimise, fill the screen, close and restore. **Missing:** pin, collapse, collision handling, workspaces. Two windows can lie on each other and a window can be dragged under the controls |
| 4 | Android layout | PARTIAL | Fits five screen sizes. The home page is the desktop page in one column: system figures and the activity list follow below the controls |
| 5 | Voice recognition | VERIFIED / PARTIAL | On the device in the Android and Windows apps. On the web page it is the browser's own service, tested only with a stand-in |
| 6 | Speech output | PARTIAL | Android and browser voices, one queue, can be interrupted. No loudness is available from either, only the start of each word |
| 7 | AI providers | PARTIAL | Anthropic only (`src/main/ai.ts`), key kept outside the page, streaming, tools through the action engine. Tested against a stand-in. No limit on use |
| 8 | Commands | VERIFIED | Rules, offline (`intents.ts`, `desk/understand.ts`), then the AI. "Open engineering workspace", "Compare infrastructure costs" and "Show outstanding operational issues" are **not** understood |
| 9 | Visualisation | VERIFIED | Own SVG charts, tables, status lists and an architecture diagram. **Missing:** zoom, evidence, dependencies across companies |
| 10 | Realtime, WebSocket | PROPOSED | None. Readings are made on request over https. Events inside the app are pushed |
| 11 | Sign-in | VERIFIED (stand-in) | The Orion site's own Supabase sign-in. No second one exists, and none is needed |
| 12 | GitHub | VERIFIED | Public repositories without a key, 60 requests an hour. CozyWash, DAWG and Ocean Breeze are private and cannot be read |
| 13 | Cloudflare | PARTIAL | Only the publish result it reports to GitHub. Server figures are BLOCKED: they need a key |
| 14 | Supabase | PARTIAL | Orion's database, read as the signed-in person under its own access rules. The subsidiaries' databases are only asked whether they answer |
| 15 | Business data | BLOCKED | Members, sales, alerts, tasks and agents have a connection but no rows: Orion's database was empty and had no owner account when 0.5.0 was reported. No forecast, bank or invoice source exists |
| 16 | Memory | PARTIAL | The recent companies and the period, saved readings, window places. Orion's `corporate_memory` table exists and is not used by JARVIS |
| 17 | Animation | VERIFIED | three.js for the core, CSS for the rest. No second animation library |
| 18 | Performance | VERIFIED | 30 pictures a second in use, 1 when unused, on software drawing. three.js loads before the first screen. Drawing is capped at 30, with no adjustment to the device |

**The green logo.** The directive mentions an existing green logo. None is in this repository: the app icon is a *blue* gauge with a dotted ring and a solid centre, and the site's icon is a blue circle with a star. The new core repeats the icon's gauge, ring and centre, and the icon itself is recoloured to Orion's green. If you have a separate green logo, it still has to be supplied.

**No visual references** were attached either. The look follows the written palette and description.

## What this means for the work

- Extend, do not replace: one presenter, one action engine, one sign-in, one reader with a cache.
- The new parts are the look, the core and its states, navigation, workspaces, evidence, the portfolio view, access rules for AI and learner data, and measured drawing quality.
- Nothing may appear as a figure unless a source gave it. Blocked sources are named on the screen.

What was then built, measured and left open is in [REPORT.md](REPORT.md), section 9.
