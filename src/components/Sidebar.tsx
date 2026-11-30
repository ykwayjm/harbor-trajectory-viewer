import { useRef } from 'react'
import { Anchor, Bot, Boxes, ChevronsRight, FolderOpen } from 'lucide-react'
import type { JobInfo, ParsedTrajectory, SubagentInfo } from '../types'
import type { AnnotationIndex } from '../lib/annotations'
import { useI18n } from '../lib/i18n'

function fmtInt(n: number): string {
  return n.toLocaleString()
}

function fmtCost(n: number): string {
  if (!n) return '0'
  if (n < 0.01) return `$${n.toFixed(4)}`
  return `$${n.toFixed(2)}`
}

/** Mean of a reward object's numeric values, or null if there are none. */
function rewardScore(reward: Record<string, number> | null): number | null {
  if (!reward) return null
  if (Number.isFinite(reward.reward)) return reward.reward
  const nums = Object.values(reward).filter(Number.isFinite)
  if (!nums.length) return null
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

function basename(p: string): string {
  return p.split('/').pop() || p
}

export default function Sidebar({
  data,
  fileName,
  jobs,
  currentJobId,
  loadingJob,
  onSelectJob,
  annotations,
  showTranslations,
  onToggleTranslations,
  onLoadAnnotations,
  onReset,
  onOpenDiff,
  onOpenSubagentIndex,
  onCollapse,
}: {
  data: ParsedTrajectory
  fileName?: string
  jobs: JobInfo[]
  currentJobId: string | null
  loadingJob: boolean
  onSelectJob: (job: JobInfo) => void
  annotations: AnnotationIndex
  showTranslations: boolean
  onToggleTranslations: () => void
  onLoadAnnotations: (raw: string) => void
  onReset: () => void
  onOpenDiff: (eventId: string) => void
  onOpenSubagentIndex: (sub: SubagentInfo) => void
  onCollapse: () => void
}) {
  const { meta, stats, modifiedFiles, subagents } = data
  const annInputRef = useRef<HTMLInputElement>(null)
  const { t } = useI18n()

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <span className="logo">
          <Anchor size={20} strokeWidth={2.2} />
        </span>
        <div className="brand-text">
          <div className="brand-title">Harbor Trajectory Viewer</div>
          {fileName && (
            <div className="brand-file" title={fileName}>
              {basename(fileName)}
            </div>
          )}
        </div>
        <button
          className="icon-button sidebar-collapse"
          onClick={onCollapse}
          title={t('sidebar.collapse')}
          aria-label={t('sidebar.collapse')}
        >
          <ChevronsRight size={16} />
        </button>
      </div>

      <button className="reset-button" onClick={onReset}>
        <FolderOpen size={14} />
        {t('sidebar.openAnother')}
      </button>

      {jobs.length > 0 && (
        <section className="sidebar-section">
          <h3>
            <Boxes size={13} /> {t('sidebar.jobs')} <span className="count">{jobs.length}</span>
            {loadingJob && <span className="job-loading">…</span>}
          </h3>
          <ul className="job-list">
            {jobs.map((j) => {
              const score = rewardScore(j.reward)
              const verdict = j.reward?.reward
              const outcome = verdict != null && Number.isFinite(verdict) && verdict >= 0 && verdict <= 1
                ? verdict >= 0.95 ? 'passed' : 'failed'
                : undefined
              const active = j.id === currentJobId
              return (
                <li key={j.id}>
                  <button
                    className={`job-link${active ? ' job-active' : ''}`}
                    data-outcome={outcome}
                    onClick={() => !active && onSelectJob(j)}
                    title={j.label}
                  >
                    <span className="job-main">
                      {j.model && <span className="job-model">{j.model}</span>}
                      <span className="job-id">{j.jobId}</span>
                    </span>
                    <span className="job-tags">
                      {outcome && <span className="job-outcome">{t(`sidebar.job.${outcome}`)}</span>}
                      {j.status && (
                        <span
                          className={`job-status${
                            /succeed|success|complete/i.test(j.status) ? ' ok' : ''
                          }`}
                        >
                          {j.status}
                        </span>
                      )}
                      {score != null && <span className="job-reward">{score.toFixed(2)}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {meta.notes && <div className="session-title">{meta.notes}</div>}

      <section className="sidebar-section">
        <h3>{t('sidebar.session')}</h3>
        <dl className="meta-list">
          {(meta.agentName || meta.agentVersion) && (
            <>
              <dt>agent</dt>
              <dd title={`${meta.agentName ?? ''} ${meta.agentVersion ?? ''}`}>
                {meta.agentName}
                {meta.agentVersion ? ` ${meta.agentVersion}` : ''}
              </dd>
            </>
          )}
          {meta.model && (
            <>
              <dt>model</dt>
              <dd title={meta.model}>{meta.model}</dd>
            </>
          )}
          {meta.cwd && (
            <>
              <dt>cwd</dt>
              <dd title={meta.cwd}>{meta.cwd}</dd>
            </>
          )}
          {meta.gitBranch && (
            <>
              <dt>branch</dt>
              <dd title={meta.gitBranch}>{meta.gitBranch}</dd>
            </>
          )}
          {meta.schemaVersion && (
            <>
              <dt>schema</dt>
              <dd>{meta.schemaVersion}</dd>
            </>
          )}
          {meta.sessionId && (
            <>
              <dt>session</dt>
              <dd className="mono-small" title={meta.sessionId}>
                {meta.sessionId.length > 14 ? `${meta.sessionId.slice(0, 12)}…` : meta.sessionId}
              </dd>
            </>
          )}
          {meta.trajectoryId && (
            <>
              <dt>traj id</dt>
              <dd className="mono-small" title={meta.trajectoryId}>
                {meta.trajectoryId.length > 14
                  ? `${meta.trajectoryId.slice(0, 12)}…`
                  : meta.trajectoryId}
              </dd>
            </>
          )}
        </dl>
      </section>

      <section className="sidebar-section">
        <h3>{t('sidebar.stats')}</h3>
        <div className="stat-grid">
          <div className="stat">
            <span className="stat-num">{fmtInt(stats.userMessages)}</span>
            <span className="stat-label">{t('stat.user')}</span>
          </div>
          <div className="stat">
            <span className="stat-num">{fmtInt(stats.assistantMessages)}</span>
            <span className="stat-label">{t('stat.agent')}</span>
          </div>
          <div className="stat">
            <span className="stat-num">{fmtInt(stats.toolCalls)}</span>
            <span className="stat-label">{t('stat.toolCalls')}</span>
          </div>
          <div className="stat">
            <span className="stat-num">{fmtInt(stats.outputTokens)}</span>
            <span className="stat-label">{t('stat.outTokens')}</span>
          </div>
          <div className="stat">
            <span className="stat-num">{fmtInt(stats.inputTokens)}</span>
            <span className="stat-label">{t('stat.inTokens')}</span>
          </div>
          <div className="stat">
            <span className="stat-num">{fmtCost(stats.costUsd)}</span>
            <span className="stat-label">{t('stat.cost')}</span>
          </div>
        </div>
      </section>

      {subagents.length > 0 && (
        <section className="sidebar-section">
          <h3>
            <Bot size={13} /> {t('sidebar.subagents')} <span className="count">{subagents.length}</span>
          </h3>
          <ul className="file-list">
            {subagents.map((s) => (
              <li key={s.index}>
                <button
                  className="file-link"
                  onClick={() => onOpenSubagentIndex(s)}
                  title={s.trajectoryId || s.sessionId}
                >
                  <span className="file-name">
                    {s.agentName || s.trajectoryId || `#${s.index + 1}`}
                  </span>
                  <span className="file-edits">
                    {s.stepCount} {t('sidebar.steps')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="sidebar-section">
        <h3>
          {t('sidebar.modifiedFiles')}{' '}
          {modifiedFiles.length > 0 && <span className="count">{modifiedFiles.length}</span>}
        </h3>
        {modifiedFiles.length === 0 ? (
          <p className="empty-note">{t('sidebar.noEdits')}</p>
        ) : (
          <ul className="file-list">
            {modifiedFiles.map((f) => (
              <li key={f.path}>
                <button
                  className="file-link"
                  onClick={() => onOpenDiff(f.firstEventId)}
                  title={f.path}
                >
                  <span className="file-name">{basename(f.path)}</span>
                  <span className="file-edits">{f.edits}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sidebar-section">
        <h3>{t('sidebar.annotations')}</h3>
        {annotations.hasAny ? (
          <div className="ann-status">
            {annotations.targetLang && <div className="ann-lang">🌐 {annotations.targetLang}</div>}
            <div className="ann-counts">
              {t('sidebar.annCounts', {
                s: annotations.summaries.size,
                t: annotations.translations.size,
              })}
            </div>
            {annotations.translations.size > 0 && (
              <label className="ann-toggle">
                <input type="checkbox" checked={showTranslations} onChange={onToggleTranslations} />
                {t('sidebar.showTranslations')}
              </label>
            )}
          </div>
        ) : (
          <p className="empty-note">{t('sidebar.noAnnotations')}</p>
        )}
        <button className="link-button" onClick={() => annInputRef.current?.click()}>
          {t('sidebar.loadAnnotations')}
        </button>
        <input
          ref={annInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (!file) return
            const reader = new FileReader()
            reader.onload = () => onLoadAnnotations(String(reader.result ?? ''))
            reader.readAsText(file)
          }}
        />
      </section>
    </aside>
  )
}
