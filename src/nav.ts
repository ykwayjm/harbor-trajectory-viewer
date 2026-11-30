import { createContext, useContext } from 'react'

export interface NavApi {
  /** Switch to the Diffs tab and scroll to the diff card for this event id. */
  openDiff: (eventId: string) => void
  /** Drill into an embedded subagent trajectory by its trajectory_id. */
  openSubagent: (trajectoryId: string) => void
}

export const NavContext = createContext<NavApi>({
  openDiff: () => {},
  openSubagent: () => {},
})

export function useNav(): NavApi {
  return useContext(NavContext)
}
