import { Bot, CornerDownRight, ImageIcon, Settings, User } from 'lucide-react'
import type { SystemEvent, TimelineEvent, ToolCallEvent } from '../types'
import type { AnnotationIndex } from '../lib/annotations'
import { useI18n } from '../lib/i18n'
import Markdown from './Markdown'
import Thinking from './Thinking'
import ToolCluster from './ToolCluster'
import SubagentRefs from './SubagentRefs'

function formatTime(ts?: string, startTime?: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const absolute = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  if (startTime === undefined) return absolute
  const seconds = Math.max(0, Math.floor((d.getTime() - startTime) / 1000))
  const elapsed = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':')
  return `${absolute} · +${elapsed}`
}

function MessageBlock({
  event,
  translation,
  targetLang,
  showTranslation,
  startTime,
  machineTranslation,
}: {
  event: Extract<TimelineEvent, { kind: 'user-text' | 'assistant-text' }>
  translation?: string
  targetLang?: string
  showTranslation: boolean
  startTime?: number
  /** Inline translation from the built-in translator, if any. */
  machineTranslation?: string
}) {
  const { t } = useI18n()
  const isUser = event.kind === 'user-text'
  const model = event.kind === 'assistant-text' ? event.model : undefined
  const effort = event.kind === 'assistant-text' ? event.reasoningEffort : undefined
  // A loaded annotation wins; the machine translation is the fallback.
  const shown = translation ?? machineTranslation
  return (
    <div
      className={`event message ${isUser ? 'message-user' : 'message-assistant'}`}
      id={event.id}
    >
      <div className="message-head">
        <span className="message-role">
          {isUser ? <User size={14} /> : <Bot size={14} />}
          {isUser ? t('msg.user') : t('msg.assistant')}
        </span>
        <span className="message-model">Step {event.stepId}</span>
        {model && <span className="message-model">{model}</span>}
        {effort && <span className="badge-effort">effort: {effort}</span>}
        <span className="message-time">{formatTime(event.timestamp, startTime)}</span>
      </div>
      <div className="message-body">
        {event.text.trim() && <Markdown text={event.text} />}
        {event.images > 0 && (
          <div className="content-images">{t('msg.images', { n: event.images })}</div>
        )}
        {showTranslation && shown && (
          <div className="translation">
            <div className="translation-label">
              {t('msg.translation')}
              {targetLang ? ` · ${targetLang}` : ''}
            </div>
            <Markdown text={shown} />
          </div>
        )}
      </div>
    </div>
  )
}

function SystemBlock({ event, startTime }: { event: SystemEvent; startTime?: number }) {
  const { t } = useI18n()
  const cm = event.contextManagement
  return (
    <div className="event system-step" id={event.id}>
      <div className="system-step-head">
        <span className="system-label">
          <Settings size={13} />
          {t('system.label')}
        </span>
        <span className="message-model">Step {event.stepId}</span>
        {cm?.type && <span className="ctx-badge">{cm.type}</span>}
        {cm?.boundary && (
          <span className="ctx-boundary">{t('ctx.boundary', { b: cm.boundary })}</span>
        )}
        <span className="message-time">{formatTime(event.timestamp, startTime)}</span>
      </div>
      {event.text.trim() && <div className="system-step-body">{event.text}</div>}
      {event.subagentRefs && <SubagentRefs refs={event.subagentRefs} />}
    </div>
  )
}

/** Group the flat event list, collapsing runs of consecutive tool calls. */
type Group =
  | { kind: 'single'; event: TimelineEvent }
  | { kind: 'cluster'; calls: ToolCallEvent[] }

function groupEvents(events: TimelineEvent[]): Group[] {
  const groups: Group[] = []
  let cluster: ToolCallEvent[] = []
  const flush = () => {
    if (cluster.length) {
      groups.push({ kind: 'cluster', calls: cluster })
      cluster = []
    }
  }
  for (const event of events) {
    if (event.kind === 'tool-call') {
      cluster.push(event)
    } else {
      flush()
      groups.push({ kind: 'single', event })
    }
  }
  flush()
  return groups
}

type Section = Group | { kind: 'activity'; groups: Group[] }

/** Keep tool calls between messages behind one disclosure. Reasoning is its own
 *  section: burying it inside the same disclosure is what made reasoning-only
 *  agents (DeepSeek, Gemini, Qwen) look like a wall of commands and observations. */
function groupSections(groups: Group[]): Section[] {
  const sections: Section[] = []
  let activity: Group[] = []
  const flush = () => {
    if (activity.length) {
      sections.push({ kind: 'activity', groups: activity })
      activity = []
    }
  }
  for (const group of groups) {
    if (group.kind === 'cluster') {
      activity.push(group)
    } else {
      flush()
      sections.push(group)
    }
  }
  flush()
  return sections
}

function groupKey(group: Group): string {
  return group.kind === 'cluster' ? group.calls[0].id : group.event.id
}

export default function Timeline({
  events,
  annotations,
  showTranslations,
  machineTranslations,
}: {
  events: TimelineEvent[]
  annotations: AnnotationIndex
  showTranslations: boolean
  /** translations from the built-in translator, keyed by event id */
  machineTranslations?: Map<string, string>
}) {
  const { t } = useI18n()
  const sections = groupSections(groupEvents(events))
  const startTime = events.reduce<number | undefined>((earliest, event) => {
    const timestamp = event.timestamp ? Date.parse(event.timestamp) : NaN
    if (!Number.isFinite(timestamp)) return earliest
    return earliest === undefined ? timestamp : Math.min(earliest, timestamp)
  }, undefined)

  const renderGroup = (group: Group) => {
    if (group.kind === 'cluster') {
      const summary = annotations.summaries.get(group.calls[0].toolCallId)
      return (
        <ToolCluster key={group.calls[0].id} calls={group.calls} summary={summary} />
      )
    }
    const event = group.event
    switch (event.kind) {
      case 'user-text':
      case 'assistant-text':
        return (
          <MessageBlock
            key={event.id}
            event={event}
            translation={annotations.translations.get(event.uuid)}
            targetLang={annotations.targetLang}
            showTranslation={showTranslations}
            startTime={startTime}
            machineTranslation={machineTranslations?.get(event.id)}
          />
        )
      case 'thinking':
        return (
          <Thinking
            key={event.id}
            event={event}
            showTranslation={showTranslations}
            machineTranslation={machineTranslations?.get(event.id)}
          />
        )
      case 'system':
        return <SystemBlock key={event.id} event={event} startTime={startTime} />
      case 'observation':
        return (
          <details className="event observation" key={event.id} id={event.id}>
            <summary className="observation-head">
              <span className="observation-label">
                <CornerDownRight size={13} />
                {t('observation.label')}
              </span>
              <span className="message-model">Step {event.stepId}</span>
              {event.images > 0 && (
                <span className="tool-result-images">
                  <ImageIcon size={13} />
                  {t('result.images', { n: event.images })}
                </span>
              )}
            </summary>
            <div className="observation-body">{event.text}</div>
            {event.subagentRefs && <SubagentRefs refs={event.subagentRefs} />}
          </details>
        )
      default:
        return null
    }
  }

  return (
    <div className="timeline">
      {sections.map((section) =>
        section.kind === 'activity' ? (
          <details className="activity-section" key={groupKey(section.groups[0])}>
            <summary className="link-button">{t('activity.details')}</summary>
            <div className="activity-body">{section.groups.map(renderGroup)}</div>
          </details>
        ) : (
          renderGroup(section)
        ),
      )}
    </div>
  )
}
