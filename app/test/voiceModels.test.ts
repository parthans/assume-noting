import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { VOICE_MODELS } from '../src/shared/voiceModels'
import { LANGUAGE_MODELS } from '../src/main/asr/languageModel'
import { fakeDownloadDeps } from '../src/main/fake'
import { createVoiceModels } from '../src/main/voiceModels'

const dirs: string[] = []
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'voice-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('voice models', () => {
  it('lists the files the transcriber looks for', () => {
    expect(VOICE_MODELS.map((m) => m.file).sort()).toEqual([...new Set(Object.values(LANGUAGE_MODELS))].sort())
  })
  it('downloads under the real name, then removes', async () => {
    const dir = temp()
    const models = createVoiceModels({ dir, deps: fakeDownloadDeps({ stepMs: 0 }), sha256Override: 'FAKE' })
    await models.download('marathi')
    expect(existsSync(join(dir, 'ggml-marathi-q5_0.bin'))).toBe(true)
    expect(existsSync(join(dir, 'ggml-marathi-q5_0.bin.download'))).toBe(false)
    expect(models.list().find((m) => m.id === 'marathi')?.installed).toBe(true)
    models.remove('marathi')
    expect(models.list().every((m) => !m.installed)).toBe(true)
  })
  it('keeps nothing when the checksum is wrong', async () => {
    const dir = temp()
    const models = createVoiceModels({ dir, deps: fakeDownloadDeps({ stepMs: 0 }), sha256Override: 'something else' })
    await models.download('hinglish')
    expect(existsSync(join(dir, 'ggml-hinglish-q5_0.bin'))).toBe(false)
    expect(models.list().find((m) => m.id === 'hinglish')).toMatchObject({ installed: false, failed: true })
  })
  it('ignores an unknown id', async () => {
    const models = createVoiceModels({ dir: temp(), deps: fakeDownloadDeps({ stepMs: 0 }) })
    await models.download('../../etc')
    expect(models.list().some((m) => m.installed)).toBe(false)
  })
})
