# KAIIDE — Khaled AI IDE

KAIIDE is a local-first desktop app where you build software by talking to an AI agent. The
left panel is the assistant; the right panel is a visual workspace with a live preview of the
running project, an element inspector, a project overview and version history. Everything runs
on your machine with [Ollama](https://ollama.com); no paid API is required and no project file
leaves your computer unless you add a remote provider and allow it.

This repository currently contains **Phase 1 (MVP)**. See [IMPLEMENTATION.md](IMPLEMENTATION.md)
for what is done, what was verified, known issues and the roadmap, and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it is built.

![Projects](docs/screenshots/01-projects.png)
![Live preview](docs/screenshots/03-live-preview.png)

## What works in Phase 1

- Create a project (empty or "Create with AI" with an editable stack/steps recommendation), import a
  local folder, or clone a Git repository.
- Two ways to run the AI: **local** with Ollama (default, free, private), or **cloud** with
  ChatGPT (OpenAI), Claude (Anthropic) or Gemini (Google) using your own API key. Pick any of
  them from the model menu, which groups models by "On this computer" and each cloud provider.
- Ollama: list/pull/delete models, see hardware usage, pick a model per agent mode.
- An agent with real tools (list/read/search/write/edit/delete files, run validated commands,
  start the preview, read logs, inspect the preview, git status, project analysis). Native Ollama
  tool calling, with a text protocol fallback for models without tool support.
- Approvals: edits, commands, network and destructive actions ask first (configurable), with a
  diff or command preview. Shell syntax is rejected; commands run without a shell.
- Automatic Git checkpoints before the agent's first change in a run, change summaries, and
  restore with a safety checkpoint. Checkpoints live under `refs/kaiide/checkpoints/*` and never
  touch your branch or staging area.
- Run the project (npm/pnpm/yarn/bun dev script, or a built-in static server for plain HTML) and
  see it in an embedded, sandboxed preview with device sizes, console and screenshot.
- Select an element in the preview, see its styles, component (React/Vue/Svelte when detectable)
  and likely source file, and send it to the AI as context.
- Deterministic project analysis (stack, routes, API endpoints, env variable names, tests,
  assets, design tokens, HTML checks) shown as "verified"; AI interpretations are labelled.
- Conversations, projects, checkpoints and settings persist in SQLite across restarts.
- Light/dark/system theme, English, German and Persian (RTL).

Features from later phases are visible in the UI but clearly labelled "Planned for Phase N" and
have no fake behaviour.

## Requirements

| | Version |
|---|---|
| Node.js | 22.13 or newer (to build and run tests) |
| Git | any recent version (checkpoints and cloning) |
| Ollama | current release, running locally — <https://ollama.com/download> |
| OS | macOS 12+, Windows 10/11, or a recent Linux desktop |

Cloud AI is optional: open Settings → AI models → Cloud AI, paste an API key, and allow the
provider to receive project files. Keys are stored with the OS keychain and never shown again.

A model with tool calling works best (for example `qwen2.5-coder`, `qwen3` or `llama3.1`).
Pull one from Settings → Models in the app, or with `ollama pull qwen2.5-coder:7b`.

## Development

```bash
npm install
npm run dev          # starts Electron with hot reload
```

If `npm run dev` says Electron failed to install (some npm 11 setups skip install scripts), run
`node node_modules/electron/install.js` once and try again.

Useful environment variables:

| Variable | Purpose |
|---|---|
| `KAIIDE_OLLAMA_URL` | Use a different Ollama address (default `http://localhost:11434`) |
| `KAIIDE_USER_DATA` | Store the database and settings in another folder (handy for a clean profile) |

## Tests

```bash
npm run typecheck    # strict TypeScript for main, preload, renderer and tests
npm test             # unit + integration tests (vitest)
npm run test:e2e     # builds, then drives the real Electron app with Playwright
```

The integration and end-to-end tests use a scripted fake Ollama server
(`tests/fixtures/fake-ollama.ts`) so they are deterministic and run without a GPU. They exercise
the real agent engine, tools, permissions, git, runtime and preview; only the model's replies are
scripted. On Linux without a display, run e2e under Xvfb: `xvfb-run -a npm run test:e2e`.

## Production build and packaging

```bash
npm run build            # compiles to out/
npm run start            # runs the compiled app
npm run package          # installer for the current OS into dist/
npm run package:mac      # .dmg + .zip   (run on macOS)
npm run package:win      # NSIS installer (run on Windows)
npm run package:linux    # AppImage + .deb
```

Builds are unsigned. macOS Gatekeeper and Windows SmartScreen will warn until code signing and
notarization are configured (see IMPLEMENTATION.md → Upcoming).

## Platform notes and limitations

- **Command execution is not a sandbox.** Commands the agent runs (after validation and your
  approval) run as your user in the project folder. KAIIDE blocks shell syntax and a list of
  dangerous programs, but it does not isolate processes.
- **Preview** runs in a sandboxed Chromium view with its own session; it cannot open windows,
  download files or request device permissions.
- **API keys** for optional remote providers are stored with the OS keychain via Electron
  `safeStorage`. On Linux without a keyring (no GNOME Keyring/KWallet), KAIIDE refuses to save
  keys rather than storing them in plain text.
- **GPU usage** is read from `nvidia-smi` when available. Apple Silicon and AMD GPU usage is
  not shown yet; the app says so instead of guessing.
- **Windows:** commands run through `cmd.exe` so `.cmd` shims (npm, npx) resolve; KAIIDE also
  rejects cmd.exe syntax (`%`, `^`) in arguments. Not yet tested on real Windows hardware.
- **macOS:** not yet tested on real hardware.
- **Cloud AI** sends your prompt, the project context KAIIDE builds (file tree, analysis, the files
  the agent reads; never `.env` or key files) and tool results to the provider you chose, and only
  after you tick "Allow sending project files". Offline mode blocks cloud providers entirely. The
  provider addresses are fixed in the app, so a key can only go to OpenAI, Anthropic or Google.
- Telemetry does not exist; nothing is sent anywhere except to the AI provider you configure.

## Project layout

```
src/main        Electron main process: services, IPC router, modules (ai, agent, git, runtime, preview, …)
src/preload     contextBridge APIs for the app window and the preview view
src/renderer    React UI (screens, features, store, styles ported from the design)
src/shared      Types and zod IPC schemas shared by all processes
tests           unit, integration (agent with fake Ollama) and e2e (Playwright + Electron)
docs            architecture, original design (KAIIDE.html) and screenshots
```
