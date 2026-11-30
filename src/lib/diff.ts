import { diffLines } from 'diff'
import type { TimelineEvent, ToolCallEvent } from '../types'
import { isEditCall } from './parser'

export interface DiffRow {
  type: 'add' | 'del' | 'ctx'
  /** old-file line number (undefined for additions) */
  oldNo?: number
  /** new-file line number (undefined for deletions) */
  newNo?: number
  text: string
}

/** A row in the side-by-side (split) view: left = old side, right = new side. */
export interface SplitRow {
  left?: DiffRow
  right?: DiffRow
}

export interface FileDiff {
  filePath: string
  /** short label describing the operation */
  label: string
  language?: string
  rows: DiffRow[]
  added: number
  removed: number
  /** true when this represents a brand new / fully-overwritten file */
  isFullFile: boolean
}

function guessLanguage(path: string | undefined): string | undefined {
  if (!path) return undefined
  const ext = path.split('.').pop()?.toLowerCase()
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    json: 'json',
    py: 'python',
    rb: 'ruby',
    go: 'go',
    rs: 'rust',
    java: 'java',
    kt: 'kotlin',
    c: 'c',
    h: 'c',
    cpp: 'cpp',
    cc: 'cpp',
    cs: 'csharp',
    php: 'php',
    swift: 'swift',
    sh: 'bash',
    bash: 'bash',
    zsh: 'bash',
    yml: 'yaml',
    yaml: 'yaml',
    toml: 'ini',
    md: 'markdown',
    html: 'xml',
    xml: 'xml',
    css: 'css',
    scss: 'scss',
    sql: 'sql',
  }
  return ext ? map[ext] : undefined
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function pathOf(input: Record<string, unknown>): string {
  return (
    str(input.file_path) ||
    str(input.notebook_path) ||
    str(input.path) ||
    str(input.filename) ||
    str(input.file)
  )
}

interface ReplacePair {
  old: string
  new: string
  all: boolean
}

type EditOp =
  | { kind: 'write'; content: string }
  | { kind: 'replace'; pairs: ReplacePair[] }
  | null

/**
 * Normalize a file-editing tool call into either a full overwrite or a set of
 * find/replace pairs, tolerating the differing argument conventions used across
 * ATIF-producing agents (Claude Code, OpenHands' str_replace_editor, etc.).
 */
export function editOpOf(name: string, input: Record<string, unknown>): EditOp {
  // Full-file writes.
  if (name === 'Write' || name === 'file_write' || name === 'create_file') {
    return { kind: 'write', content: str(input.content) || str(input.file_text) }
  }
  if (name === 'NotebookEdit') {
    return { kind: 'write', content: str(input.new_source) }
  }

  // MultiEdit: a list of sequential replacements.
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    const pairs = input.edits.map((raw) => {
      const e = raw as { old_string?: string; new_string?: string; replace_all?: boolean }
      return { old: e.old_string ?? '', new: e.new_string ?? '', all: Boolean(e.replace_all) }
    })
    return { kind: 'replace', pairs }
  }

  // str_replace_editor (OpenHands / Anthropic text editor tool) dispatches on a
  // `command` argument.
  if (input.command === 'create') {
    return { kind: 'write', content: str(input.file_text) || str(input.content) }
  }

  // Generic replace, across both naming conventions.
  const old = str(input.old_string) || str(input.old_str)
  const neu = str(input.new_string) || str(input.new_str)
  if (old || neu) {
    return { kind: 'replace', pairs: [{ old, new: neu, all: Boolean(input.replace_all) }] }
  }

  // A bare content payload against a known path → treat as a write.
  const content = str(input.content) || str(input.file_text)
  if (content && pathOf(input)) return { kind: 'write', content }

  return null
}

/** Split into lines without producing a trailing empty element for a final \n. */
function splitLines(s: string): string[] {
  if (s === '') return []
  const parts = s.split('\n')
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop()
  return parts
}

/**
 * Build diff rows from an old/new string pair using jsdiff line diffing.
 * `startOld` / `startNew` set the first line number so aggregated diffs seeded
 * from a full-file read show the file's real line numbers.
 */
function buildRows(
  oldStr: string,
  newStr: string,
  startOld = 1,
  startNew = 1,
): {
  rows: DiffRow[]
  added: number
  removed: number
} {
  const parts = diffLines(oldStr, newStr)
  const rows: DiffRow[] = []
  let oldNo = startOld
  let newNo = startNew
  let added = 0
  let removed = 0

  for (const part of parts) {
    const lines = splitLines(part.value)
    if (part.added) {
      for (const line of lines) {
        rows.push({ type: 'add', newNo, text: line })
        newNo += 1
        added += 1
      }
    } else if (part.removed) {
      for (const line of lines) {
        rows.push({ type: 'del', oldNo, text: line })
        oldNo += 1
        removed += 1
      }
    } else {
      for (const line of lines) {
        rows.push({ type: 'ctx', oldNo, newNo, text: line })
        oldNo += 1
        newNo += 1
      }
    }
  }
  return { rows, added, removed }
}

/**
 * Convert unified diff rows into aligned side-by-side rows: deletions on the
 * left, additions on the right, context on both.
 */
export function toSplitRows(rows: DiffRow[]): SplitRow[] {
  const out: SplitRow[] = []
  let i = 0
  while (i < rows.length) {
    const row = rows[i]
    if (row.type === 'ctx') {
      out.push({ left: row, right: row })
      i += 1
      continue
    }
    const dels: DiffRow[] = []
    const adds: DiffRow[] = []
    while (i < rows.length && rows[i].type === 'del') dels.push(rows[i++])
    while (i < rows.length && rows[i].type === 'add') adds.push(rows[i++])
    const max = Math.max(dels.length, adds.length)
    for (let k = 0; k < max; k++) {
      out.push({ left: dels[k], right: adds[k] })
    }
  }
  return out
}

/** Turn a single file-editing tool call into a renderable FileDiff (or null). */
export function buildFileDiff(
  toolName: string,
  input: Record<string, unknown>,
): FileDiff | null {
  const filePath = pathOf(input)
  const language = guessLanguage(filePath)
  const op = editOpOf(toolName, input)
  if (!op) return null

  if (op.kind === 'write') {
    const { rows, added } = buildRows('', op.content)
    return {
      filePath,
      label: `${toolName} (new / overwritten file)`,
      language,
      rows,
      added,
      removed: 0,
      isFullFile: true,
    }
  }

  const allRows: DiffRow[] = []
  let added = 0
  let removed = 0
  op.pairs.forEach((p, i) => {
    const r = buildRows(p.old, p.new)
    if (i > 0) allRows.push({ type: 'ctx', text: '⋯' })
    allRows.push(...r.rows)
    added += r.added
    removed += r.removed
  })
  const label =
    op.pairs.length > 1 ? `${toolName} (${op.pairs.length} edits)` : toolName
  return { filePath, label, language, rows: allRows, added, removed, isFullFile: false }
}

// ---------------------------------------------------------------------------
// Unified-diff parsing (verifier/model_patch.diff)
//
// When a job ships a canonical patch (e.g. Harbor's verifier/model_patch.diff),
// we prefer showing it verbatim over reconstructing edits from tool calls. The
// parser emits the same FileHistory[] shape the Diffs tab already renders, so
// the UI is unchanged.
// ---------------------------------------------------------------------------

/** Strip a git `a/`/`b/` prefix and surrounding quotes; `/dev/null` → ''. */
function stripDiffPath(p: string): string {
  let s = p.trim()
  if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1)
  if (s === '/dev/null') return ''
  if (s.startsWith('a/') || s.startsWith('b/')) s = s.slice(2)
  return s
}

interface PatchFile {
  path: string
  rows: DiffRow[]
  added: number
  removed: number
  isNewFile: boolean
  hunks: number
}

function newPatchFile(path = ''): PatchFile {
  return { path, rows: [], added: 0, removed: 0, isNewFile: false, hunks: 0 }
}

/**
 * Parse a unified/git diff into FileHistory[] (one history per file, a single
 * version each). Tolerates both `diff --git` sections and bare `---`/`+++`
 * unified diffs, file creations/deletions, and multiple hunks per file.
 */
export function parseUnifiedDiff(text: string): FileHistory[] {
  const lines = text.split('\n')
  const histories: FileHistory[] = []
  let cur: PatchFile | null = null
  let oldNo = 0
  let newNo = 0
  let inHunk = false

  const flush = () => {
    if (cur && (cur.hunks > 0 || cur.path)) {
      const version: FileVersion = {
        index: 0,
        external: false,
        firstEventId: `patch-${cur.path || histories.length}`,
        editIds: [],
        rows: cur.rows,
        added: cur.added,
        removed: cur.removed,
        isFullFile: cur.isNewFile,
      }
      histories.push({
        path: cur.path,
        language: guessLanguage(cur.path),
        versions: [version],
        editCount: 1,
        added: cur.added,
        removed: cur.removed,
      })
    }
    cur = null
  }

  for (const raw of lines) {
    if (raw.startsWith('diff --git')) {
      flush()
      const m = raw.match(/^diff --git a\/(.+?) b\/(.+)$/)
      cur = newPatchFile(m ? m[2] : '')
      inHunk = false
      continue
    }
    if (raw.startsWith('new file mode')) {
      if (cur) cur.isNewFile = true
      continue
    }
    if (raw.startsWith('--- ')) {
      // A new `---` after a completed file (bare unified diff, no `diff --git`).
      if (cur && cur.hunks > 0) flush()
      if (!cur) cur = newPatchFile()
      if (stripDiffPath(raw.slice(4)) === '') cur.isNewFile = true
      inHunk = false
      continue
    }
    if (raw.startsWith('+++ ')) {
      if (!cur) cur = newPatchFile()
      const p = stripDiffPath(raw.slice(4))
      if (p) cur.path = p // authoritative new-side path (handles renames/creates)
      inHunk = false
      continue
    }
    if (raw.startsWith('@@')) {
      const m = raw.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
      if (m && cur) {
        oldNo = Number(m[1])
        newNo = Number(m[2])
        if (cur.hunks > 0) cur.rows.push({ type: 'ctx', text: '⋯' })
        cur.hunks++
        inHunk = true
      }
      continue
    }
    if (!cur || !inHunk) continue

    const tag = raw[0]
    const content = raw.slice(1)
    if (tag === '+') {
      cur.rows.push({ type: 'add', newNo, text: content })
      newNo++
      cur.added++
    } else if (tag === '-') {
      cur.rows.push({ type: 'del', oldNo, text: content })
      oldNo++
      cur.removed++
    } else if (tag === ' ') {
      cur.rows.push({ type: 'ctx', oldNo, newNo, text: content })
      oldNo++
      newNo++
    } else if (tag === '\\') {
      // "\ No newline at end of file" — ignore.
    } else {
      // Blank line or unrecognized content: the hunk has ended.
      inHunk = false
    }
  }
  flush()
  return histories
}

// ---------------------------------------------------------------------------
// Per-file aggregation (Diffs tab)
//
// Instead of one card per edit event, reconstruct each file's content by
// chaining its edits and show a single net diff per file. When an edit's
// old_string can no longer be found in our reconstruction, we treat it as an
// external/destructive change and open a new version (v1, v2, …).
// ---------------------------------------------------------------------------

/** A single reconstructed version of a file (between destructive changes). */
export interface FileVersion {
  index: number
  external: boolean
  firstEventId: string
  editIds: string[]
  rows: DiffRow[]
  added: number
  removed: number
  isFullFile: boolean
}

export interface FileHistory {
  path: string
  language?: string
  versions: FileVersion[]
  editCount: number
  added: number
  removed: number
}

export interface AggregatedDiffs {
  histories: FileHistory[]
  /** edit event id → DOM anchor id of the version card that contains it */
  anchorByEvent: Map<string, string>
}

/**
 * Recover file text (and its real starting line number) from a Read result
 * whose lines look like `<lineno>\t<content>` (Claude-Code style).
 */
interface ReadSeed {
  text: string
  /** number of content lines recovered */
  lines: number
  /** whether the read started at line 1 (safe baseline for split detection) */
  fromTop: boolean
  /** real line number of the first recovered line */
  startLine: number
}

function parseReadContent(raw: string): ReadSeed {
  const rawLines = raw.split('\n')
  const out: string[] = []
  let firstNo: number | undefined
  for (const line of rawLines) {
    const m = line.match(/^\s*(\d+)\t(.*)$/)
    if (!m) continue
    if (firstNo === undefined) firstNo = Number(m[1])
    out.push(m[2])
  }
  const startLine = firstNo ?? 1
  return { text: out.join('\n'), lines: out.length, fromTop: startLine === 1, startLine }
}

function replaceIn(doc: string, oldStr: string, newStr: string, all: boolean): string {
  if (oldStr === '') return doc
  if (all) return doc.split(oldStr).join(newStr)
  const idx = doc.indexOf(oldStr)
  if (idx === -1) return doc
  return doc.slice(0, idx) + newStr + doc.slice(idx + oldStr.length)
}

/**
 * Collapse long runs of unchanged context into a single `⋯` marker, keeping a
 * few lines around each change — the usual unified-diff hunk behavior.
 */
function collapseContext(rows: DiffRow[], context = 3): DiffRow[] {
  const keep = new Array(rows.length).fill(false)
  let hasChange = false
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].type !== 'ctx') {
      hasChange = true
      for (let j = Math.max(0, i - context); j <= Math.min(rows.length - 1, i + context); j++) {
        keep[j] = true
      }
    }
  }
  if (!hasChange) return rows
  const out: DiffRow[] = []
  let gapping = false
  for (let i = 0; i < rows.length; i++) {
    if (keep[i]) {
      out.push(rows[i])
      gapping = false
    } else if (!gapping) {
      out.push({ type: 'ctx', text: '⋯' })
      gapping = true
    }
  }
  return out
}

function makeVersion(
  base: string,
  doc: string,
  index: number,
  external: boolean,
  firstEventId: string,
  editIds: string[],
  startLine: number,
): FileVersion {
  const { rows, added, removed } = buildRows(base, doc, startLine, startLine)
  return {
    index,
    external,
    firstEventId,
    editIds,
    rows: collapseContext(rows),
    added,
    removed,
    isFullFile: base === '',
  }
}

/**
 * Reconstruct every edited file into one (or more) net-diff versions and build
 * a lookup from each edit event to the version card that should be scrolled to.
 */
export function buildFileHistories(events: TimelineEvent[]): AggregatedDiffs {
  const editsByPath = new Map<string, ToolCallEvent[]>()
  const seedByPath = new Map<string, ReadSeed>()
  const firstEditOrder = new Map<string, number>()
  const readsByPath = new Map<string, { order: number; parsed: ReadSeed }[]>()

  events.forEach((ev, order) => {
    if (ev.kind !== 'tool-call') return
    const call = ev
    const path = pathOf(call.input)
    if (!path) return
    const isRead = /read|view|cat|open/i.test(call.name)
    if (isRead && call.result?.content && !call.result.isError) {
      const parsed = parseReadContent(call.result.content)
      if (parsed.lines > 0) {
        const list = readsByPath.get(path) ?? []
        list.push({ order, parsed })
        readsByPath.set(path, list)
      }
      return
    }
    if (isEditCall(call.name, call.input)) {
      if (!editsByPath.has(path)) {
        editsByPath.set(path, [])
        firstEditOrder.set(path, order)
      }
      editsByPath.get(path)!.push(call)
    }
  })

  // Pick the best seed before the first edit: prefer a full-from-top read.
  for (const [path, firstOrder] of firstEditOrder) {
    const reads = (readsByPath.get(path) ?? []).filter(
      (r) => r.order < firstOrder && r.parsed.text,
    )
    let fromTop: ReadSeed | undefined
    let widest: ReadSeed | undefined
    for (const r of reads) {
      if (r.parsed.fromTop) fromTop = r.parsed
      if (!widest || r.parsed.lines > widest.lines) widest = r.parsed
    }
    const best = fromTop ?? widest
    if (best) seedByPath.set(path, best)
  }

  const histories: FileHistory[] = []
  const anchorByEvent = new Map<string, string>()

  for (const [path, edits] of editsByPath) {
    const language = guessLanguage(path)
    const seed = seedByPath.get(path)
    let seeded = Boolean(seed?.fromTop)
    let doc = seed?.text ?? ''
    let versionStart = doc
    let versionStartLine = seed?.startLine ?? 1
    let versionExternal = false
    let versionEditIds: string[] = []
    let versionFirstEventId = edits[0].id
    const versions: FileVersion[] = []

    const closeVersion = () => {
      versions.push(
        makeVersion(
          versionStart,
          doc,
          versions.length,
          versionExternal,
          versionFirstEventId,
          versionEditIds,
          versionStartLine,
        ),
      )
    }

    for (const e of edits) {
      const op = editOpOf(e.name, e.input)
      if (!op) continue
      if (versionEditIds.length === 0) versionFirstEventId = e.id
      versionEditIds.push(e.id)

      if (op.kind === 'write') {
        doc = op.content
        continue
      }

      for (const pair of op.pairs) {
        if (pair.old !== '' && doc.includes(pair.old)) {
          doc = replaceIn(doc, pair.old, pair.new, pair.all)
        } else if (seeded && pair.old !== '') {
          closeVersion()
          seeded = false
          versionStart = pair.old
          doc = pair.new
          versionStartLine = 1
          versionExternal = true
          versionEditIds = [e.id]
          versionFirstEventId = e.id
        } else {
          versionStart += (versionStart ? '\n' : '') + pair.old
          doc += (doc ? '\n' : '') + pair.new
        }
      }
    }
    closeVersion()

    for (const v of versions) {
      const anchor = `diff-${v.firstEventId}`
      for (const id of v.editIds) anchorByEvent.set(id, anchor)
    }

    const added = versions.reduce((n, v) => n + v.added, 0)
    const removed = versions.reduce((n, v) => n + v.removed, 0)
    histories.push({ path, language, versions, editCount: edits.length, added, removed })
  }

  return { histories, anchorByEvent }
}
