#!/usr/bin/env node
// harbor-trajectory-viewer CLI
// Subcommands:
//   view (default)  serve the web app + a trajectory, open the browser
//   extract         build an annotation scaffold (.hbtv.json) from a trajectory
//   skill install   copy the bundled Claude Code skill into .claude/skills
// Uses only Node.js builtins — zero runtime dependencies.

import { createServer } from 'node:http'
import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join, resolve, dirname, basename, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { buildUnits } from './units.js'
import { resolveProvider, translateTexts, translateBatch, usageSummary, generatePhases, cachedTranslations } from './translate.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(__dirname, '..')
const DIST_DIR = join(PKG_ROOT, 'dist')
const SKILL_DIR = join(PKG_ROOT, 'skill')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
}

const HELP = `
harbor-trajectory-viewer — visualize a Harbor ATIF trajectory in the browser

Usage:
  hbtv [file.json | dir] [options]     Open a trajectory, or a folder of jobs (default: view)
  hbtv extract <file.json> [opts]      Write an annotation scaffold (.hbtv.json)
  hbtv skill install [--dir <dir>]     Install the Claude Code skill into .claude/skills

When given a directory, every trajectory.json found beneath it is discovered as a
selectable "job" (model / job-id, status and reward shown in the sidebar).

View options:
  -p, --port <n>      Port to listen on (default: 4180)
  -a, --ann <file>    Annotation JSON to overlay (default: <file>.hbtv.json if present)
  -P, --patch <file>  Unified diff to show in the Diffs tab (default: the
                      sibling verifier/model_patch.diff if present)
      --no-open       Do not open the browser automatically

Extract options:
  -o, --out <file>    Output path (default: <file>.hbtv.json)
      --lang <name>   Target language to record in the scaffold (e.g. "简体中文")

General:
  -h, --help          Show this help
  -v, --version       Show version

Examples:
  hbtv logs/hello-world.trajectory.json
  hbtv trajectory.json -p 8080 --no-open
  hbtv extract trajectory.json --lang "简体中文"
  hbtv trajectory.json --ann trajectory.hbtv.json
  hbtv skill install
`

async function readVersion() {
  try {
    const pkg = JSON.parse(await readFile(join(PKG_ROOT, 'package.json'), 'utf8'))
    return pkg.version || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

function openBrowser(url) {
  const platform = process.platform
  const cmd =
    platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open'
  const args = platform === 'win32' ? ['/c', 'start', '', url] : [url]
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
    child.on('error', () => {})
    child.unref()
  } catch {
    /* ignore — user can open manually */
  }
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(body)
}

async function serveStatic(res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0])
  if (rel === '/' || rel === '') rel = '/index.html'
  const filePath = join(DIST_DIR, rel)
  if (!filePath.startsWith(DIST_DIR)) {
    send(res, 403, 'Forbidden')
    return
  }
  try {
    const data = await readFile(filePath)
    send(res, 200, data, MIME[extname(filePath)] || 'application/octet-stream')
  } catch {
    // SPA fallback
    try {
      const html = await readFile(join(DIST_DIR, 'index.html'))
      send(res, 200, html, MIME['.html'])
    } catch {
      send(res, 404, 'Not found')
    }
  }
}

// ---------------------------------------------------------------- arg parse
function parseArgs(argv) {
  const a = { port: 4180, open: true, out: undefined, ann: undefined, patch: undefined, lang: undefined, _: [] }
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]
    if (t === '--help' || t === '-h') a.help = true
    else if (t === '--version' || t === '-v') a.version = true
    else if (t === '--no-open') a.open = false
    else if (t === '--port' || t === '-p') a.port = parseInt(argv[++i], 10)
    else if (t.startsWith('--port=')) a.port = parseInt(t.slice(7), 10)
    else if (t === '--out' || t === '-o') a.out = argv[++i]
    else if (t === '--ann' || t === '-a') a.ann = argv[++i]
    else if (t === '--patch' || t === '-P') a.patch = argv[++i]
    else if (t === '--lang') a.lang = argv[++i]
    else if (t === '--dir') a.dir = argv[++i]
    else if (t === '--config') a.config = argv[++i]
    else if (!t.startsWith('-')) a._.push(t)
  }
  if (!Number.isFinite(a.port)) a.port = 4180
  return a
}

// ------------------------------------------------------------- subcommands
async function cmdExtract(args) {
  const file = args._[0]
  if (!file) {
    console.error('✗ extract requires a trajectory file.\n  hbtv extract <file.json>')
    process.exit(1)
  }
  const abs = resolve(process.cwd(), file)
  if (!existsSync(abs)) {
    console.error(`✗ File not found: ${abs}`)
    process.exit(1)
  }
  const raw = await readFile(abs, 'utf8')
  const units = buildUnits(raw)
  const scaffold = { version: 1, targetLang: args.lang || '', units }
  const out = args.out ? resolve(process.cwd(), args.out) : abs + '.hbtv.json'
  await writeFile(out, JSON.stringify(scaffold, null, 2) + '\n', 'utf8')
  const texts = units.filter((u) => u.type === 'text').length
  const clusters = units.filter((u) => u.type === 'cluster').length
  console.log(`✓ Wrote annotation scaffold: ${out}`)
  console.log(`  ${texts} text unit(s), ${clusters} tool-cluster(s).`)
  console.log('  Fill in "summary" / "translation" fields, then:')
  console.log(`    hbtv "${file}" --ann "${out}"`)
}

async function cmdSkillInstall(args) {
  if (!existsSync(SKILL_DIR)) {
    console.error(`✗ Bundled skill not found at ${SKILL_DIR}`)
    process.exit(1)
  }
  const targetRoot = resolve(process.cwd(), args.dir || '.')
  const dest = join(targetRoot, '.claude', 'skills')
  await mkdir(dest, { recursive: true })
  await cp(SKILL_DIR, dest, { recursive: true })
  console.log(`✓ Installed skill(s) into ${dest}`)
  console.log('  Restart Claude Code (or reload) to pick up the new skill.')
}

// ------------------------------------------------------- multi-job discovery
// Trajectory file names Harbor / adapters commonly write.
const TRAJ_RE = /(^|[.])trajectory\.json$/i
// The agent's own dump (`mini-swe-agent.trajectory.json` and friends) sits next
// to the converted ATIF file and uses the same suffix, but it is the raw
// provider format: no `steps`, and its prose lives in `reasoning_content` that
// the ATIF conversion drops. Scanning it as well would list every trial twice,
// once as a blank page. Prefer the plain `trajectory.json` when both exist.
const RAW_AGENT_TRAJ_RE = /\.trajectory\.json$/i
// Directories not worth descending into when scanning a jobs folder.
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__'])

/** Recursively collect absolute paths of trajectory files under `root`. */
async function findTrajectories(root, depth = 0, out = []) {
  if (depth > 12) return out
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const full = join(root, e.name)
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue
      await findTrajectories(full, depth + 1, out)
    } else if (e.isFile() && TRAJ_RE.test(e.name)) {
      out.push(full)
    }
  }
  return out
}

/** Drop a raw agent dump when the converted `trajectory.json` sits beside it. */
function preferConverted(files) {
  const converted = new Set(
    files.filter((f) => !RAW_AGENT_TRAJ_RE.test(basename(f))).map((f) => dirname(f)),
  )
  return files.filter((f) => {
    if (!RAW_AGENT_TRAJ_RE.test(basename(f))) return true
    return !converted.has(dirname(f))
  })
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Locate a canonical model patch for a trajectory. Mirrors the reward.json
 * convention (a `verifier/` sibling of the agent dir), with a couple of
 * fallbacks for flatter layouts. Returns an absolute path or null.
 */
function findPatch(trajPath) {
  const dir = dirname(trajPath)
  const candidates = [
    join(dir, '..', 'verifier', 'model_patch.diff'),
    join(dir, 'verifier', 'model_patch.diff'),
    join(dir, 'model_patch.diff'),
  ]
  for (const c of candidates) if (existsSync(c)) return c
  return null
}

/** Nearest ancestor directory (inclusive of parents) that contains `job.json`. */
function findJobDir(trajPath, rootDir) {
  let dir = dirname(trajPath)
  const rootAbs = resolve(rootDir)
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, 'job.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir || dir === rootAbs || !dir.startsWith(rootAbs)) break
    dir = parent
  }
  return null
}

/** Build the jobs manifest by scanning a directory for trajectory files. */
async function buildJobManifest(rootDir) {
  const files = preferConverted(await findTrajectories(rootDir))
  files.sort()
  const jobs = []
  for (let i = 0; i < files.length; i++) {
    const trajPath = files[i]
    const jobDir = findJobDir(trajPath, rootDir)
    const jobJson = jobDir ? await readJson(join(jobDir, 'job.json')) : null
    // Layout under the scan root. Two shapes are common:
    //   <root>/<model>/<trial>/agent/trajectory.json   (Harbor exports)
    //   <root>/<trial>/agent/trajectory.json           (one model per folder)
    // The trial dir is the one holding `agent/`, so use its name as the job id
    // when there is no job.json, and take the model from the segment above it.
    const agentDir = dirname(trajPath)
    const trialDir = dirname(agentDir)
    const rel = relative(rootDir, trialDir)
    const segs = rel ? rel.split(sep) : []
    const trialName = segs.length ? segs[segs.length - 1] : basename(trialDir)
    const model = segs.length > 1 ? segs[0] : jobJson?.spec?.model || ''
    const jobId = jobJson?.job_id || trialName
    const verifierDir = join(trialDir, 'verifier')
    const reward = await readJson(join(verifierDir, 'reward.json'))
    const rewardText = await readFile(join(verifierDir, 'reward.txt'), 'utf8').catch(() => '')
    const scalarReward = rewardText.trim() ? Number(rewardText.trim()) : NaN
    const annPath = trajPath + '.hbtv.json'
    const patchPath = findPatch(trajPath)
    jobs.push({
      id: String(i),
      label: model ? `${model} / ${jobId}` : jobId,
      model,
      jobId,
      status: jobJson?.status || null,
      reward: Number.isFinite(scalarReward)
        ? { ...(reward && typeof reward === 'object' ? reward : {}), reward: scalarReward }
        : reward && typeof reward === 'object' ? reward : null,
      _trajPath: trajPath,
      _annPath: existsSync(annPath) ? annPath : null,
      _patchPath: patchPath,
    })
  }
  return jobs
}

/** Public (contents-free) view of a job manifest entry. */
function publicJob(j) {
  return {
    id: j.id,
    label: j.label,
    model: j.model,
    jobId: j.jobId,
    status: j.status,
    reward: j.reward,
    hasAnnotations: Boolean(j._annPath),
    hasPatch: Boolean(j._patchPath),
  }
}

async function cmdView(args) {
  if (!existsSync(DIST_DIR)) {
    console.error(
      '✗ Built web assets not found (dist/).\n' +
        '  If you are running from source, build first:  npm run build',
    )
    process.exit(1)
  }

  let trajectory = null
  let trajectoryName = null
  let annotations = null
  let patch = null // canonical model patch (verifier/model_patch.diff) if present
  let jobs = null // multi-job manifest when a directory is opened

  if (args._[0]) {
    const abs = resolve(process.cwd(), args._[0])
    if (!existsSync(abs)) {
      console.error(`✗ File not found: ${abs}`)
      process.exit(1)
    }
    const isDir = (await import('node:fs')).statSync(abs).isDirectory()

    if (isDir) {
      jobs = await buildJobManifest(abs)
      if (jobs.length === 0) {
        console.error(`✗ No trajectory.json files found under ${abs}`)
        process.exit(1)
      }
      trajectoryName = abs
    } else {
      trajectory = await readFile(abs)
      trajectoryName = abs

      // Annotations: explicit --ann, else sibling <file>.hbtv.json if present.
      const annPath = args.ann ? resolve(process.cwd(), args.ann) : abs + '.hbtv.json'
      if (existsSync(annPath)) {
        try {
          annotations = await readFile(annPath)
          console.log(`  annotations: ${annPath}`)
        } catch {
          /* ignore */
        }
      }

      // Model patch: explicit --patch, else the conventional verifier sibling.
      const patchPath = args.patch ? resolve(process.cwd(), args.patch) : findPatch(abs)
      if (patchPath && existsSync(patchPath)) {
        try {
          patch = await readFile(patchPath)
          console.log(`  patch:       ${patchPath}`)
        } catch {
          /* ignore */
        }
      }
    }
  }

  const jobById = (url) => {
    const m = url.match(/^\/api\/jobs\/([^/]+)/)
    if (!m || !jobs) return null
    return jobs.find((j) => j.id === m[1]) || null
  }

  const configPath = args.config ? resolve(process.cwd(), args.config) : null
  // `provider` is mutable: a settings change from the browser replaces it for
  // every later request without restarting the server.
  let provider = await resolveProvider(configPath)
  const cacheDir = resolve(
    process.env.HBTV_CACHE_DIR || resolve(process.env.HOME || process.env.USERPROFILE || '.', '.hbtv'),
  )
  const keysFile = join(cacheDir, 'keys.json')
  const maskKey = (k) => (k.length <= 8 ? '••••' : `${k.slice(0, 4)}…${k.slice(-3)}`)

  // Keyring: env keys (read-only) + user-saved key profiles persisted in ~/.hbtv/keys.json.
  const envProfiles = {
    HBTV_API_KEY: { model: provider.model, baseURL: provider.baseURL, format: provider.format },
    WORKAI_API_KEY: { model: 'deepseek-v4-1-flash-261017', baseURL: 'https://workai.mindflow.com.cn', format: 'anthropic' },
    ANTHROPIC_API_KEY: { model: 'claude-sonnet-4-5', baseURL: 'https://api.anthropic.com', format: 'anthropic' },
    OPENAI_API_KEY: { model: 'gpt-4o-mini', baseURL: 'https://api.openai.com', format: 'openai' },
  }
  const keyRing = []
  for (const name of ['HBTV_API_KEY', 'WORKAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY']) {
    const val = process.env[name]?.trim()
    if (val) keyRing.push({ id: `env:${name}`, label: name, key: val, source: 'env', ...envProfiles[name] })
  }
  if (provider.apiKey && !keyRing.some((k) => k.key === provider.apiKey)) {
    keyRing.push({
      id: 'config',
      label: 'config file',
      key: provider.apiKey,
      source: 'env',
      model: provider.model,
      baseURL: provider.baseURL,
      format: provider.format,
    })
  }
  let savedActiveId = ''
  if (existsSync(keysFile)) {
    try {
      const raw = JSON.parse(await readFile(keysFile, 'utf8'))
      const items = Array.isArray(raw) ? raw : Array.isArray(raw?.keys) ? raw.keys : []
      if (!Array.isArray(raw) && typeof raw?.activeKeyId === 'string') savedActiveId = raw.activeKeyId
      for (const item of items) {
        if (item && typeof item.id === 'string' && typeof item.label === 'string' && typeof item.key === 'string' && item.key.trim()) {
          keyRing.push({
            id: item.id,
            label: item.label,
            key: item.key.trim(),
            source: 'saved',
            model: typeof item.model === 'string' && item.model.trim() ? item.model.trim() : undefined,
            baseURL: typeof item.baseURL === 'string' && item.baseURL.trim() ? item.baseURL.trim() : undefined,
            format: item.format === 'anthropic' || item.format === 'openai' ? item.format : undefined,
          })
        }
      }
    } catch {
      /* ignore corrupt keys.json */
    }
  }
  let activeKeyId = ''
  if (savedActiveId) {
    const savedEntry = keyRing.find((k) => k.id === savedActiveId)
    if (savedEntry) {
      activeKeyId = savedEntry.id
      provider = {
        ...provider,
        apiKey: savedEntry.key,
        ...(savedEntry.model ? { model: savedEntry.model } : {}),
        ...(savedEntry.baseURL ? { baseURL: savedEntry.baseURL } : {}),
        ...(savedEntry.format ? { format: savedEntry.format } : {}),
      }
    }
  }
  if (!activeKeyId) {
    activeKeyId = keyRing.find((k) => k.key === provider.apiKey)?.id || ''
  }

  const saveKeys = async () => {
    await mkdir(cacheDir, { recursive: true })
    const saved = keyRing
      .filter((k) => k.source === 'saved')
      .map(({ id, label, key, model, baseURL, format }) => ({ id, label, key, model, baseURL, format }))
    await writeFile(keysFile, JSON.stringify({ activeKeyId, keys: saved }, null, 2), 'utf8')
  }

  /** GET /api/config → the active model and gateway, never the key itself. */
  const handleConfigGet = (res) => {
    const { model, baseURL, format, apiKey } = provider
    const activeEntry = keyRing.find((k) => k.id === activeKeyId)
    send(
      res,
      200,
      JSON.stringify({
        model,
        baseURL,
        format,
        // Show only whether a key is present and where it came from.
        keySet: Boolean(apiKey),
        keySource: activeEntry ? activeEntry.label : apiKey ? 'custom' : 'none',
        activeKeyId,
        keys: keyRing.map((k) => ({
          id: k.id,
          label: k.label,
          masked: maskKey(k.key),
          source: k.source,
          active: k.id === activeKeyId,
          model: k.model,
          baseURL: k.baseURL,
          format: k.format,
        })),
        presets: [
          { label: 'WorkAI · deepseek-v4-1-flash', baseURL: 'https://workai.mindflow.com.cn', model: 'deepseek-v4-1-flash-261017', format: 'anthropic' },
          { label: 'WorkAI · claude', baseURL: 'https://workai.mindflow.com.cn', model: 'claude-sonnet-4-5-20250929', format: 'anthropic' },
          { label: 'DeepSeek 官方', baseURL: 'https://api.deepseek.com', model: 'deepseek-flash', format: 'openai' },
          { label: 'Anthropic 官方', baseURL: 'https://api.anthropic.com', model: 'claude-sonnet-4-5', format: 'anthropic' },
          { label: 'OpenAI 官方', baseURL: 'https://api.openai.com', model: 'gpt-4o-mini', format: 'openai' },
        ],
      }),
      MIME['.json'],
    )
  }

  /** POST /api/config { model?, baseURL?, format?, apiKey?, keyId?, addKey?, deleteKeyId? } → the new config */
  const handleConfigPost = async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return void send(res, 400, JSON.stringify({ error: 'invalid JSON body' }), MIME['.json'])
    }
    const next = { ...provider }
    if (typeof body.model === 'string' && body.model.trim()) next.model = body.model.trim()
    if (typeof body.baseURL === 'string' && body.baseURL.trim()) next.baseURL = body.baseURL.trim()
    if (body.format === 'anthropic' || body.format === 'openai') next.format = body.format

    if (body.addKey && typeof body.addKey.apiKey === 'string' && body.addKey.apiKey.trim()) {
      const key = body.addKey.apiKey.trim()
      const id = `key-${Date.now().toString(36)}`
      const label = (typeof body.addKey.label === 'string' && body.addKey.label.trim()) || `Key ${keyRing.length + 1}`
      const kModel = typeof body.addKey.model === 'string' && body.addKey.model.trim() ? body.addKey.model.trim() : next.model
      const kBaseURL = typeof body.addKey.baseURL === 'string' && body.addKey.baseURL.trim() ? body.addKey.baseURL.trim() : next.baseURL
      const kFormat = body.addKey.format === 'anthropic' || body.addKey.format === 'openai' ? body.addKey.format : next.format
      keyRing.push({ id, label, key, source: 'saved', model: kModel, baseURL: kBaseURL, format: kFormat })
      await saveKeys()
      next.apiKey = key
      next.model = kModel
      next.baseURL = kBaseURL
      next.format = kFormat
      activeKeyId = id
    } else if (typeof body.keyId === 'string' && body.keyId) {
      const entry = keyRing.find((k) => k.id === body.keyId)
      if (entry) {
        next.apiKey = entry.key
        if (entry.model) next.model = entry.model
        if (entry.baseURL) next.baseURL = entry.baseURL
        if (entry.format) next.format = entry.format
        activeKeyId = entry.id
        await saveKeys()
      }
    } else if (body.editKey && typeof body.editKey.id === 'string') {
      const entry = keyRing.find((k) => k.id === body.editKey.id && k.source === 'saved')
      if (entry) {
        if (typeof body.editKey.label === 'string' && body.editKey.label.trim()) entry.label = body.editKey.label.trim()
        if (typeof body.editKey.apiKey === 'string' && body.editKey.apiKey.trim()) entry.key = body.editKey.apiKey.trim()
        if (typeof body.editKey.model === 'string' && body.editKey.model.trim()) entry.model = body.editKey.model.trim()
        if (typeof body.editKey.baseURL === 'string' && body.editKey.baseURL.trim()) entry.baseURL = body.editKey.baseURL.trim()
        if (body.editKey.format === 'anthropic' || body.editKey.format === 'openai') entry.format = body.editKey.format
        await saveKeys()
        next.apiKey = entry.key
        if (entry.model) next.model = entry.model
        if (entry.baseURL) next.baseURL = entry.baseURL
        if (entry.format) next.format = entry.format
        activeKeyId = entry.id
      }
    } else if (typeof body.deleteKeyId === 'string' && body.deleteKeyId) {
      const idx = keyRing.findIndex((k) => k.id === body.deleteKeyId && k.source === 'saved')
      if (idx >= 0) {
        keyRing.splice(idx, 1)
        await saveKeys()
        if (activeKeyId === body.deleteKeyId) {
          if (keyRing.length > 0) {
            const first = keyRing[0]
            activeKeyId = first.id
            next.apiKey = first.key
            if (first.model) next.model = first.model
            if (first.baseURL) next.baseURL = first.baseURL
            if (first.format) next.format = first.format
          } else {
            activeKeyId = ''
            next.apiKey = ''
          }
        }
      }
    } else if (typeof body.apiKey === 'string') {
      // An empty key clears it; omitting the field keeps the current one.
      next.apiKey = body.apiKey.trim()
      activeKeyId = keyRing.find((k) => k.key === next.apiKey)?.id || ''
    } else {
      // Updating model/baseURL/format while a saved key is active persists those fields to that key profile.
      const activeEntry = keyRing.find((k) => k.id === activeKeyId && k.source === 'saved')
      if (activeEntry) {
        activeEntry.model = next.model
        activeEntry.baseURL = next.baseURL
        activeEntry.format = next.format
        await saveKeys()
      }
    }

    provider = next
    console.log(`  config: ${provider.model} @ ${provider.baseURL} (${provider.format})`)
    send(res, 200, JSON.stringify({ ok: true, model: provider.model, baseURL: provider.baseURL, format: provider.format }), MIME['.json'])
  }

  /** POST /api/test → one tiny request, so the user can verify a switch. */
  const handleTest = async (req, res) => {
    if (!provider.apiKey) {
      return void send(res, 200, JSON.stringify({ ok: false, error: 'no API key' }), MIME['.json'])
    }
    try {
      const result = await translateBatch(provider, ['Hello'])
      send(res, 200, JSON.stringify({ ok: true, sample: result.translations[0] }), MIME['.json'])
    } catch (e) {
      send(res, 200, JSON.stringify({ ok: false, error: String(e.message || e) }), MIME['.json'])
    }
  }

  /** POST /api/translate { texts, cacheOnly? } → { translations, cached, translated }
   *  `cacheOnly` only reads the disk cache: it restores an earlier session on
   *  open without spending a model call, and works without an API key. */
  const handleTranslate = async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return void send(res, 400, JSON.stringify({ error: 'invalid JSON body' }), MIME['.json'])
    }
    const texts = Array.isArray(body?.texts) ? body.texts.filter((s) => typeof s === 'string') : []
    if (!texts.length) {
      return void send(res, 400, JSON.stringify({ error: 'texts must be a non-empty array' }), MIME['.json'])
    }
    if (body?.cacheOnly) {
      try {
        return void send(res, 200, JSON.stringify(await cachedTranslations(cacheDir, texts)), MIME['.json'])
      } catch (e) {
        return void send(res, 502, JSON.stringify({ error: String(e.message || e) }), MIME['.json'])
      }
    }
    if (!provider.apiKey) {
      return void send(
        res,
        503,
        JSON.stringify({ error: 'no API key: set HBTV_API_KEY (or ANTHROPIC_API_KEY / OPENAI_API_KEY)' }),
        MIME['.json'],
      )
    }
    try {
      const result = await translateTexts(provider, cacheDir, texts)
      // Include the running total so the UI can show what this session cost.
      send(res, 200, JSON.stringify({ ...result, total: await usageSummary(cacheDir) }), MIME['.json'])
    } catch (e) {
      // Surface the failure in the launcher window, not only in the browser.
      console.error(`✗ translate: ${e.message || e}`)
      send(res, 502, JSON.stringify({ error: String(e.message || e) }), MIME['.json'])
    }
  }

  /** POST /api/phases { chapters, cacheOnly? } → { phases, cached } */
  const handlePhases = async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return void send(res, 400, JSON.stringify({ error: 'invalid JSON body' }), MIME['.json'])
    }
    const chapters = Array.isArray(body?.chapters)
      ? body.chapters.filter((s) => typeof s === 'string')
      : []
    if (!chapters.length) {
      return void send(res, 400, JSON.stringify({ error: 'chapters must be a non-empty array' }), MIME['.json'])
    }
    const cacheOnly = Boolean(body?.cacheOnly)
    if (!cacheOnly && !provider.apiKey) {
      return void send(res, 503, JSON.stringify({ error: 'no API key configured' }), MIME['.json'])
    }
    try {
      const result = await generatePhases(provider, cacheDir, chapters, cacheOnly)
      if (!result) return void send(res, 204, '')
      send(res, 200, JSON.stringify(result), MIME['.json'])
    } catch (e) {
      console.error(`✗ phases: ${e.message || e}`)
      send(res, 502, JSON.stringify({ error: String(e.message || e) }), MIME['.json'])
    }
  }

  // A bare http://localhost:<port>/ should land in the viewer, not the public
  // marketing page. Inject a one-line hash jump into index.html — a redirect
  // would loop, because the browser re-requests '/' and never sends the hash.
  const LOCAL_ENTRY = Buffer.from(
    '<script>if(!location.hash)location.replace(location.pathname+"#/live-demo")</script>',
    'utf8',
  )
  const serveLocalIndex = async (res) => {
    try {
      const html = await readFile(join(DIST_DIR, 'index.html'))
      const at = html.indexOf('</head>')
      const body = at === -1 ? html : Buffer.concat([html.subarray(0, at), LOCAL_ENTRY, html.subarray(at)])
      send(res, 200, body, MIME['.html'])
    } catch {
      send(res, 404, 'Not found')
    }
  }

  const server = createServer(async (req, res) => {
    const url = req.url || '/'

    if (url === '/' || url === '/index.html') {
      await serveLocalIndex(res)
      return
    }

    if (url === '/api/translate' && req.method === 'POST') {
      await handleTranslate(req, res)
      return
    }
    // Lets the page tell a current server (which can restore from disk without a
    // model call) from an older one, where a `cacheOnly` request would spend
    // tokens translating every message on open.
    if (url === '/api/capabilities') {
      return void send(res, 200, JSON.stringify({ cacheRestore: true }), MIME['.json'])
    }
    if (url === '/api/config') {
      if (req.method === 'POST') return void (await handleConfigPost(req, res))
      return void handleConfigGet(res)
    }
    if (url === '/api/test' && req.method === 'POST') {
      await handleTest(req, res)
      return
    }
    if (url === '/api/phases' && req.method === 'POST') {
      await handlePhases(req, res)
      return
    }

    // Multi-job endpoints.
    if (url === '/api/jobs' || url.startsWith('/api/jobs?')) {
      if (jobs) send(res, 200, JSON.stringify(jobs.map(publicJob)), MIME['.json'])
      else send(res, 204, '')
      return
    }
    if (url.startsWith('/api/jobs/')) {
      const job = jobById(url)
      if (!job) return void send(res, 404, 'Unknown job')
      if (/\/annotations(\?|$)/.test(url)) {
        if (job._annPath) send(res, 200, await readFile(job._annPath), MIME['.json'])
        else send(res, 204, '')
        return
      }
      if (/\/patch(\?|$)/.test(url)) {
        if (job._patchPath) send(res, 200, await readFile(job._patchPath), 'text/plain; charset=utf-8')
        else send(res, 204, '')
        return
      }
      // default: the trajectory content
      res.setHeader('X-Trajectory-Name', encodeURIComponent(job.label))
      send(res, 200, await readFile(job._trajPath), MIME['.json'])
      return
    }

    // Single-file endpoints.
    if (url.startsWith('/api/trajectory')) {
      if (trajectory) {
        res.setHeader('X-Trajectory-Name', encodeURIComponent(basename(trajectoryName || '')))
        send(res, 200, trajectory, MIME['.json'])
      } else send(res, 204, '')
      return
    }
    if (url.startsWith('/api/annotations')) {
      if (annotations) send(res, 200, annotations, MIME['.json'])
      else send(res, 204, '')
      return
    }
    if (url.startsWith('/api/patch')) {
      if (patch) send(res, 200, patch, 'text/plain; charset=utf-8')
      else send(res, 204, '')
      return
    }
    await serveStatic(res, url)
  })

  const listen = (port, attemptsLeft) => {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && attemptsLeft > 0) listen(port + 1, attemptsLeft - 1)
      else {
        console.error(`✗ Server error: ${err.message}`)
        process.exit(1)
      }
    })
    server.listen(port, () => {
      // Open the viewer route directly (`#/live-demo`); the site root (`#/`) is
      // the marketing landing page, which the CLI should skip.
      const uiUrl = `http://localhost:${port}/#/live-demo`
      console.log('\n  ⚓ Harbor Trajectory Viewer')
      if (jobs) {
        console.log(`  dir:   ${trajectoryName}`)
        console.log(`  jobs:  ${jobs.length} trajectory file(s) discovered`)
      } else if (trajectoryName) console.log(`  file:  ${trajectoryName}`)
      else console.log('  mode:  upload (drop a .json in the browser)')
      console.log(`  url:   ${uiUrl}`)
      console.log('\n  Press Ctrl+C to stop.\n')
      if (args.open) openBrowser(uiUrl)
    })
  }
  listen(args.port, 15)
}

async function main() {
  const argv = process.argv.slice(2)
  const args = parseArgs(argv)

  if (args.version) {
    process.stdout.write((await readVersion()) + '\n')
    return
  }

  const sub = args._[0]
  if (sub === 'extract') {
    args._ = args._.slice(1)
    if (args.help) return void process.stdout.write(HELP)
    return cmdExtract(args)
  }
  if (sub === 'skill') {
    // `hbtv skill install`
    args._ = args._.slice(1)
    if (args._[0] === 'install' || args._.length === 0) {
      args._ = args._.slice(1)
      return cmdSkillInstall(args)
    }
    console.error('✗ Unknown skill command. Use: hbtv skill install')
    process.exit(1)
  }
  if (args.help) return void process.stdout.write(HELP)

  return cmdView(args)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
