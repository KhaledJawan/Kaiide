# KAIIDE implementation log

Status: **Phase 1 (MVP) implemented and tested in a Linux CI-style environment.** Not yet run
against a real Ollama model or on macOS/Windows hardware (see "Verification").

## Plan followed

1. Inspect the repository (empty) and the design (`docs/design/KAIIDE.html`, 7 frames: project
   selection, AI chat + live preview, project overview, database, design system, local model
   manager, interface foundations).
2. Architecture plan → [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
3. Scaffold Electron + React + TypeScript (strict) + Vite + Tailwind + Zustand.
4. Main-process modules, IPC, renderer, then tests, then fixes, then docs.

## Completed (Phase 1)

- **Shell:** Electron 45, electron-vite, sandboxed renderer, CSP, context isolation, single
  validated IPC channel, navigation/permission lockdown, graceful shutdown of child processes.
- **Design:** tokens, components and layouts ported from the design (dark + light), Geist fonts,
  resizable 35/65 split, header with AI status and model picker.
- **Projects:** create empty / with AI recommendation (editable stack and steps), import folder,
  clone repo, favourites, archive, categories, recent list, environment tool detection.
- **AI:** Ollama provider (status, models, capabilities, context length, pull with progress and
  cancel, delete, streaming chat with native tools); optional OpenAI-compatible provider that
  needs explicit consent before project context is sent; offline mode; model registry with
  hardware-aware suggestions; model per agent mode.
- **Agent:** modes Ask / Plan / Build / Debug / Review (non-build modes are read-only), 12
  tools, native or text tool protocol, approvals with diff/command preview, allow-for-session,
  destructive always asks, step/time/failure limits, cancel, retry, change summary, auto
  checkpoint.
- **Security:** SafeFs (traversal, symlink escape, `.git` protected, sensitive files refused),
  secret redaction, env files reduced to names, command validation (no shell syntax, allow and
  block lists, high-risk detection), trusted command list, telemetry absent.
- **Git:** init with `.gitignore`, checkpoints on private refs, change lists, diffs, restore with
  safety checkpoint, version history UI.
- **Runtime:** dev server detection and start (npm/pnpm/yarn/bun, URL detection), static server
  for plain HTML (127.0.0.1 only, no dotfiles), install, logs, stop, process tree kill.
- **Preview:** embedded sandboxed view, URL bar, back/forward/reload, device sizes, console,
  screenshot, DevTools (developer mode), inspect mode, element panel with styles, component and
  likely source files, "Add to AI context".
- **Project intelligence:** deterministic analysis (languages, frameworks, dependencies, routes,
  API endpoints, env names, tests, assets, design tokens, HTML checks), sections with verified
  vs. assumption labels, AI-assisted "explain" on demand.
- **Persistence:** SQLite for settings, projects, conversations, messages, checkpoints,
  analyses; interrupted runs recovered on start.
- **Settings:** models, hardware, providers, appearance, language (en/de/fa with RTL),
  permissions, agent limits, environments, privacy, shortcuts, advanced.
- **Cloud AI (added after the MVP):** built-in OpenAI (ChatGPT), Anthropic (Claude) and Google
  (Gemini) providers next to local Ollama, which stays the default. Claude uses the official
  `@anthropic-ai/sdk` (streaming, native tools with eager input streaming, adaptive thinking
  blocks replayed unchanged within a run, `effort: high` on models that accept it, server-side
  refusal fallbacks on current models). ChatGPT and Gemini use the OpenAI-compatible Chat
  Completions API (Gemini thought signatures on tool calls are kept and sent back). Keys live in
  the keychain; a provider is on only with a saved key; addresses are fixed in the main process;
  project files need explicit consent per provider; offline mode blocks all of them. Models are
  chosen as `providerId::model`, so local and cloud models sit in one picker.
- **UX pass:** a "Set up AI" guide wherever no model can answer (local Ollama steps or a cloud
  key), plain wording instead of internal terms (saved versions instead of checkpoints, "Run app",
  "Local AI · ready", permission names that say what they allow), an explanatory empty-project
  overview, tooltips on modes and header items, and no tabs or labels for roadmap phases.
- **Packaging:** electron-builder config for dmg/zip, NSIS, AppImage/deb.

## MVP acceptance criteria

| # | Criterion | How it was verified here |
|---|---|---|
| 1 | Install and launch | `npm install`, `npm run build`, Electron launched under Xvfb; also packaged with `electron-builder --linux dir` and launched |
| 2 | Connect Ollama | e2e against a fake Ollama HTTP server; status, model list and errors when unreachable |
| 3 | Select a model | e2e: header model picker |
| 4 | Create / import project | e2e: create project; integration: import paths |
| 5 | Ask AI to create a website | e2e + integration: scripted model calls real tools that write real files |
| 6 | Approve changes / commands | e2e: approval card approve; integration: reject, cancel during approval |
| 7 | Observe the agent | e2e: streamed text and tool activity in the chat |
| 8 | Run the project | e2e: static server started by the agent's `start_preview` |
| 9 | View the site in KAIIDE | e2e: preview view loads the project URL (screenshot 03) |
| 10 | Select an element | e2e: inspect mode selection → element panel (screenshot 04) |
| 11 | Request a change | e2e: element sent as context, agent edits CSS |
| 12 | See the update | e2e: preview reloads with the change (screenshot 05) |
| 13 | Restore a checkpoint | e2e + unit + integration: files return, safety checkpoint created |
| 14 | Close and reopen with history | integration: services restarted on the same database; conversation and checkpoints persist |

## Verification

Run in this environment (Linux x64, Node 22, no GPU, no display, no internet access to Ollama):

- `npm run typecheck` — clean (strict).
- `npm test` — 54 unit + integration tests pass (including scripted Anthropic, OpenAI and Gemini
  API doubles for the cloud providers).
- `xvfb-run -a npm run test:e2e` — 4 Playwright tests drive the real Electron app through the
  full workflow above, the settings screens (including Persian RTL) the Cloud AI settings and the first run without any AI.
- `electron-builder --linux dir` — packaged app starts, creates its database and reports that
  Ollama is not reachable.

**Not verified here, needs a real machine:**

- Real calls to OpenAI, Anthropic and Gemini with real keys. The request and stream formats are
  tested against scripted doubles; model lists and model-specific options can change.
- macOS (verified on Khaled's MacBook Pro: install, typecheck, tests, app launch). Real Ollama was
  not installed there at the time.

- A real Ollama model driving the agent. The model's replies in tests are scripted; real models
  vary in tool-calling quality. `qwen2.5-coder:7b` or larger is the suggested starting point.
- Model download (`/api/pull`) against the real registry.
- macOS and Windows builds, installers, code signing, and platform-specific behaviour (keychain,
  process trees on Windows, Apple Silicon GPU reporting).
- Framework dev servers other than the static server (Vite/Next detection is unit-tested;
  starting them needs `npm install` with network).
- Electron `safeStorage` with a real keychain (API keys for remote providers).

## Known issues

- Renderer bundle is ~1.4 MB (unsplit); fine for a desktop app but can be code-split.
- Element → source mapping is a text match plus framework hints; it can list several candidates.
- Hardware panel shows GPU usage only for NVIDIA (`nvidia-smi`).
- Dev-server URL detection relies on the server printing a localhost URL; a fallback probes the
  expected port.
- Builds are unsigned.
- Text added in the UX pass and the Cloud AI panel is English only; German and Persian show it in
  English until translated.
- The overview's "Missing or not configured" panel says "Every detected area is configured" when
  nothing was detected at all (wording).

## Upcoming

- **Next:** try the MVP with real Ollama models on macOS/Windows/Linux and tune prompts and tool
  descriptions from what real models do; code signing and notarization; CI workflow running
  typecheck, unit/integration and e2e (Xvfb).
- **Phase 2:** database explorer, API explorer, design-system editing written back to files,
  asset manager, test runner, auth and backend analysis.
- **Phase 3:** project and global AI memory with local embeddings.
- **Phase 4:** browser agent.
- **Phase 6:** MCP integration, deployment providers.
