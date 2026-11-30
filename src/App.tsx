import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronsLeft } from 'lucide-react'
import type { AtifTrajectory, JobInfo, SubagentInfo, TimelineEvent } from './types'
import { parseRaw, parseTrajectory, resolveTrajectory } from './lib/parser'
import { readLocalJobs, type LocalJob } from './lib/localJobs'
import { segmentPhases, chaptersOf } from './lib/phases'
import SettingsPanel from './components/SettingsPanel'
import { useAiPhases, toTimelinePhases } from './lib/aiPhases'
import { useTranslator, type Translatable } from './lib/translate'
import { buildFileHistories, parseUnifiedDiff } from './lib/diff'
import {
  emptyIndex,
  indexAnnotations,
  parseAnnotations,
  type AnnotationIndex,
} from './lib/annotations'
import { useI18n } from './lib/i18n'
import { applyTheme, resolveTheme, saveTheme, type Theme } from './lib/theme'
import { NavContext } from './nav'
import Uploader from './components/Uploader'
import Sidebar from './components/Sidebar'
import TopBar, { type Tab } from './components/TopBar'
import Timeline from './components/Timeline'
import PhaseMap from './components/PhaseMap'
import DiffsTab from './components/DiffsTab'
import type { DiffMode } from './components/DiffView'

/** The prose translation works on: the agent's messages, the user's prompts,
 *  and reasoning (reasoning-only agents write no plain message at all). */
function translatableItems(events: TimelineEvent[]): Translatable[] {
  return events.flatMap((e) => {
    if (e.kind === 'thinking' && e.text.trim()) return [{ id: e.id, text: e.text }]
    if ((e.kind === 'assistant-text' || e.kind === 'user-text') && e.text.trim())
      return [{ id: e.id, text: e.text }]
    return []
  })
}

export default function App() {
  const { t } = useI18n()
  const [root, setRoot] = useState<AtifTrajectory | null>(null)
  const [fileName, setFileName] = useState<string | undefined>()
  const [annRaw, setAnnRaw] = useState<string | null>(null)
  const [patchRaw, setPatchRaw] = useState<string | null>(null)
  const [error, setError] = useState<string | undefined>()
  const [booting, setBooting] = useState(true)

  // Multi-job mode accepts either an HTTP manifest or a browser-selected folder.
  const [jobs, setJobs] = useState<JobInfo[]>([])
  const localJobs = useRef(new Map<string, LocalJob>())
  const [currentJobId, setCurrentJobId] = useState<string | null>(null)
  const [loadingJob, setLoadingJob] = useState(false)

  // Path of subagent indices from the root to the currently displayed trajectory.
  const [subPath, setSubPath] = useState<number[]>([])

  // The right sidebar keeps its state across reloads; the rail is the way back.
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem('hbtv-sidebar') !== 'collapsed'
    } catch {
      return true
    }
  })
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      try {
        localStorage.setItem('hbtv-sidebar', open ? 'collapsed' : 'open')
      } catch {
        /* ignore */
      }
      return !open
    })
  }, [])

  const [tab, setTab] = useState<Tab>('timeline')
  const [diffMode, setDiffMode] = useState<DiffMode>('unified')
  const [wrap, setWrap] = useState(true)
  const [showTranslations, setShowTranslations] = useState(true)
  const [theme, setTheme] = useState<Theme>(() => resolveTheme())
  const [settingsOpen, setSettingsOpen] = useState(false)

  // Keep the DOM attribute and stored preference in sync with theme state.
  useEffect(() => {
    applyTheme(theme)
    saveTheme(theme)
  }, [theme])

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  const handleLoad = useCallback(
    (text: string, name: string) => {
      if (!text.trim()) {
        setError(t('uploader.emptyFile'))
        return
      }
      try {
        const { root: parsed } = parseRaw(text)
        setRoot(parsed)
        setSubPath([])
        setTab('timeline')
        setError(undefined)
        setFileName(name)
        setPatchRaw(null)
      } catch (e) {
        setError(`Failed to parse: ${(e as Error).message}`)
      }
    },
    [t],
  )

  const handleLoadAnnotations = useCallback((text: string) => {
    setAnnRaw(text)
  }, [])

  // Load the selected trajectory and its companion files on demand.
  const selectJob = useCallback(
    async (job: JobInfo) => {
      setCurrentJobId(job.id)
      setLoadingJob(true)
      setError(undefined)
      try {
        const local = localJobs.current.get(job.id)
        if (local) {
          const [text, annotations, patch] = await Promise.all([
            local.trajectory.text(),
            local.annotations?.text().catch(() => null),
            local.patch?.text().catch(() => null),
          ])
          handleLoad(text, job.label)
          setAnnRaw(annotations ?? null)
          setPatchRaw(patch ?? null)
          return
        }
        const res = await fetch(`./api/jobs/${job.id}`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const text = await res.text()
        handleLoad(text, job.label)
        try {
          const annRes = await fetch(`./api/jobs/${job.id}/annotations`)
          setAnnRaw(annRes.ok ? (await annRes.text()) || null : null)
        } catch {
          setAnnRaw(null)
        }
        try {
          const patchRes = await fetch(`./api/jobs/${job.id}/patch`)
          setPatchRaw(patchRes.ok ? (await patchRes.text()) || null : null)
        } catch {
          setPatchRaw(null)
        }
      } catch (e) {
        setError(`Failed to load job: ${(e as Error).message}`)
      } finally {
        setLoadingJob(false)
      }
    },
    [handleLoad],
  )

  const openFolder = useCallback(async (files: File[]) => {
    try {
      const found = await readLocalJobs(files)
      if (!found.length) {
        setError(t('uploader.noFolderTrajectories'))
        return
      }
      localJobs.current = new Map(found.map((job) => [job.info.id, job]))
      setJobs(found.map((job) => job.info))
      setSidebarOpen(true)
      await selectJob(found[0].info)
    } catch (e) {
      setError(`Failed to open folder: ${(e as Error).message}`)
    }
  }, [selectJob, t])

  // On boot, try CLI-served endpoints and ?src=/?ann= URL params.
  useEffect(() => {
    let cancelled = false
    const tryFetch = async (url: string) => {
      try {
        const res = await fetch(url)
        if (!res.ok) return null
        // Static hosts (vite preview, GitHub Pages SPA fallback) answer unknown
        // paths like ./api/trajectory with index.html and a 200. That HTML is
        // not a trajectory — reject it so we fall through to the uploader.
        const ctype = res.headers.get('content-type') || ''
        if (ctype.includes('text/html')) return null
        const text = await res.text()
        if (!text.trim()) return null
        const head = text.trimStart().slice(0, 200).toLowerCase()
        if (head.startsWith('<!doctype') || head.startsWith('<html')) return null
        return text
      } catch {
        return null
      }
    }
    const bootstrap = async () => {
      // Multi-job (folder) mode takes precedence when the CLI serves a manifest.
      const jobsText = await tryFetch('./api/jobs')
      if (jobsText && !cancelled) {
        try {
          const list = JSON.parse(jobsText) as JobInfo[]
          if (Array.isArray(list) && list.length > 0) {
            setJobs(list)
            await selectJob(list[0])
            return
          }
        } catch {
          /* fall through to single-file mode */
        }
      }

      const params = new URLSearchParams(window.location.search)
      const src = params.get('src')
      const ann = params.get('ann')
      const patch = params.get('patch')

      const trajUrl = src || './api/trajectory'
      const trajText = await tryFetch(trajUrl)
      if (trajText && !cancelled) {
        handleLoad(
          trajText,
          src ? src.split('/').pop() || 'trajectory.json' : 'trajectory.json',
        )
      }
      const annText = await tryFetch(ann || './api/annotations')
      if (annText && !cancelled) setAnnRaw(annText)
      const patchText = await tryFetch(patch || './api/patch')
      if (patchText && !cancelled) setPatchRaw(patchText)
    }
    bootstrap().finally(() => {
      if (!cancelled) setBooting(false)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const current = useMemo(
    () => (root ? resolveTrajectory(root, subPath) : null),
    [root, subPath],
  )

  const parsed = useMemo(() => {
    if (!current) return null
    try {
      return parseTrajectory(current)
    } catch (e) {
      setError(`Failed to parse: ${(e as Error).message}`)
      return null
    }
  }, [current])

  const annotations: AnnotationIndex = useMemo(() => {
    if (!annRaw) return emptyIndex()
    return indexAnnotations(parseAnnotations(annRaw))
  }, [annRaw])

  const phases = useMemo(
    () => (parsed ? segmentPhases(parsed.events) : []),
    [parsed],
  )

  // Model-written phase map, replacing the keyword one once it arrives.
  const aiPhases = useAiPhases()
  const chapters = useMemo(
    () => (parsed ? chaptersOf(parsed.events) : { starts: [], texts: [] }),
    [parsed],
  )
  const shownPhases = useMemo(() => {
    if (!parsed || !aiPhases.phases.length) return phases
    return toTimelinePhases(
      aiPhases.phases,
      chapters.starts,
      parsed.events.length,
      parsed.events.map((e) => e.id),
    )
  }, [phases, aiPhases.phases, chapters.starts, parsed])

  const requestAiPhases = useCallback(() => {
    void aiPhases.generate(chapters.texts)
  }, [aiPhases, chapters.texts])

  // A different trajectory reuses positional ids (asst-1, asst-2 …), so clear
  // per-file state whenever the displayed trajectory changes, then bring back
  // whatever this trajectory already has. Both the translations and the phase
  // map are remembered on disk, so an earlier visit opens ready — and nothing is
  // sent to the model on open.
  const translator = useTranslator()
  const resetTranslations = translator.reset
  const restoreTranslations = translator.restore
  const clearAiPhases = aiPhases.clear
  const restoreAiPhases = aiPhases.restore

  useEffect(() => {
    resetTranslations()
    clearAiPhases()
    if (!parsed) return
    void restoreTranslations(translatableItems(parsed.events))
    if (chapters.texts.join('').trim()) void restoreAiPhases(chapters.texts)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed])

  const translateMessages = useCallback(() => {
    if (!parsed) return
    void translator.translate(translatableItems(parsed.events))
  }, [parsed, translator])

  const aggregated = useMemo(() => {    if (!parsed) return { histories: [], anchorByEvent: new Map<string, string>() }
    return buildFileHistories(parsed.events)
  }, [parsed])

  // Prefer a canonical verifier patch (model_patch.diff) when present; otherwise
  // fall back to the histories reconstructed from tool calls.
  const patchHistories = useMemo(() => {
    if (!patchRaw || !patchRaw.trim()) return null
    const h = parseUnifiedDiff(patchRaw)
    return h.length > 0 ? h : null
  }, [patchRaw])

  const usePatch = patchHistories != null
  const histories = usePatch ? patchHistories! : aggregated.histories
  const diffSource: 'patch' | 'reconstructed' = usePatch ? 'patch' : 'reconstructed'

  const reconEditCount = useMemo(
    () => aggregated.histories.reduce((n, h) => n + h.editCount, 0),
    [aggregated],
  )
  // Tab badge / toolbar count: agent edit operations when reconstructing, or
  // number of changed files when showing a canonical patch.
  const editCount = usePatch ? histories.length : reconEditCount

  const openDiff = useCallback(
    (eventId: string) => {
      setTab('diffs')
      setTimeout(() => {
        let anchor = aggregated.anchorByEvent.get(eventId)
        // In patch mode the reconstruction anchors don't apply — resolve the
        // target file from the event and match it to a patch history by path.
        if (usePatch && parsed) {
          const ev = parsed.events.find(
            (e) => e.id === eventId && e.kind === 'tool-call',
          )
          const p = (ev as { filePath?: string } | undefined)?.filePath
          const h = p
            ? histories.find(
                (hh) =>
                  hh.path === p ||
                  hh.path.endsWith(p) ||
                  p.endsWith(hh.path) ||
                  hh.path.split('/').pop() === p.split('/').pop(),
              )
            : undefined
          if (h) anchor = `diff-${h.versions[0]?.firstEventId}`
        }
        anchor = anchor ?? `diff-${eventId}`
        const el = document.getElementById(anchor)
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 60)
    },
    [aggregated, usePatch, parsed, histories],
  )

  const openSubagentIndex = useCallback((sub: SubagentInfo) => {
    setSubPath((p) => [...p, sub.index])
    setTab('timeline')
  }, [])

  const openSubagent = useCallback(
    (trajectoryId: string) => {
      if (!current) return
      const idx = current.subagent_trajectories?.findIndex(
        (s) => s.trajectory_id === trajectoryId,
      )
      if (idx != null && idx >= 0) {
        setSubPath((p) => [...p, idx])
        setTab('timeline')
      }
    },
    [current],
  )

  const goToDepth = useCallback((depth: number) => {
    setSubPath((p) => p.slice(0, depth))
    setTab('timeline')
  }, [])

  const reset = useCallback(() => {
    setRoot(null)
    setAnnRaw(null)
    setPatchRaw(null)
    setSubPath([])
    setFileName(undefined)
    setError(undefined)
    setJobs([])
    localJobs.current.clear()
    setCurrentJobId(null)
    setTab('timeline')
  }, [])

  // Reset scroll to the top whenever the displayed trajectory changes (job
  // switch or subagent drill-in) so the change is visible even when different
  // jobs share the same opening prompt.
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [currentJobId, subPath])

  if (booting && !root) {
    return (
      <div className="boot-screen">
        <span className="logo-big spin">⚓</span>
      </div>
    )
  }

  if (!parsed) {
    return <Uploader onLoad={handleLoad} onOpenFolder={openFolder} error={error} />
  }

  if (parsed.events.length === 0 && jobs.length === 0) {
    return <Uploader onLoad={handleLoad} onOpenFolder={openFolder} error={t('uploader.noMessages')} />
  }

  const currentJob = jobs.find((j) => j.id === currentJobId) ?? null

  // A concise title for the main header: the current job (model), else the
  // file name, else the agent name.
  const headerTitle =
    currentJob?.model ||
    currentJob?.label ||
    (fileName ? fileName.split('/').pop() : undefined) ||
    parsed.meta.agentName ||
    t('uploader.title')

  // Build the breadcrumb labels for the current subagent path.
  const crumbs: string[] = [t('breadcrumb.root')]
  if (root) {
    let cur = root
    for (const idx of subPath) {
      const sub = cur.subagent_trajectories?.[idx]
      if (!sub) break
      crumbs.push(sub.agent?.name || sub.trajectory_id || `#${idx + 1}`)
      cur = sub
    }
  }

  return (
    <NavContext.Provider value={{ openDiff, openSubagent }}>
      <div className="app">
        <TopBar
          tab={tab}
          onTabChange={setTab}
          editCount={editCount}
          theme={theme}
          onToggleTheme={toggleTheme}
          onTranslate={translateMessages}
          translating={translator.busy}
          translateFailed={translator.failed}
          translateNote={
            translator.error
              ? translator.error
              : !translator.busy && translator.restored
                ? t('translate.restoredNote', { n: translator.restored })
                : translator.done
                  ? t('translate.doneNote', { n: translator.translations.size })
                  : t('translate.action')
          }
          translateProgress={{
            done: translator.progressDone,
            total: translator.progressTotal,
          }}
          onSummarise={requestAiPhases}
          summarising={aiPhases.busy}
          summariseNote={
            aiPhases.error || (aiPhases.cached ? t('phase.restoredNote') : undefined)
          }
          summariseProgress={{
            done: aiPhases.progressDone,
            total: aiPhases.progressTotal,
          }}
          summariseDone={aiPhases.phases.length > 0}
          onOpenSettings={() => setSettingsOpen(true)}
        />
        <div
          className={`app-body${aiPhases.phases.length > 0 ? ' with-phases' : ''}${
            sidebarOpen ? '' : ' sidebar-collapsed'
          }`}
          ref={scrollRef}
        >
          <main className="main">
            <header className="main-header">
              <div className="main-header-row">
                <h1 className="main-title" title={currentJob?.label || headerTitle}>
                  {headerTitle}
                </h1>
                {currentJob?.status && (
                  <span
                    className={`job-status${
                      /succeed|success|complete/i.test(currentJob.status) ? ' ok' : ''
                    }`}
                  >
                    {currentJob.status}
                  </span>
                )}
              </div>
              <div className="main-header-sub">
                {currentJob?.jobId && <span className="mh-jobid">{currentJob.jobId}</span>}
                {parsed.meta.agentName && (
                  <span className="mh-agent">
                    {parsed.meta.agentName}
                    {parsed.meta.agentVersion ? ` ${parsed.meta.agentVersion}` : ''}
                  </span>
                )}
                {parsed.meta.model && currentJob?.model !== parsed.meta.model && (
                  <span className="mh-model">{parsed.meta.model}</span>
                )}
                {currentJob?.reward &&
                  Object.entries(currentJob.reward).map(([k, v]) => (
                    <span className="mh-reward" key={k}>
                      {k} {typeof v === 'number' ? v.toFixed(2) : String(v)}
                    </span>
                  ))}
              </div>
              {parsed.meta.notes && <div className="main-header-notes">{parsed.meta.notes}</div>}
            </header>

            {subPath.length > 0 && (
              <nav className="breadcrumb">
                {crumbs.map((c, i) => (
                  <span key={i} className="crumb-item">
                    {i > 0 && <span className="crumb-sep">/</span>}
                    {i < crumbs.length - 1 ? (
                      <button className="crumb-link" onClick={() => goToDepth(i)}>
                        {c}
                      </button>
                    ) : (
                      <span className="crumb-current">{c}</span>
                    )}
                  </span>
                ))}
              </nav>
            )}

            <div className="tab-content">
              {tab === 'timeline' ? (
                <Timeline
                  events={parsed.events}
                  annotations={annotations}
                  showTranslations={showTranslations}
                  machineTranslations={translator.translations}
                />
              ) : (
                <DiffsTab
                  histories={histories}
                  editCount={editCount}
                  source={diffSource}
                  mode={diffMode}
                  onModeChange={setDiffMode}
                  wrap={wrap}
                  onWrapChange={setWrap}
                />
              )}
            </div>
          </main>

          {aiPhases.phases.length > 0 && (
            <PhaseMap phases={shownPhases} total={parsed.events.length || 1} containerRef={scrollRef} />
          )}

          {sidebarOpen ? (
            <Sidebar
              data={parsed}
              fileName={fileName}
              jobs={jobs}
              currentJobId={currentJobId}
              loadingJob={loadingJob}
              onSelectJob={selectJob}
              annotations={annotations}
              showTranslations={showTranslations}
              onToggleTranslations={() => setShowTranslations((v) => !v)}
              onLoadAnnotations={handleLoadAnnotations}
              onReset={reset}
              onOpenDiff={openDiff}
              onOpenSubagentIndex={openSubagentIndex}
              onCollapse={toggleSidebar}
            />
          ) : (
            <aside className="sidebar-rail">
              <button
                className="icon-button"
                onClick={toggleSidebar}
                title={t('sidebar.expand')}
                aria-label={t('sidebar.expand')}
              >
                <ChevronsLeft size={16} />
              </button>
            </aside>
          )}
        </div>
      </div>
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </NavContext.Provider>
  )
}
