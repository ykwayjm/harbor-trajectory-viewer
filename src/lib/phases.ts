import type { TimelineEvent, ToolCallEvent } from '../types'
import { EDIT_TOOLS } from './parser'

// ---------------------------------------------------------------------------
// Local, model-free phase segmentation for the overview minimap. Each stretch
// of the run is labelled by what the agent was doing (reading, writing code,
// running something, debugging), and annotated with the agent's own message
// text when it wrote one — no LLM call, no network.
// ---------------------------------------------------------------------------

export type PhaseKind = 'explore' | 'edit' | 'run' | 'debug' | 'analysis' | 'other'

export interface Phase {
  kind: PhaseKind
  /** The agent's own description of this stretch, if it wrote one. */
  summary?: string
  /** event index range, `end` exclusive */
  start: number
  end: number
  /** anchor id of the first event, used to measure its position on screen */
  anchorId: string
}

/** A shell command that writes files (redirects, in-place edits, patches). */
const WRITE_RE = /(^|[^0-9&])(?:cat|tee|printf|echo)[^;|&\n]*>{1,2}\s*\S|sed\s+-i|apply_patch/
/** Programs that execute something, matched as the first word of a command. */
const RUN_PROGRAMS = new Set([
  'python',
  'python3',
  'pytest',
  'bash',
  'sh',
  'zsh',
  'root',
  'root-config',
  'delpheshepmc3',
  'run_delphes.py',
  'pip',
  'pip3',
  'uv',
  'make',
  'cmake',
  'g++',
  'gcc',
  'time',
  'hadd',
  'tar',
  'unzip',
  'git',
  'jq',
  'nproc',
])
/** Programs that only inspect things, matched as the first word. */
const READ_PROGRAMS = new Set([
  'cat',
  'ls',
  'head',
  'tail',
  'grep',
  'find',
  'wc',
  'file',
  'du',
  'tree',
  'awk',
  'sed',
  'stat',
  'diff',
  'md5sum',
  'sha256sum',
  'cut',
  'sort',
  'uniq',
  'env',
  'which',
  'type',
  'pwd',
])
/** A tool result that looks like a real failure, not just a log mentioning one. */
const ERROR_RE =
  /Traceback \(most recent call last\)|command not found|(?:^|\n)\s*(?:SyntaxError|NameError|ImportError|ModuleNotFoundError|TypeError|ValueError|KeyError|AttributeError|FileNotFoundError|IndexError|RuntimeError|OSError|PermissionError)\b|:\s*(?:error|fatal error)\b/i

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'search'])

function commandOf(event: ToolCallEvent): string {
  const input = event.input
  return String(input.command ?? input.cmd ?? input.script ?? input.keystrokes ?? '')
}

/**
 * Drop heredoc bodies (`python - <<'EOF' … EOF`, `cat > f << EOF … EOF`): their
 * contents are code, not shell words, and would otherwise dominate the scan.
 */
function stripHeredocBodies(cmd: string): string {
  const lines = cmd.split('\n')
  const kept: string[] = []
  let terminator: string | null = null
  for (const line of lines) {
    if (terminator) {
      if (line.trim() === terminator) terminator = null
      continue
    }
    kept.push(line)
    const m = /<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/.exec(line)
    if (m) terminator = m[1]
  }
  return kept.join('\n')
}

/** Commands that change nothing by themselves; they don't decide the phase. */
const NEUTRAL_PROGRAMS = new Set(['cd', 'export', 'set', 'unset', 'true', ':', 'echo', 'printf'])

/**
 * Classify a shell command by the programs it runs: a write beats a run, a run
 * beats a read, and neutral prefixes (`cd`, `export`, …) are ignored.
 */
function commandKind(cmd: string): PhaseKind | null {
  if (WRITE_RE.test(stripHeredocBodies(cmd))) return 'edit'
  let sawRun = false
  let sawRead = false
  for (const segment of stripHeredocBodies(cmd).split(/[;\n]|&&|\|\||\|/)) {
    // Skip leading VAR=value assignments and env prefixes.
    const words = segment.trim().split(/\s+/).filter(Boolean)
    let i = 0
    while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || words[i] === 'export')) {
      i++
    }
    const head = (words[i] ?? '').replace(/^.*\//, '').toLowerCase()
    if (!head || NEUTRAL_PROGRAMS.has(head)) continue
    if (RUN_PROGRAMS.has(head)) sawRun = true
    else if (READ_PROGRAMS.has(head)) sawRead = true
    else sawRun = true
  }
  // A heredoc fed to an interpreter is a run even when no program word is left.
  if (/<<-?\s*['"]?[A-Za-z_]/.test(cmd) && /\bpython3?\b|\bbash\b|\bsh\b/.test(cmd)) sawRun = true
  if (sawRun) return 'run'
  if (sawRead) return 'explore'
  return cmd.trim() ? 'other' : null
}

function kindOf(event: TimelineEvent): PhaseKind | null {
  if (event.kind === 'tool-call') {
    if (event.result?.isError || (event.result && ERROR_RE.test(event.result.content))) {
      return 'debug'
    }
    if (EDIT_TOOLS.has(event.name)) return 'edit'
    const cmd = commandOf(event)
    if (cmd) return commandKind(cmd)
    if (READ_TOOLS.has(event.name)) return 'explore'
    return 'other'
  }
  if (event.kind === 'assistant-text' && event.text.trim()) return 'analysis'
  return null
}

/** The agent's first written message inside a stretch, trimmed for a tooltip. */
function summarize(events: TimelineEvent[], start: number, end: number): string | undefined {
  for (let i = start; i < end; i++) {
    const event = events[i]
    if (event.kind === 'assistant-text' && event.text.trim()) {
      const line = event.text.trim().replace(/\s+/g, ' ')
      return line.length > 90 ? `${line.slice(0, 90)}…` : line
    }
  }
  return undefined
}

/** Keep the bar readable: fold the smallest neighbours until at most `max`. */
function capSegments(
  segs: { kind: PhaseKind; start: number; end: number }[],
  max: number,
): { kind: PhaseKind; start: number; end: number }[] {
  const out = segs.map((s) => ({ ...s }))
  while (out.length > max) {
    let smallest = 0
    for (let i = 1; i < out.length; i++) {
      if (out[i].end - out[i].start < out[smallest].end - out[smallest].start) smallest = i
    }
    if (smallest === 0) {
      out[1].start = out[0].start
      out.splice(0, 1)
    } else {
      out[smallest - 1].end = out[smallest].end
      out.splice(smallest, 1)
    }
  }
  return out
}

/**
 * The chapter boundaries the model segments: one chapter per agent message,
 * plus any events before the first one. A step's reasoning counts as a chapter
 * start when it carries no plain message, so reasoning-only agents (DeepSeek,
 * and the narration Gemini/Qwen keep in that field) still segment into phases
 * instead of collapsing into a single run. Exported so AI phases can be mapped
 * back onto timeline positions.
 */
export function chaptersOf(events: TimelineEvent[]): { starts: number[]; texts: string[] } {
  const starts: number[] = []
  const texts: string[] = []
  events.forEach((event, i) => {
    const text =
      event.kind === 'assistant-text' || event.kind === 'thinking' ? event.text.trim() : ''
    if (text) {
      starts.push(i)
      texts.push(text)
    }
  })
  if (!starts.length) {
    starts.push(0)
    texts.push('')
  } else if (starts[0] > 0) {
    starts.unshift(0)
    texts.unshift('')
  }
  return { starts, texts }
}

/**
 * Cut the run at the agent's own messages: each narration starts a new chapter,
 * then the dominant activity inside the chapter decides its colour. Chapters
 * with no narration (pure tool runs) grow until the next message.
 */
export function segmentPhases(events: TimelineEvent[], max = 30): Phase[] {
  const { starts } = chaptersOf(events)
  const chapters = starts.map((start, k) => ({ start, end: starts[k + 1] ?? events.length }))

  const merged = capSegments(
    chapters.map((c) => ({ kind: dominantKind(events, c.start, c.end), ...c })),
    max,
  )

  return merged.map((seg) => ({
    kind: seg.kind,
    summary: summarize(events, seg.start, seg.end),
    start: seg.start,
    end: seg.end,
    anchorId: events[seg.start].id,
  }))
}

/** The most common activity inside a range; mostly-failing chapters turn debug. */
function dominantKind(events: TimelineEvent[], start: number, end: number): PhaseKind {
  const tally = new Map<PhaseKind, number>()
  let failures = 0
  let toolish = 0
  for (let i = start; i < end; i++) {
    const kind = kindOf(events[i])
    if (!kind) continue
    tally.set(kind, (tally.get(kind) ?? 0) + 1)
    if (kind === 'debug') failures += 1
    if (kind !== 'analysis') toolish += 1
  }
  // One stray error in a long working chapter is not a debugging chapter.
  if (toolish > 0 && failures / toolish >= 0.25) return 'debug'
  let best: PhaseKind = 'other'
  let bestCount = 0
  for (const [kind, count] of tally) {
    if (kind === 'debug') continue
    if (count > bestCount) {
      best = kind
      bestCount = count
    }
  }
  return best
}
