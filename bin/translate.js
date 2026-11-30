// Server-side translation proxy.
//
// The API key never reaches the browser: the page posts text to `/api/translate`
// on the local hbtv server, which calls the model and returns the strings. A
// content-hash cache on disk means re-opening a trajectory — or a new run that
// repeats prompts — costs nothing after the first pass.

import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

/** Resolve config from env first, then an optional local JSON file. */
export async function resolveProvider(configPath) {
  const env = process.env

  // Precedence, highest first:
  //   1. HBTV_* — explicit settings for this tool
  //   2. WorkAI — this machine's model gateway (ANTHROPIC_* below is set by
  //      the terminal's own agent session and points at a local proxy, so it
  //      must not leak into translation jobs)
  //   3. ANTHROPIC_* / OPENAI_* — plain API keys for other machines
  const workai = Boolean(env.WORKAI_API_KEY)
  let format = env.HBTV_API_FORMAT || (workai ? 'anthropic' : '')
  if (!format) {
    format = env.ANTHROPIC_API_KEY || /anthropic/i.test(env.ANTHROPIC_BASE_URL || '') ? 'anthropic' : 'openai'
  }

  const apiKey =
    env.HBTV_API_KEY ||
    env.WORKAI_API_KEY ||
    (format === 'anthropic' ? env.ANTHROPIC_API_KEY : env.OPENAI_API_KEY) ||
    ''
  const baseURL = workai
    ? env.WORKAI_BASE_URL || 'https://workai.mindflow.com.cn'
    : env.HBTV_API_BASE ||
      (format === 'anthropic' ? env.ANTHROPIC_BASE_URL : env.OPENAI_BASE_URL) ||
      (format === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com')
  const model = workai
    ? env.HBTV_MODEL || 'deepseek-v4-1-flash-261017'
    : env.HBTV_MODEL ||
      (format === 'anthropic' ? env.ANTHROPIC_MODEL : env.OPENAI_MODEL) ||
      'deepseek-v4-1-flash-261017'

  if (configPath && existsSync(configPath)) {
    try {
      const cfg = JSON.parse(await readFile(configPath, 'utf8'))
      return {
        apiKey: cfg.apiKey || apiKey,
        baseURL: cfg.baseURL || baseURL,
        model: cfg.model || model,
        format: cfg.format || format,
      }
    } catch {
      /* fall back to env */
    }
  }
  return { apiKey, baseURL, model, format }
}

const cachePath = (cacheDir) => join(cacheDir, 'translate-cache.json')

export async function loadCache(cacheDir) {
  try {
    return JSON.parse(await readFile(cachePath(cacheDir), 'utf8'))
  } catch {
    return {}
  }
}

export async function saveCache(cacheDir, cache) {
  await mkdir(cacheDir, { recursive: true })
  await writeFile(cachePath(cacheDir), JSON.stringify(cache), 'utf8')
}

const hashOf = (text, model = '') => createHash('sha256').update(`${model}\u0000${text}`, 'utf8').digest('hex').slice(0, 32)

/** Models that ever spent tokens here (read back from usage.json). Older cache
 *  entries were keyed per model, so they stay reachable after a model switch. */
async function modelsSeen(cacheDir) {
  return Object.keys(await readUsage(cacheDir))
}

/** A cache hit for `text` regardless of which model produced it: new entries are
 *  stored model-agnostically, earlier ones under their model's hash. */
function lookupTranslation(cache, text, models) {
  const direct = cache[hashOf(text)]
  if (typeof direct === 'string') return direct
  for (const model of models) {
    const hit = cache[hashOf(text, model)]
    if (typeof hit === 'string') return hit
  }
  return undefined
}

const SYSTEM_PROMPT = `You translate AI coding-agent transcripts into Simplified Chinese for a reader studying how the agent solved a task.
Rules:
- Translate prose faithfully. Keep it concise and natural; do not add commentary.
- Never translate or reformat code, shell commands, file paths, identifiers, numbers, URLs, or JSON keys — leave them exactly as they are.
- Keep markdown structure (lists, emphasis, backticks) intact.
- If a string is already Chinese or contains no translatable prose, return it unchanged.
Return ONLY a JSON array of strings, same length and order as the input; no other text.`

/** Ask the provider for one batch of translations; returns the strings' order list
 *  plus the token usage the provider reported (so spend can be shown). */
export async function translateBatch(provider, texts) {
  const { apiKey, baseURL, model, format } = provider
  if (!apiKey) throw new Error('No API key configured')

  const userContent = JSON.stringify(texts)
  if (format === 'anthropic') {
    const res = await fetch(`${baseURL.replace(/\/$/, '')}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        // Same reasoning-model trap as the phase pass: too small a budget is
        // spent entirely on thinking, leaving zero bytes for the JSON answer.
        max_tokens: 16000,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userContent }],
      }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
    const data = await res.json()
    const text = (data.content || []).map((c) => c.text || '').join('')
    const usage = {
      input: data.usage?.input_tokens ?? 0,
      output: data.usage?.output_tokens ?? 0,
      cacheRead: data.usage?.cache_read_input_tokens ?? 0,
    }
    // A truncated reply means the model ran out of budget mid-array; report it
    // so the caller can retry the batch in smaller pieces.
    if (data.stop_reason === 'max_tokens') {
      const err = new Error('reply truncated (max_tokens)')
      err.usage = usage
      throw err
    }
    return { translations: parseArray(text, texts), usage }
  }

  const res = await fetch(`${baseURL.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userContent },
      ],
      temperature: 0,
    }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const usage = {
    input: data.usage?.prompt_tokens ?? 0,
    output: data.usage?.completion_tokens ?? 0,
    cacheRead: 0,
  }
  // A reply cut at the token limit parses as a broken (or short) array; report it
  // as truncation so the caller retries the batch in smaller pieces.
  if (data.choices?.[0]?.finish_reason === 'length') {
    const err = new Error('reply truncated (max_tokens)')
    err.usage = usage
    throw err
  }
  return {
    translations: parseArray(data.choices?.[0]?.message?.content || '', texts),
    usage,
  }
}

/**
 * Parse the reply into one translation per input string.
 *
 * The model is asked for one element per input, but it does not always comply:
 * a single long string is routinely split into one element per paragraph. Taking
 * arr[0] and dropping the rest silently threw away most of a long message, so a
 * lone input now absorbs every returned paragraph. For a multi-input batch an
 * off-by-N reply cannot be mapped back safely — that throws a retryable error so
 * the caller re-asks with smaller batches instead of shifting translations onto
 * the wrong messages.
 */
function parseArray(raw, originals) {
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start === -1 || end === -1) throw new Error('model did not return a JSON array')
  const arr = JSON.parse(raw.slice(start, end + 1))
  if (!Array.isArray(arr)) throw new Error('model reply is not an array')
  const strings = arr.filter((s) => typeof s === 'string')
  if (strings.length === originals.length) return strings
  if (originals.length === 1) {
    // One input, N paragraphs back: keep all of them rather than just the first.
    const merged = strings.join('\n\n').trim()
    if (!merged) throw new Error('reply truncated: empty translation')
    return [merged]
  }
  throw new Error(`reply truncated: got ${strings.length} strings for ${originals.length} inputs`)
}

/** Guard against a caller passing an undefined usage (e.g. a transport error). */
function usageDelta(usage) {
  return { input: usage?.input ?? 0, output: usage?.output ?? 0, cacheRead: usage?.cacheRead ?? 0 }
}

/** How many model calls may be in flight at once. The gateway queues beyond
 *  this, so a bigger number only adds timeouts; 4 measured ~3.5x faster than a
 *  strictly serial run on the same trajectory. */
const CONCURRENCY = 4

/** Run `fn` over `items` with at most `limit` in flight; results keep input order. */
async function pool(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      out[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return out
}

/**
 * Break one over-long string into chunks that each fit a single reply, on
 * paragraph boundaries where possible so sentences are not cut mid-thought.
 */
function splitLongText(text, limit = 2500) {
  if (text.length <= limit) return [text]
  const parts = []
  let rest = text
  while (rest.length > limit) {
    // Prefer a blank line, then a newline, then a sentence end.
    let cut = rest.lastIndexOf('\n\n', limit)
    if (cut < limit * 0.4) cut = rest.lastIndexOf('\n', limit)
    if (cut < limit * 0.4) cut = rest.lastIndexOf('. ', limit)
    if (cut < limit * 0.4) cut = limit
    parts.push(rest.slice(0, cut + 1))
    rest = rest.slice(cut + 1)
  }
  if (rest) parts.push(rest)
  return parts
}

/**
 * Translate a list of strings with a disk cache. Returns `{ translations }` and
 * reports how many strings were served from cache so the UI can show the saving.
 */
export async function translateTexts(provider, cacheDir, texts) {
  const cache = await loadCache(cacheDir)
  const models = await modelsSeen(cacheDir)
  const model = provider.model
  const out = new Array(texts.length)
  const pending = []
  texts.forEach((text, i) => {
    const hit = lookupTranslation(cache, text, models)
    if (typeof hit === 'string') out[i] = hit
    else pending.push({ i, text })
  })

  // Store both the model-agnostic and the legacy per-model key, so a later run
  // under another model (or an older build) still hits.
  const store = (text, translation) => {
    cache[hashOf(text)] = translation
    cache[hashOf(text, model)] = translation
  }

  let calls = 0
  const usage = { input: 0, output: 0, cacheRead: 0 }

  const callOnce = async (strings) => {
    const result = await translateBatch(provider, strings)
    calls += 1
    usage.input += result.usage?.input ?? 0
    usage.output += result.usage?.output ?? 0
    usage.cacheRead += result.usage?.cacheRead ?? 0
    await recordUsage(cacheDir, model, usageDelta(result.usage))
    return result.translations
  }

  const countFailure = async (e) => {
    calls += 1
    if (e.usage) {
      usage.input += e.usage.input ?? 0
      usage.output += e.usage.output ?? 0
      usage.cacheRead += e.usage.cacheRead ?? 0
      await recordUsage(cacheDir, model, usageDelta(e.usage))
    }
  }

  const isTruncation = (e) =>
    /truncated|did not return a JSON array|not a non-empty array|not an array/i.test(
      String(e && e.message ? e.message : e),
    )

  /** Translate one over-long string by splitting it on paragraph boundaries.
   *  The pieces are independent, so they go out concurrently and are rejoined
   *  in order; serially this was the single slowest path in the whole run. */
  const translateLong = async (text) => {
    const pieces = splitLongText(text)
    const done = await pool(pieces, CONCURRENCY, async (piece) => {
      if (!piece.trim()) return piece
      try {
        const [only] = await callOnce([piece])
        return only
      } catch (e) {
        await countFailure(e)
        if (!isTruncation(e)) throw e
        // One more level: cut this piece in half and retry each side.
        const halves = splitLongText(piece, Math.max(800, Math.floor(piece.length / 2)))
        const retried = await pool(halves, 2, async (half) => {
          if (!half.trim()) return half
          const [only] = await callOnce([half])
          return only
        })
        return retried.join('')
      }
    })
    return done.join('')
  }

  if (pending.length) {
    // Whole messages are grouped up to ~4k chars; anything larger goes through
    // translateLong, which splits it instead of asking for one huge reply.
    const batches = []
    let current = []
    let size = 0
    for (const item of pending) {
      if (item.text.length > 4000) continue
      if (size + item.text.length > 4000 && current.length) {
        batches.push(current)
        current = []
        size = 0
      }
      current.push(item)
      size += item.text.length
    }
    if (current.length) batches.push(current)

    const runBatch = async (batch) => {
      try {
        const results = await callOnce(batch.map((b) => b.text))
        batch.forEach((item, k) => {
          out[item.i] = results[k]
          store(item.text, results[k])
        })
      } catch (e) {
        await countFailure(e)
        if (!isTruncation(e)) throw e
        if (batch.length <= 1) {
          const item = batch[0]
          out[item.i] = await translateLong(item.text)
          store(item.text, out[item.i])
          return
        }
        const mid = Math.ceil(batch.length / 2)
        await runBatch(batch.slice(0, mid))
        await runBatch(batch.slice(mid))
      }
    }

    // Batches are independent requests: send them concurrently, then the
    // over-long messages (which never entered a batch) with the same cap. The
    // cache is written in `finally` so one failed batch cannot throw away the
    // translations that already succeeded.
    try {
      await pool(batches, CONCURRENCY, runBatch)

      const longs = pending.filter((item) => item.text.length > 4000)
      await pool(longs, 2, async (item) => {
        out[item.i] = await translateLong(item.text)
        cache[hashOf(item.text, model)] = out[item.i]
      })
    } finally {
      await saveCache(cacheDir, cache)
    }
  }
  return {
    translations: out,
    cached: texts.length - pending.length,
    translated: pending.length,
    calls,
    usage,
  }
}

/**
 * Read-only lookup for the strings this cache already holds, with '' for the
 * ones never translated. Never calls the model, so the page can bring back an
 * earlier session the moment a trajectory is opened — at no cost.
 */
export async function cachedTranslations(cacheDir, texts) {
  const cache = await loadCache(cacheDir)
  const models = await modelsSeen(cacheDir)
  const translations = texts.map((text) => lookupTranslation(cache, text, models) ?? '')
  return {
    translations,
    cached: translations.filter(Boolean).length,
    missing: translations.filter((t) => !t).length,
    cacheOnly: true,
  }
}

/** Running total of tokens spent, so the cost of a session can be read back. */
async function readUsage(cacheDir) {
  try {
    return JSON.parse(await readFile(join(cacheDir, 'usage.json'), 'utf8'))
  } catch {
    return {}
  }
}

async function recordUsage(cacheDir, model, usage) {
  const all = await readUsage(cacheDir)
  const cur = all[model] ?? { input: 0, output: 0, cacheRead: 0, calls: 0 }
  all[model] = {
    input: cur.input + usage.input,
    output: cur.output + usage.output,
    cacheRead: cur.cacheRead + usage.cacheRead,
    calls: cur.calls + 1,
  }
  await mkdir(cacheDir, { recursive: true })
  await writeFile(join(cacheDir, 'usage.json'), JSON.stringify(all, null, 2), 'utf8')
}

export async function usageSummary(cacheDir) {
  return readUsage(cacheDir)
}

// --------------------------------------------------------------- AI phases

const PHASE_KINDS = ['explore', 'edit', 'run', 'debug', 'analysis', 'other']

const PHASE_PROMPT = `You are labelling the phases of an AI agent's work on a scientific coding task.
You receive the agent's own progress messages in chronological order, each with an index.
Group consecutive messages into phases (usually 6-16) that describe what the agent was actually doing, in the order given.
For each phase return:
- "from": index of its first message (inclusive)
- "to": index of its last message (exclusive)
- "kind": one of "explore" (reading data/docs/tools), "edit" (writing or rewriting code), "run" (executing experiments or the program), "debug" (fixing errors or investigating failures), "analysis" (interpreting results, deciding strategy), "other"
- "title": a specific Simplified Chinese phrase of at most 18 characters saying what this phase did
Rules:
- Phases must cover every message exactly once, with no gaps or overlaps, in ascending order.
- Consecutive messages are often a step's reasoning followed by the narration it produced, so they repeat each other. Treat such a run as ONE phase, not two; near-duplicate neighbours never belong in separate phases.
- Base the title on the actual content, not on generic words like "analysis" or "work".
- Write the title in Chinese prose only: no Latin words except terms that have no standard Chinese equivalent (e.g. Delphes, AUC, BDT, uproot, TTree, pt, eta, phi). Prefer Chinese for jet (喷注), truth (真值), charged (带电), neutral (中性).
Return ONLY a JSON array of objects with exactly these four keys, no other text.`

/** Ask the model to segment the run; returns validated phase objects. */
async function requestPhases(provider, chapters) {
  const payload = chapters.map((c, i) => ({ index: i, text: c.slice(0, 200) }))
  const { apiKey, baseURL, model, format } = provider
  if (!apiKey) throw new Error('No API key configured')
  const userContent = JSON.stringify(payload)

  const body =
    format === 'anthropic'
      ? {
          model,
          // Reasoning models can spend the whole budget thinking before the
          // JSON arrives, so leave generous headroom.
          max_tokens: 24000,
          system: PHASE_PROMPT,
          messages: [{ role: 'user', content: userContent }],
        }
      : {
          model,
          temperature: 0,
          messages: [
            { role: 'system', content: PHASE_PROMPT },
            { role: 'user', content: userContent },
          ],
        }
  const endpoint =
    format === 'anthropic' ? '/v1/messages' : '/v1/chat/completions'
  const headers =
    format === 'anthropic'
      ? {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        }
      : { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }

  const res = await fetch(`${baseURL.replace(/\/$/, '')}${endpoint}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const raw =
    format === 'anthropic'
      ? (data.content || []).map((c) => c.text || '').join('')
      : data.choices?.[0]?.message?.content || ''
  const usage = {
    input:
      (format === 'anthropic' ? data.usage?.input_tokens : data.usage?.prompt_tokens) ?? 0,
    output:
      (format === 'anthropic' ? data.usage?.output_tokens : data.usage?.completion_tokens) ?? 0,
    cacheRead: data.usage?.cache_read_input_tokens ?? 0,
  }
  return { phases: validatePhases(raw, chapters.length), usage }
}

/** Accept only a gap-free, in-order cover of every chapter. */
function validatePhases(raw, count) {
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start === -1 || end === -1) throw new Error('model did not return a JSON array')
  const arr = JSON.parse(raw.slice(start, end + 1))
  if (!Array.isArray(arr) || !arr.length) throw new Error('model reply is not a non-empty array')

  const out = []
  let cursor = 0
  for (const item of arr) {
    const from = Number(item?.from)
    const to = Number(item?.to)
    const kind = PHASE_KINDS.includes(item?.kind) ? item.kind : 'other'
    const title = typeof item?.title === 'string' ? item.title.trim().slice(0, 40) : ''
    if (!Number.isInteger(from) || !Number.isInteger(to)) continue
    if (from !== cursor || to <= from || to > count) continue
    out.push({ from, to, kind, title })
    cursor = to
  }
  if (cursor !== count) throw new Error(`phases cover ${cursor} of ${count} messages`)
  return out
}

const phasesCacheKey = (chapters) => hashOf(chapters.join('\u0000'))

/** The phase map this cache already holds for `chapters`, independent of which
 *  model wrote it (and therefore still there after a model switch). */
export async function cachedPhases(cacheDir, chapters) {
  const cache = await loadCache(join(cacheDir, 'phases'))
  if (cache[phasesCacheKey(chapters)]) return cache[phasesCacheKey(chapters)]
  for (const model of await modelsSeen(cacheDir)) {
    const hit = cache[hashOf(chapters.join('\u0000'), model)]
    if (hit) return hit
  }
  return null
}

/** Segment and title the run with the model, cached by the chapter list.
 *  With `cacheOnly`, a miss returns null instead of calling the model. */
export async function generatePhases(provider, cacheDir, chapters, cacheOnly = false) {
  const hit = await cachedPhases(cacheDir, chapters)
  if (hit) return { ...hit, cached: true }
  if (cacheOnly) return null

  const { phases, usage } = await requestPhases(provider, chapters)
  const result = { phases, usage }
  const cache = await loadCache(join(cacheDir, 'phases'))
  cache[phasesCacheKey(chapters)] = result
  // Keep the legacy per-model key too, so an older build still finds it.
  cache[hashOf(chapters.join('\u0000'), provider.model)] = result
  await mkdir(join(cacheDir, 'phases'), { recursive: true })
  await saveCache(join(cacheDir, 'phases'), cache)
  await recordUsage(cacheDir, provider.model, usage)
  return { ...result, cached: false }
}

/** Cache location: one shared store under the user's home, so any trajectory
 *  that repeats earlier text is served from disk for free. */
export function defaultCacheDir() {
  return join(homedir(), '.hbtv')
}
