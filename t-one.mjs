import { resolveProvider, translateBatch } from './bin/translate.js'
const p = await resolveProvider(null)
const out = await translateBatch(p, ['Let me check the truth particle branches before writing the generator.'])
console.log(JSON.stringify(out, null, 2))
