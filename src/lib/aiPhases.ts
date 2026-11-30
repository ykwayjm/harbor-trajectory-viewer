// Model-generated phase map: the agent's own progress messages are sent to the
// local server, which asks the model to group them into phases and name each
// one. Falls back silently — the keyword segmentation stays visible until (or
// unless) the AI version arrives.

import { useCallback, useMemo, useRef, useState } from 'react'
import type { Phase, PhaseKind } from './phases'

export interface AiPhase {
  from: number
  to: number
  kind: PhaseKind
  title: string
}

interface AiPhaseState {
  phases: AiPhase[]
  busy: boolean
  error?: string
  cached: boolean
  /** chapters sent in the current/last request, so the button can show a progress bar */
  progressDone: number
  progressTotal: number
}

export function useAiPhases() {
  const [state, setState] = useState<AiPhaseState>({
    phases: [],
    busy: false,
    cached: false,
    progressDone: 0,
    progressTotal: 0,
  })
  // Bumped whenever a different trajectory (or a new request) takes over, so a
  // slow answer for the previous run cannot land on the current one.
  const seq = useRef(0)

  const clear = useCallback(() => {
    seq.current += 1
    setState({
      phases: [],
      busy: false,
      cached: false,
      progressDone: 0,
      progressTotal: 0,
    })
  }, [])

  const generate = useCallback(async (chapters: string[], cacheOnly = false) => {
    if (!chapters.length) return
    const mine = ++seq.current
    if (!cacheOnly)
      setState((s) => ({ ...s, busy: true, error: undefined, progressDone: 0, progressTotal: chapters.length }))
    try {
      const res = await fetch('./api/phases', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chapters, cacheOnly }),
      })
      if (mine !== seq.current) return
      // 204: no cached segmentation yet — keep the keyword map.
      if (res.status === 204) {
        if (!cacheOnly) setState((s) => ({ ...s, busy: false, error: 'not cached' }))
        else
          setState({
            phases: [],
            busy: false,
            cached: false,
            progressDone: 0,
            progressTotal: 0,
          })
        return
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
      const data = await res.json()
      if (mine !== seq.current) return
      setState({
        phases: Array.isArray(data.phases) ? data.phases : [],
        busy: false,
        cached: Boolean(data.cached),
        progressDone: chapters.length,
        progressTotal: chapters.length,
      })
    } catch (e) {
      if (cacheOnly || mine !== seq.current) return
      setState((s) => ({
        ...s,
        busy: false,
        error: String((e as Error).message || e),
        progressDone: s.progressTotal,
      }))
    }
  }, [])

  const restore = useCallback((chapters: string[]) => generate(chapters, true), [generate])

  return useMemo(
    () => ({ ...state, generate, restore, clear }),
    [state, generate, restore, clear],
  )
}

/** Map model phases (indexing the chapter list) onto timeline event ranges. */
export function toTimelinePhases(
  ai: AiPhase[],
  chapterStarts: number[],
  eventCount: number,
  anchorIds: string[],
): Phase[] {
  return ai.flatMap((p, i) => {
    const start = chapterStarts[p.from] ?? 0
    const end = i === ai.length - 1 ? eventCount : chapterStarts[p.to] ?? eventCount
    if (end <= start) return []
    return [{
      kind: p.kind,
      summary: p.title,
      start,
      end,
      anchorId: anchorIds[start] ?? anchorIds[0] ?? '',
    }]
  })
}
