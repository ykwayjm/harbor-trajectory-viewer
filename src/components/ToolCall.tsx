import { useState } from 'react'
import { Wrench } from 'lucide-react'
import type { ToolCallEvent } from '../types'
import { isEditCall } from '../lib/parser'
import { buildFileDiff } from '../lib/diff'
import { useI18n } from '../lib/i18n'
import { useNav } from '../nav'
import ToolResult from './ToolResult'

/** A compact one-line summary of a tool's most relevant input argument. */
function summarize(name: string, input: Record<string, unknown>): string {
  const s = (v: unknown) => (typeof v === 'string' ? v : '')
  // A shell command under any of the common argument names.
  const shell = s(input.command) || s(input.keystrokes) || s(input.cmd) || s(input.script)
  const path =
    s(input.file_path) || s(input.notebook_path) || s(input.path) || s(input.filename)

  switch (name) {
    case 'bash_command':
    case 'execute_bash':
    case 'Bash':
    case 'run_command':
      return shell
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
    case 'str_replace_editor':
    case 'file_write':
      return path
    case 'Grep':
    case 'search':
      return s(input.pattern) + (input.path ? `  in ${s(input.path)}` : '')
    case 'Glob':
      return s(input.pattern)
    case 'financial_search':
      return [s(input.ticker), s(input.metric)].filter(Boolean).join(' · ')
    case 'Task':
    case 'Agent':
      return s(input.description) || s(input.subagent_type)
    case 'WebFetch':
      return s(input.url)
    case 'WebSearch':
      return s(input.query)
    default: {
      if (shell) return shell
      if (path) return path
      const keys = Object.keys(input)
      if (keys.length === 0) return ''
      const first = input[keys[0]]
      return typeof first === 'string' ? first : keys.join(', ')
    }
  }
}

function InputBlock({ input }: { input: Record<string, unknown> }) {
  const [open, setOpen] = useState(false)
  const { t } = useI18n()
  const json = JSON.stringify(input, null, 2)
  if (json === '{}') return null
  return (
    <div className="tool-input">
      <button className="link-button" onClick={() => setOpen((v) => !v)}>
        {open ? t('tool.hideInput') : t('tool.showInput')}
      </button>
      {open && <pre className="tool-input-body">{json}</pre>}
    </div>
  )
}

export default function ToolCall({ event }: { event: ToolCallEvent }) {
  const nav = useNav()
  const { t } = useI18n()
  const isEdit = isEditCall(event.name, event.input)
  const summary = summarize(event.name, event.input)
  const diff = isEdit ? buildFileDiff(event.name, event.input) : null

  return (
    <div className="tool-call" id={event.id}>
      <div className="tool-head">
        <span className="tool-badge">
          <Wrench size={13} />
          {event.name}
        </span>
        <span className="message-model">Step {event.stepId}</span>
        {summary && (
          <code className="tool-summary" title={summary}>
            {summary}
          </code>
        )}
        {diff && (
          <span className="tool-diffstat">
            {diff.added > 0 && <span className="diff-added">+{diff.added}</span>}
            {diff.removed > 0 && <span className="diff-removed">−{diff.removed}</span>}
            <button className="link-button" onClick={() => nav.openDiff(event.id)}>
              {t('tool.viewDiff')}
            </button>
          </span>
        )}
      </div>

      {!isEdit && <InputBlock input={event.input} />}

      {event.result && <ToolResult result={event.result} />}
    </div>
  )
}
