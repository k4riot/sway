# Tests

`node --test tests/*.test.mjs` runs Sway's UI logic under Node's built-in test runner (Node 22+, no install):

| File | Covers |
| --- | --- |
| `router.test.mjs` | Model ranking, quota and credit benches (escalation, persistence, reset) |
| `review.test.mjs` | The quality check's instant rules: sandbox claims, skipped installs, hidden tool errors, visual work nobody looked at |
| `autopilot.test.mjs` | The Autopilot cycle: interview, build, rounds, pause, retries, round limit, the final pass |
| `render.test.mjs` | Progress-bar output folding into one updating line |
| `private.test.mjs` | Private mode routing: uncensored models first, normal models as the fallback |

`stubs.mjs` provides just enough of a browser for the modules to load. How things look is checked separately in a
real browser: serve `ui/` (for example `python -m http.server` inside it) and open `index.html?mock=1`, which runs
the whole interface against a mock backend with sample data.

End to end: `tests/e2e/pi.e2e.mjs` runs the real pi agent over RPC (the way Sway drives it) against a scripted fake
model on localhost, with Sway's guard installed: replies, file writes and reads, and Block / Allow once / dismissed
guard questions. Install pi first (`npm i -g @earendil-works/pi-coding-agent`) or point `PI_BIN` at it.

Rust tests: `cargo test` in `src-tauri/`. CI runs both, plus a type-check of the pi extensions.
