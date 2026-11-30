import type { JobInfo } from '../types'

export interface LocalJob {
  info: JobInfo
  trajectory: File
  annotations?: File
  patch?: File
}

async function readJson(file: File | undefined): Promise<unknown> {
  if (!file) return null
  try {
    return JSON.parse(await file.text())
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function readLocalJobs(files: File[]): Promise<LocalJob[]> {
  const byPath = new Map(files.map((file) => [file.webkitRelativePath, file]))
  const trajectories = [...byPath.keys()].filter((path) => /(?:^|[/.])trajectory\.json$/i.test(path))
  const parent = (path: string) => path.slice(0, path.lastIndexOf('/'))
  const converted = new Set(trajectories.filter((path) => /\/trajectory\.json$/i.test(path)).map(parent))
  const selected = trajectories.filter((path) => !/\.trajectory\.json$/i.test(path) || !converted.has(parent(path)))

  return Promise.all(selected.sort().map(async (path) => {
    const parts = path.split('/')
    const folder = parts.slice(0, -1)
    const trial = folder[folder.length - 1] === 'agent' ? folder.slice(0, -1) : folder
    const jobId = trial.length > 1 ? trial[trial.length - 1] : parts[parts.length - 1]
    const model = trial.length > 1 ? trial[trial.length - 2] : ''
    const trialPath = trial.join('/')
    const directory = folder.join('/')
    const annotations = byPath.get(path + '.hbtv.json')
    const patch = byPath.get(trialPath + '/verifier/model_patch.diff')
      ?? byPath.get(directory + '/verifier/model_patch.diff')
      ?? byPath.get(directory + '/model_patch.diff')
    const [text, metrics] = await Promise.all([
      byPath.get(trialPath + '/verifier/reward.txt')?.text().catch(() => ''),
      readJson(byPath.get(trialPath + '/verifier/reward.json')),
    ])
    const value = text?.trim() ? Number(text.trim()) : NaN
    const reward: Record<string, number> = isRecord(metrics)
      ? Object.fromEntries(Object.entries(metrics).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])))
      : {}
    if (Number.isFinite(value)) reward.reward = value

    return {
      info: {
        id: path,
        label: model ? `${model} / ${jobId}` : jobId,
        model,
        jobId,
        status: null,
        reward: Object.keys(reward).length ? reward : null,
        hasAnnotations: !!annotations,
        hasPatch: !!patch,
      },
      trajectory: byPath.get(path)!,
      annotations,
      patch,
    }
  }))
}
