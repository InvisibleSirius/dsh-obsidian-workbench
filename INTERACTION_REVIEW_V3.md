# Interaction Architecture V3 — Review

## Verdict

**PASS for the isolated development target.** The workspace reflows the conversation/composer around the docked document without overlay, pointer-event penetration, opacity hiding, transform displacement, or arbitrary z-index competition.

Target used for all live checks:

- `DSH_HOME=$HOME/.dsh-obsidian-dev`
- profile `obsidian-dev`, `http://127.0.0.1:3180/`
- fixture Vault `fixtures/vault-editor`
- production `http://127.0.0.1:3080` was not modified, stopped, or restarted

## Gate and commit trail

The canonical V3 chain starts at `d7e4426` and keeps each gate in its own commit:

1. `12c31be` — `fix(layout-v3): reflow conversation and composer around docked workspace`
2. `1036905` — `feat(ai-interaction-v3): separate visible intent from structured edit context`
3. `212a4ad` — `feat(interaction-v3): establish layer tokens and bounded floating surfaces`
4. `41bea51` — `feat(interaction-v3): add motion tokens and reduced-motion support`
5. `4b3ad71` — `test(interaction-v3): validate visual matrix across viewport sizes`

The active header/selection follow-up branch also contains `1778287` and `ee9d35c`; the latter hardens the envelope with a request id, document-local status/disclosure, cancellable hidden context, and hidden context chips. `c81d338` adds deliberate same-text reselection recovery and fixture-readiness polling to the geometry test.

## Acceptance evidence

- **Gate 1 layout:** `recovery/interaction-v3/gate1-layout/` screenshots and geometry evidence. The browser matrix covers 1280×800, 1440×900, 1680×950, and 1920×1080; left open/closed; document widths 560/680/760; 阅读/编辑/分屏; and composer 0/8/16 lines. Latest run passed with no composer/document or conversation/document intersection and no horizontal overflow.
- **Gate 2 AI interaction:** `recovery/interaction-v3/gate2-ai-request/gate2.json` and `recovery/gate4-evidence/gate4.json`. The visible composer/history contains only natural-language intent; path, selection, expected hash, and tool constraints travel through the session Context Bus envelope. Proposal creation remains review-only; accept retains hash recheck, unique old-text matching, and atomic save semantics.
- **Gate 3 layers:** `recovery/interaction-v3/gate3-layers/gate3.json`. Layer tokens are dock 20, sticky 30, selection 40, popover 50, modal 60, toast 70. Toolbar and More surfaces remain inside the document body bounds; Esc and outside click dismiss them.
- **Gate 4 motion:** `recovery/interaction-v3/gate4-motion/gate4.json`. Motion tokens are 80/120/200/240ms with the standard easing; reduced motion disables transitions/animations and smooth scrolling.
- **Gate 5 visual:** `recovery/interaction-v3/gate5-visual/gate5.json` and 16 screenshots. The latest live matrix is **28/28 PASS** across all four viewports, including toolbar, More, Focus, and Proposal states.

## Regression results

- `npm run typecheck` — PASS
- `npm run lint` — PASS (46 files)
- `npm run build` — PASS
- `node --test --test-timeout=30000 test/*.test.mjs` — **115 PASS, 0 FAIL, 2 skipped** (browser-only tests disabled in the non-E2E run)
- Geometry browser matrix with `OBW_GEOMETRY_E2E=1` — PASS
- Gate 5 real-browser matrix — **28/28 PASS**

## Remaining operational note

The real-model runner confirmed the natural-language composer, hidden technical context, real `obsidian_propose_edit`, proposal display, and rejection path in the latest isolated run; a later second-round retry was interrupted by a Chrome CDP timeout rather than an application assertion. The archived canonical Gate 4 evidence remains the complete 31/31 run.
