// Client side of the built-in translation: batch the agent's messages, POST
// them to the local hbtv server (/api/translate), and keep the results in the
// browser so a re-render never re-requests the same text.

import { useCallback, useMemo, useRef, useState } from 'react'

export type Translatable = { id: string; text: string }

export interface TokenUsage {
  input: number
  output: number
  cacheRead: number
  calls: number
}

export interface TranslationState {
  /** translation keyed by event id */
  translations: Map<string, string>
  busy: boolean
  error?: string
  /** how many strings this session served from the disk cache */
  cached: number
  /** how many translations were brought back from an earlier visit on open */
  restored: number
  done: boolean
  /** strings that could not be translated after retrying, so the UI can say so */
  failed: number
  /** provider-reported token spend for this model, cumulative across sessions */
  usage?: TokenUsage
  /** items finished / queued for the current run, so the button can show a progress bar */
  progressDone: number
  progressTotal: number
}

/** Split a long message into request-sized batches while keeping ids paired. */
function batch(items: Translatable[], maxChars = 3500): Translatable[][] {
  const out: Translatable[][] = []
  let current: Translatable[] = []
  let size = 0
  for (const item of items) {
    if (size + item.text.length > maxChars && current.length) {
      out.push(current)
      current = []
      size = 0
    }
    current.push(item)
    size += item.text.length
  }
  if (current.length) out.push(current)
  return out
}

/** Map an item id to the text it translated, so a different trajectory that
 *  reuses the same positional ids (asst-1, asst-2 …) is not mistaken for one
 *  already translated. */
function fingerprint(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return `${text.length}:${h >>> 0}`
}

/** How many /api/translate requests the page keeps in flight. The server also
 *  fans out internally, so this stays small to avoid queueing at the gateway. */
const CLIENT_CONCURRENCY = 3

/** Older servers ignore `cacheOnly` and would translate every message on open.
 *  Ask once whether the running server can restore from disk without a call. */
let cacheRestoreKnown: Promise<boolean> | undefined
function canRestoreFromCache(): Promise<boolean> {
  cacheRestoreKnown ??= fetch('./api/capabilities')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => Boolean(data?.cacheRestore))
    .catch(() => false)
  return cacheRestoreKnown
}

export function useTranslator() {
  const [state, setState] = useState<TranslationState>({
    translations: new Map(),
    busy: false,
    cached: 0,
    restored: 0,
    done: false,
    failed: 0,
    progressDone: 0,
    progressTotal: 0,
  })
  // Injectable so the check compares against what was actually translated.
  const [prints, setPrints] = useState<Map<string, string>>(new Map())
  // Screens out a restore that lands while a translate run is in flight.
  const busyRef = useRef(false)
  // Bumped whenever the displayed trajectory changes or a new run starts, so a
  // slow restore for the previous trajectory cannot repaint the current one.
  const seq = useRef(0)

  const reset = useCallback(() => {
    seq.current += 1
    busyRef.current = false
    setState({
      translations: new Map(),
      busy: false,
      cached: 0,
      restored: 0,
      done: false,
      failed: 0,
      progressDone: 0,
      progressTotal: 0,
    })
    setPrints(new Map())
  }, [])

  /**
   * Bring back the translations this machine already holds for `items`, without
   * asking the model for anything. Called when a trajectory is opened, so a run
   * translated on an earlier visit (or under another model) reads in Chinese
   * straight away instead of needing the button again.
   */
  const restore = useCallback(async (items: Translatable[]) => {
    const eligible = items.filter((i) => i.text.trim() && !i.text.trim().startsWith('```'))
    if (!eligible.length || busyRef.current) return
    if (!(await canRestoreFromCache())) return
    const mine = ++seq.current
    try {
      const res = await fetch('./api/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ texts: eligible.map((i) => i.text), cacheOnly: true }),
      })
      if (!res.ok || busyRef.current || mine !== seq.current) return
      const data = await res.json()
      const translations = new Map<string, string>()
      const nextPrints = new Map<string, string>()
      eligible.forEach((item, i) => {
        const t = data.translations?.[i]
        if (typeof t === 'string' && t.trim()) {
          translations.set(item.id, t)
          nextPrints.set(item.id, fingerprint(item.text))
        }
      })
      if (!translations.size || mine !== seq.current) return
      setState((s) => ({
        ...s,
        translations,
        restored: translations.size,
        cached: translations.size,
        done: translations.size === eligible.length,
      }))
      setPrints(nextPrints)
    } catch {
      /* memory is best-effort: the Translate button still works */
    }
  }, [])

  const translate = useCallback(async (items: Translatable[]) => {
    // Skip prose we already translated, and code-only messages.
    const pending = items.filter(
      (i) => i.text.trim() && !i.text.trim().startsWith('```') && prints.get(i.id) === undefined,
    )
    if (!pending.length) {
      setState((s) => ({ ...s, done: true, failed: 0, progressDone: 0, progressTotal: 0 }))
      return
    }
    busyRef.current = true
    seq.current += 1
    setState((s) => ({
      ...s,
      busy: true,
      error: undefined,
      restored: 0,
      failed: 0,
      progressDone: 0,
      progressTotal: pending.length,
    }))
    const next = new Map(state.translations)
    const nextPrints = new Map(prints)
    let cached = 0
    let finished = 0
    let failed = 0
    let firstError: string | undefined
    let usage: TokenUsage | undefined = state.usage
    const groups = batch(pending)
    // Groups are independent requests; keep a few in flight so a long run is
    // bounded by the slowest group rather than by their sum.
    let cursor = 0
    const sendGroup = async (group: Translatable[]) => {
      const res = await fetch('./api/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ texts: group.map((g) => g.text) }),
      })
      if (!res.ok) {
        const detail = await res.text()
        throw new Error(`HTTP ${res.status} ${detail.slice(0, 200)}`)
      }
      const data = await res.json()
      cached += data.cached ?? 0
      group.forEach((item, i) => {
        const t = data.translations?.[i]
        if (typeof t === 'string' && t.trim()) {
          next.set(item.id, t)
          nextPrints.set(item.id, fingerprint(item.text))
        }
      })
      finished += group.length
      // The server reports cumulative usage per model; keep the newest.
      const reported: TokenUsage | undefined = data.total
        ? Object.values(data.total as Record<string, TokenUsage>).reduce(
            (a, b) => ({
              input: a.input + b.input,
              output: a.output + b.output,
              cacheRead: a.cacheRead + b.cacheRead,
              calls: a.calls + b.calls,
            }),
            { input: 0, output: 0, cacheRead: 0, calls: 0 },
          )
        : undefined
      if (reported) usage = reported
      setState((s) => ({
        ...s,
        translations: new Map(next),
        cached,
        usage,
        progressDone: finished,
        progressTotal: pending.length,
      }))
      setPrints(new Map(nextPrints))
    }
    /**
     * Translate one group, retrying smaller on failure. A failed request used to
     * abort the whole run, leaving the rest of the trajectory in English with no
     * visible reason; now only the strings that keep failing are counted as
     * missed, and the others still get translated.
     */
    const sendGroupSafe = async (group: Translatable[]): Promise<void> => {
      try {
        await sendGroup(group)
      } catch (e) {
        if (group.length > 1) {
          const mid = Math.ceil(group.length / 2)
          await sendGroupSafe(group.slice(0, mid))
          await sendGroupSafe(group.slice(mid))
          return
        }
        failed += 1
        finished += 1
        if (!firstError) firstError = String((e as Error).message || e)
        setState((s) => ({ ...s, progressDone: finished, progressTotal: pending.length }))
      }
    }
    const worker = async () => {
      for (;;) {
        const group = groups[cursor++]
        if (!group) return
        await sendGroupSafe(group)
      }
    }
    try {
      await Promise.all(
        Array.from({ length: Math.min(CLIENT_CONCURRENCY, groups.length) }, worker),
      )
      busyRef.current = false
      setState((s) => ({
        ...s,
        translations: new Map(next),
        cached,
        usage,
        busy: false,
        failed,
        done: failed === 0,
        error: failed ? `${failed} message(s) could not be translated: ${firstError ?? ''}` : undefined,
        progressDone: finished,
        progressTotal: pending.length,
      }))
      setPrints(new Map(nextPrints))
    } catch (e) {
      busyRef.current = false
      setState((s) => ({
        ...s,
        translations: new Map(next),
        cached,
        usage,
        busy: false,
        failed,
        done: false,
        error: String((e as Error).message || e),
        progressDone: finished,
        progressTotal: pending.length,
      }))
      setPrints(new Map(nextPrints))
    }
  }, [state.translations, state.usage, prints])

  return useMemo(() => ({ ...state, translate, reset, restore }), [state, translate, reset, restore])
}
