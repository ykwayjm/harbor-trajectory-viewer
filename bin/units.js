// Build the ordered "annotation units" from a raw ATIF trajectory. This MUST
// mirror the normalized event ordering and tool-call clustering used by the web
// viewer (src/lib/parser.ts + src/components/Timeline.tsx) so that unit ids line
// up:
//   - text units are keyed by `step-<step_id>`, reasoning units by `reason-<step_id>`
//   - cluster units are keyed by the FIRST tool_call_id in a run of consecutive
//     tool calls (a run is broken by any user/agent text or reasoning block)

/** Flatten a string-or-ContentPart[] message into plain text. */
function flatten(content) {
  if (content == null) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n')
  }
  return ''
}

/** @returns {Array<object>} ordered annotation units with empty fields to fill */
export function buildUnits(raw) {
  let traj
  try {
    traj = JSON.parse(raw)
  } catch {
    return []
  }
  const steps = Array.isArray(traj?.steps) ? traj.steps : []

  // 1) Flatten into ordered markers, matching the viewer's emission order.
  //    marker kinds: {k:'text', id, role, text} | {k:'break'} | {k:'tool', id, name}
  const markers = []
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue
    const id = `step-${step.step_id}`

    if (step.source === 'system') {
      // System steps break a tool-call run but aren't annotatable text units.
      markers.push({ k: 'break' })
      continue
    }

    if (step.source === 'user') {
      const text = flatten(step.message)
      if (text.trim()) markers.push({ k: 'text', id, role: 'user', text })
      else markers.push({ k: 'break' })
      continue
    }

    // agent: reasoning → text → tool calls. Reasoning is a text unit of its own
    // (`reason-<step_id>`) so reasoning-only agents — DeepSeek writes no plain
    // message at all, and Gemini/Qwen put their narration in this field — are
    // still annotatable and translatable.
    if (step.reasoning_content && String(step.reasoning_content).trim()) {
      markers.push({ k: 'text', id: `reason-${step.step_id}`, role: 'reasoning', text: String(step.reasoning_content) })
    }
    const text = flatten(step.message)
    if (text.trim()) markers.push({ k: 'text', id, role: 'assistant', text })

    const calls = Array.isArray(step.tool_calls) ? step.tool_calls : []
    for (const c of calls) {
      if (c) markers.push({ k: 'tool', id: c.tool_call_id, name: c.function_name })
    }
  }

  // 2) Emit units: consecutive 'tool' markers collapse into one cluster unit.
  const units = []
  let cluster = null
  const flush = () => {
    if (cluster) {
      units.push({
        type: 'cluster',
        id: cluster.id,
        tools: cluster.tools,
        count: cluster.tools.length,
        summary: '',
      })
      cluster = null
    }
  }
  for (const m of markers) {
    if (m.k === 'tool') {
      if (!cluster) cluster = { id: m.id, tools: [] }
      cluster.tools.push(m.name)
    } else if (m.k === 'text') {
      flush()
      units.push({
        type: 'text',
        id: m.id,
        role: m.role,
        original: m.text,
        translation: '',
      })
    } else {
      // a break (reasoning / system / empty user) ends a cluster run
      flush()
    }
  }
  flush()
  return units
}
