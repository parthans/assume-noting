import { existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { VOICE_MODELS, type VoiceModelId, type VoiceModelState } from '../shared/voiceModels'
import { ensureFile, realDeps, type DownloadDeps } from './downloader'

/**
 * The optional speech models in Settings. A download goes to `<file>.download` and takes its real name only once its
 * checksum matches, so a meeting never starts on half a model.
 */
export function createVoiceModels(o: { dir: string; deps?: DownloadDeps; sha256Override?: string; onChange?: () => void }) {
  const jobs = new Map<VoiceModelId, { abort: AbortController; fraction: number }>()
  const failed = new Set<VoiceModelId>()
  const changed = () => o.onChange?.()
  const find = (id: unknown) => VOICE_MODELS.find((m) => m.id === id)

  return {
    list: (): VoiceModelState[] => VOICE_MODELS.map((m) => ({ id: m.id, installed: existsSync(join(o.dir, m.file)), progress: jobs.get(m.id)?.fraction, failed: failed.has(m.id) })),
    async download(id: unknown): Promise<void> {
      const m = find(id)
      if (!m || jobs.has(m.id) || existsSync(join(o.dir, m.file))) return
      const job = { abort: new AbortController(), fraction: 0 }
      jobs.set(m.id, job)
      failed.delete(m.id)
      changed()
      try {
        const path = await ensureFile({
          url: m.url, sha256: o.sha256Override ?? m.sha256, sizeGB: m.sizeGB, dir: o.dir, fileName: `${m.file}.download`, signal: job.abort.signal,
          onProgress: (p) => {
            // whole percents only: the download reports far more often than a screen needs
            if (Math.floor(p.fraction * 100) === Math.floor(job.fraction * 100)) return
            job.fraction = p.fraction
            changed()
          },
        }, o.deps ?? realDeps)
        renameSync(path, join(o.dir, m.file))
        rmSync(`${path}.ok`, { force: true })
      } catch (err) {
        if (!job.abort.signal.aborted) {
          console.warn(`voice model ${m.id} did not download`, err)
          failed.add(m.id)
        }
      } finally {
        jobs.delete(m.id)
        changed()
      }
    },
    cancel(id: unknown): void {
      const m = find(id)
      if (m) jobs.get(m.id)?.abort.abort()
    },
    remove(id: unknown): void {
      const m = find(id)
      if (!m || jobs.has(m.id)) return
      rmSync(join(o.dir, m.file), { force: true })
      changed()
    },
  }
}
