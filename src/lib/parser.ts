import type {
  AtifContent,
  AtifObservationResult,
  AtifStep,
  AtifToolCall,
  AtifTrajectory,
  ModifiedFile,
  ParsedTrajectory,
  SessionMeta,
  SessionStats,
  SubagentInfo,
  SubagentTrajectoryRef,
  TimelineEvent,
  ToolResult,
} from '../types'

let uid = 0
function nextId(prefix: string): string {
  uid += 1
  return `${prefix}-${uid}`
}

/**
 * Function names that represent a file modification we can render as a code
 * diff. ATIF tool names vary by agent; we accept the Claude-Code family (used
 * by Harbor's claude-code adapter) plus common variants from other agents.
 */
export const EDIT_TOOLS = new Set([
  'Edit',
  'MultiEdit',
  'Write',
  'NotebookEdit',
  'str_replace_editor',
  'str_replace_based_edit_tool',
  'file_write',
  'file_edit',
  'create_file',
  'edit_file',
])

/** Flatten a string-or-ContentPart[] message into text + an image count. */
export function flattenContent(content: AtifContent | undefined): {
  text: string
  images: number
} {
  if (content == null) return { text: '', images: 0 }
  if (typeof content === 'string') return { text: content, images: 0 }
  let images = 0
  const parts: string[] = []
  for (const item of content) {
    if (!item) continue
    if (item.type === 'text') parts.push(item.text ?? '')
    else if (item.type === 'image') images += 1
  }
  return { text: parts.join('\n'), images }
}

/** Recover a file path from a tool call's arguments across naming conventions. */
function filePathOf(input: Record<string, unknown>): string | undefined {
  const p =
    input.file_path ?? input.notebook_path ?? input.path ?? input.filename ?? input.file
  return typeof p === 'string' ? p : undefined
}

/** True when a tool call (by name or argument shape) edits a file. */
export function isEditCall(name: string, input: Record<string, unknown>): boolean {
  if (EDIT_TOOLS.has(name)) return true
  // Argument-shape fallback: a write/replace against an explicit path.
  const hasPath = filePathOf(input) !== undefined
  if (!hasPath) return false
  const hasContent = typeof input.content === 'string' || typeof input.file_text === 'string'
  const hasReplace =
    (typeof input.old_string === 'string' && typeof input.new_string === 'string') ||
    (typeof input.old_str === 'string' && typeof input.new_str === 'string')
  return hasContent || hasReplace
}

/**
 * Parse a single ATIF trajectory object into an ordered, normalized timeline
 * plus session metadata, stats, the list of modified files, and any embedded
 * subagent trajectories (for drill-down).
 */
export function parseTrajectory(traj: AtifTrajectory): ParsedTrajectory {
  uid = 0

  const events: TimelineEvent[] = []
  const agentExtra = (traj.agent?.extra ?? {}) as Record<string, unknown>
  const firstStr = (v: unknown): string | undefined =>
    Array.isArray(v) && typeof v[0] === 'string' ? v[0] : typeof v === 'string' ? v : undefined
  const meta: SessionMeta = {
    schemaVersion: traj.schema_version,
    sessionId: traj.session_id,
    trajectoryId: traj.trajectory_id,
    agentName: traj.agent?.name,
    agentVersion: traj.agent?.version,
    model: traj.agent?.model_name,
    cwd: firstStr(agentExtra.cwds) ?? firstStr(agentExtra.cwd),
    gitBranch: firstStr(agentExtra.git_branches) ?? firstStr(agentExtra.git_branch),
    notes: traj.notes,
  }
  const stats: SessionStats = {
    totalEvents: 0,
    userMessages: 0,
    assistantMessages: 0,
    toolCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    costUsd: 0,
  }
  const modifiedMap = new Map<string, ModifiedFile>()

  const steps = Array.isArray(traj.steps) ? traj.steps : []

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue
    if (step.timestamp) {
      if (!meta.firstTimestamp) meta.firstTimestamp = step.timestamp
      meta.lastTimestamp = step.timestamp
    }
    if (step.metrics) {
      stats.inputTokens += step.metrics.prompt_tokens ?? 0
      stats.outputTokens += step.metrics.completion_tokens ?? 0
      stats.cachedTokens += step.metrics.cached_tokens ?? 0
      stats.costUsd += step.metrics.cost_usd ?? 0
    }

    // Index observation results by their originating tool_call_id, and collect
    // any that aren't tied to a specific call (agent/system-level results).
    const resultByCall = new Map<string, ToolResult>()
    const looseResults = step.observation?.results?.filter((r) => {
      if (r && typeof r.source_call_id === 'string') {
        const { text, images } = flattenContent(r.content)
        resultByCall.set(r.source_call_id, {
          content: text,
          // ATIF has no per-result error flag; infer nothing here.
          isError: false,
          images,
        })
        return false
      }
      return true
    })

    if (step.source === 'system') {
      const { text } = flattenContent(step.message)
      const refs = collectRefs(step)
      events.push({
        kind: 'system',
        id: nextId('sys'),
        text: text.trim() ? text : '(system step)',
        stepId: step.step_id,
        timestamp: step.timestamp,
        contextManagement: step.extra?.context_management,
        subagentRefs: refs.length ? refs : undefined,
      })
      // System steps may still carry non-ref observation content.
      emitLooseResults(events, looseResults, step)
      continue
    }

    if (step.source === 'user') {
      const { text, images } = flattenContent(step.message)
      if (text.trim() || images > 0) {
        stats.userMessages += 1
        events.push({
          kind: 'user-text',
          id: nextId('user'),
          uuid: `step-${step.step_id}`,
          text,
          images,
          stepId: step.step_id,
          timestamp: step.timestamp,
        })
      }
      emitLooseResults(events, looseResults, step)
      continue
    }

    // agent step: reasoning → message text → tool calls → loose results
    if (step.reasoning_content && step.reasoning_content.trim()) {
      events.push({
        kind: 'thinking',
        id: nextId('think'),
        text: step.reasoning_content,
        stepId: step.step_id,
        timestamp: step.timestamp,
      })
    }

    const { text, images } = flattenContent(step.message)
    if (text.trim() || images > 0) {
      stats.assistantMessages += 1
      events.push({
        kind: 'assistant-text',
        id: nextId('asst'),
        uuid: `step-${step.step_id}`,
        text,
        images,
        stepId: step.step_id,
        timestamp: step.timestamp,
        model: step.model_name,
        reasoningEffort:
          step.reasoning_effort != null ? String(step.reasoning_effort) : undefined,
      })
    }

    const calls: AtifToolCall[] = Array.isArray(step.tool_calls) ? step.tool_calls : []
    for (const call of calls) {
      if (!call) continue
      stats.toolCalls += 1
      const input = (call.arguments || {}) as Record<string, unknown>
      const fp = filePathOf(input)
      const eventId = nextId('tool')
      const edit = isEditCall(call.function_name, input)
      events.push({
        kind: 'tool-call',
        id: eventId,
        toolCallId: call.tool_call_id,
        name: call.function_name,
        input,
        result: call.tool_call_id ? resultByCall.get(call.tool_call_id) : undefined,
        stepId: step.step_id,
        timestamp: step.timestamp,
        filePath: edit ? fp : undefined,
      })
      if (edit && fp) {
        const existing = modifiedMap.get(fp)
        if (existing) existing.edits += 1
        else modifiedMap.set(fp, { path: fp, firstEventId: eventId, edits: 1 })
      }
    }

    emitLooseResults(events, looseResults, step)
  }

  stats.totalEvents = events.length

  // Prefer explicit final_metrics for the aggregate totals when present.
  const fm = traj.final_metrics
  if (fm) {
    if (typeof fm.total_prompt_tokens === 'number') stats.inputTokens = fm.total_prompt_tokens
    if (typeof fm.total_completion_tokens === 'number')
      stats.outputTokens = fm.total_completion_tokens
    if (typeof fm.total_cached_tokens === 'number') stats.cachedTokens = fm.total_cached_tokens
    if (typeof fm.total_cost_usd === 'number') stats.costUsd = fm.total_cost_usd
  }

  const subagents: SubagentInfo[] = (traj.subagent_trajectories ?? []).map((sub, index) => ({
    index,
    trajectoryId: sub.trajectory_id,
    sessionId: sub.session_id,
    agentName: sub.agent?.name,
    agentVersion: sub.agent?.version,
    stepCount: Array.isArray(sub.steps) ? sub.steps.length : 0,
  }))

  return {
    events,
    meta,
    stats,
    modifiedFiles: [...modifiedMap.values()],
    subagents,
    parseErrors: 0,
  }
}

/** Gather every subagent_trajectory_ref across a step's observation results. */
function collectRefs(step: AtifStep): SubagentTrajectoryRef[] {
  const refs: SubagentTrajectoryRef[] = []
  for (const r of step.observation?.results ?? []) {
    if (r?.subagent_trajectory_ref?.length) refs.push(...r.subagent_trajectory_ref)
  }
  return refs
}

/** Emit observation results that weren't tied to a tool call as their own events. */
function emitLooseResults(
  events: TimelineEvent[],
  loose: AtifObservationResult[] | undefined,
  step: AtifStep,
) {
  if (!loose) return
  for (const r of loose) {
    if (!r) continue
    const refs = r.subagent_trajectory_ref
    const { text, images } = flattenContent(r.content)
    // A system step already surfaces its refs on the SystemEvent.
    if (step.source === 'system' && refs?.length && !text.trim() && images === 0) continue
    if (!text.trim() && images === 0 && !refs?.length) continue
    events.push({
      kind: 'observation',
      id: nextId('obs'),
      text,
      images,
      subagentRefs: refs?.length ? refs : undefined,
      stepId: step.step_id,
      timestamp: step.timestamp,
    })
  }
}

/**
 * Parse a raw JSON string into an ATIF trajectory. Tolerates a leading BOM and
 * trailing whitespace. Throws on invalid JSON or a shape that isn't ATIF-like.
 */
export function parseRaw(raw: string): { root: AtifTrajectory } {
  const trimmed = raw.replace(/^﻿/, '').trim()
  const obj = JSON.parse(trimmed)
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('Not an ATIF trajectory object.')
  }
  if (!Array.isArray((obj as AtifTrajectory).steps)) {
    throw new Error('Missing a "steps" array — is this an ATIF trajectory?')
  }
  return { root: obj as AtifTrajectory }
}

/** Follow a path of subagent indices from the root to the displayed trajectory. */
export function resolveTrajectory(
  root: AtifTrajectory,
  path: number[],
): AtifTrajectory | null {
  let cur: AtifTrajectory = root
  for (const idx of path) {
    const next = cur.subagent_trajectories?.[idx]
    if (!next) return null
    cur = next
  }
  return cur
}
