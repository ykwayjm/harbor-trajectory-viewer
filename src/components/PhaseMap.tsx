import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Phase } from '../lib/phases'
import { useI18n } from '../lib/i18n'

/**
 * A vertical map of the whole run. Phases are plain blocks with a small gap
 * between them; the thumb follows the reading position and can be dragged to
 * scrub, and the list below jumps to a phase.
 */
const LABEL_HEIGHT = 17

interface PositionedBlock<T> {
  item: T
  topPx: number | null
  offsetPct: number
}

/**
 * Resolve vertical label positions in pixels so adjacent labels never overlap,
 * while staying as close as possible to each block's proportional offset.
 */
function resolveLabelPositions<T extends { key: string; share: number }>(
  blocks: Array<T & { offset: number }>,
  height: number,
  activeKey: string,
): PositionedBlock<T & { offset: number }>[] {
  if (!blocks.length) return []
  if (height <= 0) {
    return blocks.map((item) => ({ item, topPx: null, offsetPct: item.offset }))
  }

  const maxCount = Math.max(1, Math.floor(height / LABEL_HEIGHT))
  let visible = blocks
  if (blocks.length > maxCount) {
    const keep = new Set<string>()
    if (activeKey) keep.add(activeKey)
    const bySize = [...blocks].sort((a, b) => b.share - a.share)
    for (const b of bySize) {
      if (keep.size >= maxCount) break
      keep.add(b.key)
    }
    visible = blocks.filter((b) => keep.has(b.key))
  }

  const maxTop = Math.max(0, height - LABEL_HEIGHT)
  const ys = visible.map((b) => Math.min(maxTop, (b.offset / 100) * height))
  for (let i = 1; i < ys.length; i++) {
    if (ys[i] < ys[i - 1] + LABEL_HEIGHT) {
      ys[i] = ys[i - 1] + LABEL_HEIGHT
    }
  }
  if (ys[ys.length - 1] > maxTop) {
    ys[ys.length - 1] = maxTop
    for (let i = ys.length - 2; i >= 0; i--) {
      if (ys[i] > ys[i + 1] - LABEL_HEIGHT) {
        ys[i] = Math.max(0, ys[i + 1] - LABEL_HEIGHT)
      }
    }
  }

  return visible.map((item, i) => ({
    item,
    topPx: ys[i],
    offsetPct: item.offset,
  }))
}

export default function PhaseMap({
  phases,
  total,
  containerRef,
}: {
  phases: Phase[]
  /** number of timeline events, so phase ranges map to proportions */
  total: number
  containerRef: React.RefObject<HTMLDivElement | null>
}) {
  const { t } = useI18n()
  const trackRef = useRef<HTMLDivElement>(null)
  const labelsRef = useRef<HTMLDivElement>(null)
  const [progress, setProgress] = useState(0)
  const [labelsHeight, setLabelsHeight] = useState(0)

  useEffect(() => {
    const el = labelsRef.current
    if (!el) return
    const update = () => setLabelsHeight(el.clientHeight)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [phases.length])

  // Follow the scroll position of the page; the reader may also jump elsewhere.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onScroll = () => {
      const max = el.scrollHeight - el.clientHeight
      setProgress(max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0)
    }
    onScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      el.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [containerRef])

  const scrubTo = useCallback(
    (ratio: number, smooth: boolean) => {
      const el = containerRef.current
      if (!el) return
      const max = el.scrollHeight - el.clientHeight
      el.scrollTo({ top: Math.max(0, Math.min(1, ratio)) * max, behavior: smooth ? 'smooth' : 'auto' })
    },
    [containerRef],
  )

  // Drag the thumb: pointer capture keeps the drag alive outside the track.
  const dragging = useRef(false)
  const onPointerDown = (e: React.PointerEvent) => {
    dragging.current = true
    const track = trackRef.current
    try {
      track?.setPointerCapture(e.pointerId)
    } catch {
      /* capture is best-effort; dragging still works inside the track */
    }
    const rect = track?.getBoundingClientRect()
    if (rect) scrubTo((e.clientY - rect.top) / rect.height, false)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect) return
    if (dragging.current) scrubTo((e.clientY - rect.top) / rect.height, false)
  }
  const onPointerUp = (e: React.PointerEvent) => {
    dragging.current = false
    try {
      trackRef.current?.releasePointerCapture(e.pointerId)
    } catch {
      /* released already */
    }
  }

  const blocks = useMemo(
    () =>
      phases.map((p, i) => ({
        phase: p,
        label: p.summary || t(`phase.${p.kind}`),
        // Proportional share of the run, with a floor so no block disappears.
        share: Math.max((p.end - p.start) / total, 0.004),
        key: `${i}-${p.start}`,
      })),
    [phases, total, t],
  )

  // Nearest phase to the reading position, highlighted in the list below.
  const activeKey = useMemo(() => {
    const index = Math.min(total - 1, Math.floor(progress * total))
    const hit = phases.findIndex((p) => index >= p.start && index < p.end)
    return hit >= 0 ? `${hit}-${phases[hit].start}` : ''
  }, [phases, progress, total])

  // Each label sits at the same vertical fraction as its block, so the two
  // columns line up. Offsets come from the same shares the track uses.
  const laidOut = useMemo(() => {
    const totalShare = blocks.reduce((sum, b) => sum + b.share, 0) || 1
    let cursor = 0
    const withOffsets = blocks.map((b) => {
      const offset = (cursor / totalShare) * 100
      cursor += b.share
      return { ...b, offset }
    })
    return resolveLabelPositions(withOffsets, labelsHeight, activeKey)
  }, [blocks, labelsHeight, activeKey])

  if (!phases.length) return null

  return (
    <aside className="phasemap" aria-label={t('phasemap.label')}>
      <div className="phasemap-grid">
        <div
          className="phasemap-track"
          ref={trackRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {blocks.map((b) => (
            <button
              key={b.key}
              className="phasemap-block"
              style={{ flexGrow: b.share }}
              title={b.label}
              aria-label={b.label}
              onClick={() => scrubTo(b.phase.start / total, false)}
            />
          ))}
          <div className="phasemap-thumb" style={{ top: `calc(${progress * 100}% - 2px)` }} />
        </div>
        <div className="phasemap-labels" ref={labelsRef}>
          {laidOut.map(({ item: b, topPx, offsetPct }) => (
            <button
              key={b.key}
              className={`phasemap-label${activeKey === b.key ? ' active' : ''}`}
              style={{ top: topPx !== null ? `${topPx}px` : `${offsetPct}%` }}
              title={b.label}
              onClick={() => scrubTo(b.phase.start / total, false)}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </aside>
  )
}
