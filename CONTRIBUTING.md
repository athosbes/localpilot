# Contributing to LocalPilot

Thanks for taking a look. Issues, bug reports and pull requests are all welcome.

## Getting set up

Node 20 or newer.

```bash
git clone https://github.com/athosbes/localpilot.git
cd localpilot/extension
npm install
npm run package
```

Load `extension/dist` as an unpacked extension from `chrome://extensions` with **Developer
mode** on. After changing source you need `npm run build` and then the reload button on the
extension card — Chrome does not hot-reload a service worker.

## Before opening a pull request

```bash
npm run package   # typecheck + tests + build
```

CI runs exactly this on Node 20 and 22, and additionally checks that the built `dist/`
contains everything Chrome needs to load it.

## Tests

Tests use the built-in `node:test` runner, no framework. `npm test` compiles `src` and
`tests` to `.test-build/` and runs the suites from there.

```bash
npm test
node --test ".test-build/tests/composer.test.js"   # one suite, after a build
```

Add a test whenever you change behaviour in the pure modules:

| Module | Suite |
| --- | --- |
| `src/ai/intents.ts`, `src/automation/composer.ts` | `tests/composer.test.ts` |
| `src/ai/mock-engine.ts` | `tests/planner.test.ts` |
| `src/automation/loop.ts` | `tests/loop.test.ts` |
| `src/automation/recorder.ts`, `src/background/downloads.ts` | `tests/recorder.test.ts` |
| `src/automation/steps.ts`, `src/automation/variables.ts` | `tests/steps.test.ts` |
| `src/automation/dataset.ts` | `tests/dataset.test.ts` |
| `src/automation/transfer.ts` | `tests/transfer.test.ts` |

### Testing DOM code

`src/content/selectors.ts` and `src/content/dom.ts` need a real browser, so they are not in
the automated suite. To exercise them, build a fixture page that reproduces the markup you
care about, compile the two modules as ES modules, and drive them from the page:

```bash
npx tsc --ignoreConfig src/content/selectors.ts src/content/dom.ts \
  --outDir /tmp/fixture --module esnext --target es2022 \
  --moduleResolution bundler --skipLibCheck
```

Then import `/tmp/fixture/content/selectors.js` from a `<script type="module">` and assert on
`selectorFor`, `findByText`, `resolveTarget` and `executeDomAction`. Cases worth keeping in
mind: generated ids (`j_idt45`), composite JSF ids (`form:cpf`), `<input type="submit">`
captioned only by `value`, two controls sharing a selector, and a control that appears a
second after load.

## Style

- TypeScript, strict mode. `any` needs a reason.
- Relative imports carry the `.js` extension, so `tsc` output runs on Node unmodified.
- Comments explain *why*, not *what*. If a regex or a fallback order is non-obvious, say what
  breaks without it.
- User-facing strings in the extension UI are Portuguese; code, comments and commit messages
  are English.

### One trap worth knowing

`\b` in JavaScript is defined over `[A-Za-z0-9_]`, so it does not match beside an accented
letter — `/\búltima\b/` never fires on "da última linha". `src/ai/intents.ts` exports a
`word()` helper that builds accent-aware boundaries; use it for anything that matches
Portuguese text.

## Reporting a bug

The most useful report for a replay failure includes:

- the page markup around the control that failed (a reduced snippet is fine),
- the step as stored — the Editor shows its selector, target text and occurrence,
- what the run's History entry says.

Please redact anything internal before pasting; automations often reference real systems.

## Code of conduct

Participation is covered by the [Code of Conduct](CODE_OF_CONDUCT.md).
