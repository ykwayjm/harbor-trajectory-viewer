import { readFileSync } from 'node:fs'
import { parseTrajectory } from './src/lib/parser.ts'
import { chaptersOf } from './src/lib/phases.ts'
import { resolveProvider, generatePhases } from './bin/translate.js'

const raw = JSON.parse(readFileSync('C:/Users/Kaiwe/Desktop/particle-physics-fastsim/jobs/fastsim-claude-deepseek-v4-1-flash-261017-20261125-180126/particle-physics-fastsim__DVWcmrY/agent/trajectory.json', 'utf8'))
const { events } = parseTrajectory(raw)
const { texts } = chaptersOf(events)
console.log('chapters:', texts.length)
const p = await resolveProvider(null)
const r = await generatePhases(p, 'C:/Users/Kaiwe/.hbtv', texts)
console.log('cached:', r.cached, 'phases:', r.phases.length, 'usage:', r.usage)
for (const x of r.phases) console.log(String(x.from).padStart(3), String(x.to).padStart(3), x.kind.padEnd(9), x.title)
