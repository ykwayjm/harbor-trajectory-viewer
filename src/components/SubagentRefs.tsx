import { Boxes } from 'lucide-react'
import type { SubagentTrajectoryRef } from '../types'
import { useI18n } from '../lib/i18n'
import { useNav } from '../nav'

/** Render delegated-subagent references as chips; embedded ones are clickable. */
export default function SubagentRefs({ refs }: { refs: SubagentTrajectoryRef[] }) {
  const { t } = useI18n()
  const nav = useNav()
  if (!refs.length) return null

  return (
    <div className="subagent-refs">
      <span className="subagent-refs-label">
        <Boxes size={13} />
        {t('subagent.delegated')}
      </span>
      <div className="subagent-chips">
        {refs.map((ref, i) => {
          const label =
            ref.extra?.summary ||
            ref.trajectory_id ||
            ref.trajectory_path ||
            ref.session_id ||
            `#${i + 1}`
          const embedded = Boolean(ref.trajectory_id)
          return (
            <div className="subagent-chip" key={i} title={label}>
              <span className="subagent-chip-label">{label}</span>
              {embedded ? (
                <button
                  className="link-button"
                  onClick={() => nav.openSubagent(ref.trajectory_id as string)}
                >
                  {t('subagent.open')}
                </button>
              ) : (
                ref.trajectory_path && (
                  <span className="subagent-chip-path">{t('subagent.external')}</span>
                )
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
