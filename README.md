# Harbor Trajectory Viewer

**English** · [简体中文](README.zh-CN.md)

Visualize [Harbor](https://github.com/harbor-framework/harbor) **ATIF** agent
trajectory files — the `*.trajectory.json` logs Harbor writes for an agent run —
as a clean, readable web UI. See the full step timeline of user prompts, agent
reasoning, tool calls, and observations; token/cost metrics; delegated
subagents; and, when a run edits files, **red/green code diffs**. Point it at a
whole **folder of jobs** and switch between them (with status and reward) from
the sidebar.

_ATIF (Agent Trajectory Interchange Format) is Harbor's standardized JSON log for
agent runs — see the [spec](https://github.com/harbor-framework/harbor/blob/main/rfcs/0001-trajectory-format.md)._

**Live demo:** <https://xinyuehtx.github.io/harbor-trajectory-viewer/> (drag-and-drop a `.json`)

> 🔗 **Sister project — [Claude Code Trajectory Viewer](https://github.com/xinyuehtx/cc-trajectory-viewer)**
> The same idea for **[Claude Code](https://claude.com/claude-code)** `.jsonl`
> session logs: a browser viewer with a timeline, clustered tool calls, and
> per-file diffs.
> If this tool helps you, give **[cc-trajectory-viewer](https://github.com/xinyuehtx/cc-trajectory-viewer)** a ⭐ too.

## Screenshots

| Timeline | Diffs |
| --- | --- |
| ![Timeline tab](docs/screenshots/timeline-dark.png) | ![Diffs tab](docs/screenshots/diffs-dark.png) |

Light theme — aggregated per-file diffs with a directory tree:

![Diffs tab in light theme](docs/screenshots/diffs-light.png)

## Features

- 🧭 **Timeline tab** — user / agent messages and collapsible **reasoning**
  (`reasoning_content`), with **consecutive tool calls grouped into collapsible
  clusters**. **System** steps show context-management badges (compaction /
  boundary).
- 🌈 **Diffs tab** — file-editing tool calls (Claude Code's `Edit` / `Write` /
  `MultiEdit`, OpenHands' `str_replace_editor`, and similar) reconstructed into
  per-file diffs, in **unified** or **split** view, with a directory tree.
- 📊 **Metrics** — prompt / completion / cached tokens and total cost, from
  `final_metrics` when present, otherwise summed across steps.
- 🧩 **Subagents** — embedded `subagent_trajectories` are listed in the sidebar
  and delegated `subagent_trajectory_ref`s render as chips; click to drill in,
  with a breadcrumb back to the parent.
- 🗂️ **Folder of jobs** — open a directory and every `trajectory.json` beneath it
  becomes a selectable job (model / id, status, and reward shown in the sidebar).
- 🌐 **Annotations (agent skill)** — a sidecar that adds a **one-line summary per
  tool-call cluster** and a **translation of every message** into a target
  language, shown alongside the original.
- 🖥️ **Two ways in** — open a file or folder from the CLI, or drag-and-drop /
  upload in the browser (works fully static, e.g. on GitHub Pages).
- 🔒 **Local-only** — the CLI serves everything from `localhost`; nothing is uploaded.

## Quick start (CLI)

No install required:

```bash
npx @tengxiaohtx/harbor-trajectory-viewer path/to/trajectory.json
```

Or install globally:

```bash
npm install -g @tengxiaohtx/harbor-trajectory-viewer
hbtv path/to/trajectory.json
```

Open a **folder of jobs** (discovers every `trajectory.json` beneath it):

```bash
hbtv path/to/jobs/
```

Run with no argument to open the browser in upload mode:

```bash
hbtv
```

### CLI

```
hbtv [file.json | dir] [options]     Open a trajectory, or a folder of jobs (default)
hbtv extract <file.json> [opts]      Write an annotation scaffold (.hbtv.json)
hbtv skill install [--dir <dir>]     Install the Claude Code skill into .claude/skills

View options:
  -p, --port <n>   Port to listen on (default: 4180)
  -a, --ann <f>    Annotation JSON to overlay (default: <file>.hbtv.json if present)
      --no-open    Do not open the browser automatically

Extract options:
  -o, --out <f>    Output path (default: <file>.hbtv.json)
      --lang <s>   Target language recorded in the scaffold (e.g. "简体中文")

  -h, --help       Show help
  -v, --version    Show version
```

## Where are trajectory files?

Harbor writes an ATIF trajectory (named `trajectory.json` or `*.trajectory.json`)
into a job's logs/output directory. To open the newest one under the current
directory:

```bash
hbtv "$(ls -t **/*trajectory*.json 2>/dev/null | head -1)"
```

## Opening a folder of jobs

Point the CLI at a directory and it recursively finds every `trajectory.json`,
deriving a job entry from the path and each job's sibling `job.json` /
`verifier/reward.json`:

```bash
hbtv path/to/jobs/
```

The sidebar lists each job as **model / job-id** with its run **status** and mean
**reward**; click to switch. This is handy for comparing the same task across
models. A typical layout:

```
jobs/
  <model>/<job-id>/…/agent/trajectory.json
  <model>/<job-id>/job.json          # status, ids
  <model>/<job-id>/…/verifier/reward.json
```

## Use with a browser only

The viewer is a static SPA — no backend needed. Open the
[live demo](https://xinyuehtx.github.io/harbor-trajectory-viewer/) (or your own
Pages deploy) and drag a `.json` file onto the page. You can also point it at a
hosted file via `?src=<url>`.

## Annotations: summaries & translations

The viewer can overlay a sidecar `*.hbtv.json` that adds a one-line **summary**
for each cluster of consecutive tool calls and a **translation** of each message.
The `view-trajectory` skill drives an agent to produce it, or you can do it by hand:

```bash
# 1) scaffold — enumerates every message + tool-call cluster, correctly keyed
hbtv extract trajectory.json --lang "简体中文"

# 2) fill in the empty "summary" / "translation" fields in trajectory.json.hbtv.json

# 3) view — the sibling .hbtv.json is auto-loaded
hbtv trajectory.json
```

Summaries show in each cluster's header; translations appear beneath each message
(toggle in the sidebar). Only `summary` / `translation` fields are meant to be
edited — the `id` / `original` / `tools` fields bind each annotation to the UI.

## Claude Code skill

The package bundles a skill at `skill/view-trajectory/`. Install it into a
project's (or user-level) `.claude/skills/`:

```bash
hbtv skill install            # into ./.claude/skills
hbtv skill install --dir ~    # into ~/.claude/skills (all projects)
```

Then Claude Code can, on request — *"view this run's trajectory"* or *"summarize
and translate this trajectory to Chinese"* — locate the newest `trajectory.json`,
optionally generate annotations, and open the viewer.

## Development

```bash
pnpm install
pnpm dev            # Vite dev server (upload mode)
pnpm build          # -> dist/
node bin/cli.js path/to/trajectory.json   # test the CLI against a real build
pnpm typecheck
```

Stack: React 18 + Vite + TypeScript, `lucide-react` icons. Markdown via `marked`
+ `DOMPurify`, syntax highlighting via `highlight.js`, diffs via `diff` (jsdiff).
The CLI (`bin/cli.js`) uses only Node.js builtins.

## Deploy your own (GitHub Pages)

Push to `main`; the [Pages workflow](.github/workflows/deploy-pages.yml) builds and
deploys automatically. In the repo settings, set **Pages → Source → GitHub Actions**.
The build uses `base: './'` so it works from any subpath.

## Publishing to npm

Publishing is automated by [`npm-publish.yml`](.github/workflows/npm-publish.yml):
add an `NPM_TOKEN` repo secret, then create a GitHub Release. Or publish manually:

```bash
npm login
npm publish --access public   # runs the build via prepublishOnly
```

## Trajectory format (ATIF)

A single JSON object: `schema_version`, `agent`, and a `steps[]` array. Each step
has a `source` of `system` / `user` / `agent`, a `message` (string or multimodal
content parts), optional `reasoning_content`, `tool_calls[]`, an embedded
`observation.results[]` (correlated to calls by `source_call_id`), and `metrics`.
The root may also carry `final_metrics` and embedded `subagent_trajectories[]`.
See the [ATIF RFC](https://github.com/harbor-framework/harbor/blob/main/rfcs/0001-trajectory-format.md).

## License

MIT © xinyuehtx
