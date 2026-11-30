import { readFileSync } from 'node:fs'
import { parseTrajectory } from './src/lib/parser.ts'
import { chaptersOf } from './src/lib/phases.ts'
import { resolveProvider } from './bin/translate.js'

const raw = JSON.parse(readFileSync('C:/Users/Kaiwe/Desktop/particle-physics-fastsim/jobs/fastsim-claude-deepseek-v4-1-flash-261017-20261125-180126/particle-physics-fastsim__DVWcmrY/agent/trajectory.json', 'utf8'))
const { events } = parseTrajectory(raw)
const { texts } = chaptersOf(events)
const p = await resolveProvider(null)
const payload = texts.map((t, i) => ({ index: i, text: t.slice(0, 200) }))
const res = await fetch(`${p.baseURL}/v1/messages`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-api-key': p.apiKey, 'anthropic-version': '2023-06-01' },
  body: JSON.stringify({ model: p.model, max_tokens: 4000, system: 'You label phases. Return ONLY a JSON array.', messages: [{ role: 'user', content: JSON.stringify(payload) }] }),
})
const data = await res.json()
console.log('stop_reason:', data.stop_reason)
console.log('usage:', JSON.stringify(data.usage))
const text = (data.content || []).map(c => c.text || '').join('')
console.log('length:', text.length)
console.log('HEAD:', text.slice(0, 300))
console.log('TAIL:', text.slice(-300))
