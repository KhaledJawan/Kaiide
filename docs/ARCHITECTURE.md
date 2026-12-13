# KAIIDE architecture

## Processes

```
┌───────────────────────────── Electron main (Node) ─────────────────────────────┐
│ index.ts        windows, CSP, navigation/permission lockdown, lifecycle          │
│ ipc/router.ts   one invoke channel; trusted-sender check; zod-validated input    │
│ services.ts     composition root (no Electron imports → testable in Node)        │
│                                                                                 │
│ modules/                                                                        │
│   storage     node:sqlite (WAL) + migrations + repositories                     │
│   settings    app settings, provider config, API keys via safeStorage           │
│   ai          provider interface; Ollama + OpenAI-compatible; model registry    │
│   agent       engine (loop, tools, approvals, checkpoints), prompts, tools/*    │
│   permissions policy + per-conversation session grants + approval broker        │
│   security    command validation, secret detection/redaction                    │
│   fs          SafeFs: project-rooted file access (traversal/symlink guard)      │
│   git         checkpoints on refs/kaiide/*, diff, restore                       │
│   runtime     dev server / static server / commands, process trees, logs        │
│   preview     sandboxed WebContentsView, inspector, element → source mapping    │
│   intelligence deterministic project analysis                                   │
│   context     builds the AI context with budgets and redaction                  │
│   projects    create/import/clone, watch, analysis, run                         │
│   hardware    CPU/RAM/disk/GPU snapshot                                         │
└──────────────┬───────────────────────────────────────────────┬─────────────────┘
               │ contextBridge (preload/index.ts)               │ preload/preview.ts
┌──────────────▼──────────────┐                 ┌──────────────▼──────────────┐
│ Renderer (React, sandboxed) │                 │ Preview view (user's site)   │
│ Zustand store ← AppEvents   │                 │ separate partition, sandbox, │
│ screens / features / ui     │                 │ only report/cancel exposed   │
└─────────────────────────────┘                 └──────────────────────────────┘
```

The renderer never touches Node, the file system or the network. It calls
`window.kaiide.invoke(channel, input)`; the router validates `input` against
`src/shared/ipc.ts` and returns `{ ok, data | error }`. Main pushes state to the renderer as typed
`AppEvent`s over one event channel.

## Agent loop

1. The user message, mode (Ask / Plan / Build / Debug / Review) and context tags (selected
   element, sections, files) are stored, then `buildContext` assembles: project facts, the
   verified analysis, running processes and preview URL, git state, recent checkpoints, a file
   tree and the selected items. Sensitive files are skipped and secrets are redacted.
2. The provider streams the reply. If the model supports tools (Ollama `capabilities`), tools are
   passed natively; otherwise the system prompt describes a `<tool_call>{json}</tool_call>`
   protocol, and an engine that sees "does not support tools" switches to it.
3. Each tool call is validated with zod, then checked by the PermissionManager. Read tools are
   allowed by default; edit, command, network, browser and database tools ask; destructive actions
   always ask. The approval card shows a diff or the exact command line.
4. Before the first change in a run, a git checkpoint is taken. After the run, a change summary
   (files, additions, deletions) is computed from git, and the preview reloads.
5. Limits: max steps, per-tool retries, consecutive failure stop, command timeout, cancel at any
   point (including while an approval is pending).

Nothing the model writes can approve an action: approvals only come from a user action through
IPC. Commands are parsed to argv, checked against an allow/block list, run without a shell
(Windows uses cmd.exe only to resolve npm shims, with cmd syntax rejected), and servers must be
started through `start_preview` so KAIIDE owns the process.

## Checkpoints

A checkpoint is a commit of the whole working tree built with a temporary `GIT_INDEX_FILE` and
`commit-tree`, stored at `refs/kaiide/checkpoints/<time>-<id>`. The user's HEAD, branch and
staging area are never changed. Restore first takes a safety checkpoint, removes files created
since the target, and checks the target tree out through a temporary index. Ignored files
(`node_modules`, `.env`) are untouched.

## Preview and element selection

Each window owns one `WebContentsView` in the `persist:kaiide-preview` partition with
`sandbox: true`, `contextIsolation: true`, no node, permission requests denied, downloads and
new windows blocked, navigation limited to http(s). Inspect mode injects an overlay script; on
click it describes the element (selector, text, attributes, box, computed styles, framework
component when exposed by React/Vue/Svelte dev builds) and reports through the preview preload.
Main validates the payload with zod and adds likely source files found by text matching
(labelled "Text match", never presented as certain). After the agent changes the project, the
page reloads and the selection is read again so styles are never stale.

## Data

SQLite database `kaiide.db` in the user data folder: settings, projects, conversations,
messages (with tool activity), checkpoints, analyses, tool log, encrypted secrets. Interrupted
runs (app closed mid-run) are marked as interrupted on the next start.

## Decisions

| Decision | Why |
|---|---|
| `node:sqlite` instead of better-sqlite3 | No native module to rebuild per platform/Electron version; available in Electron's Node 24 and Node 22 for tests. |
| One invoke channel + zod schema map | Single place for sender checks and validation; types are shared end to end. |
| `services.ts` without Electron imports | Agent, runtime, git and storage can be integration-tested in plain Node. |
| Git refs for checkpoints | Real, inspectable history that never disturbs the user's branch or index. |
| WebContentsView, not `<webview>` / iframe | Process isolation from the app UI and full control over permissions and navigation. |
| Deterministic analysis first, AI second | "Verified" findings are reproducible; AI interpretations are marked as assumptions. |
| Text tool protocol fallback | Lets small local models without native tools still act, through the same validation. |
| Fake Ollama for tests | Real HTTP and streaming code paths, deterministic replies, no GPU needed in CI. |
