import { useState } from 'react'
import { Brain, ChevronDown, ChevronRight } from 'lucide-react'
import type { ThinkingEvent } from '../types'
import { useI18n } from '../lib/i18n'
import Markdown from './Markdown'

export default function Thinking({
  event,
  machineTranslation,
  showTranslation,
}: {
  event: ThinkingEvent
  /** Inline translation from the built-in translator, if any. */
  machineTranslation?: string
  showTranslation?: boolean
}) {
  const [open, setOpen] = useState(true)
  const { t } = useI18n()
  const firstLine = event.text.trim().split('\n')[0].slice(0, 120)

  return (
    <div className="event thinking" id={event.id}>
      <button className="thinking-toggle" onClick={() => setOpen((v) => !v)}>
        <span className="thinking-caret">
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </span>
        <span className="thinking-label">
          <Brain size={14} />
          {t('thinking.label')}
        </span>
        <span className="message-model">Step {event.stepId}</span>
        {!open && <span className="thinking-preview">{firstLine}…</span>}
      </button>
      {open && (
        <div className="thinking-body">
          <Markdown text={event.text} />
          {showTranslation && machineTranslation && (
            <div className="translation">
              <div className="translation-label">{t('msg.translation')}</div>
              <Markdown text={machineTranslation} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
