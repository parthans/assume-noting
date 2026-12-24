import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Track } from '../capture'
import type { Pipeline } from './pipeline'

/** A saved track (m4a, ogg, wav) as 16 kHz mono PCM, by macOS's own afconvert. File time is meeting time (yogurt-audio). */
export async function decodeTrack(file: string): Promise<Int16Array> {
  const dir = await mkdtemp(join(tmpdir(), 'transcribe-'))
  try {
    const wav = join(dir, 'a.wav')
    await promisify(execFile)('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', file, wav])
    const b = await readFile(wav)
    // walk the RIFF chunks to the samples
    let at = 12
    while (at + 8 <= b.length && b.toString('ascii', at, at + 4) !== 'data') { const n = b.readUInt32LE(at + 4); at += 8 + n + (n % 2) }
    if (at + 8 > b.length) throw new Error(`no audio data in ${file}`)
    const n = Math.floor(Math.min(b.readUInt32LE(at + 4), b.length - at - 8) / 2), out = new Int16Array(n)
    for (let i = 0; i < n; i++) out[i] = b.readInt16LE(at + 8 + i * 2)
    return out
  } finally { await rm(dir, { recursive: true, force: true }) }
}

const BLOCK = 1600 // 100 ms, as the recorder sends it

/** a quiet voice is brought up to about this loudness (RMS of its loudest 100 ms nearby) */
const TARGET = 0.1
const MAX_GAIN = 12
/** under this there is nobody talking to bring up, only the room */
const NOISE_ONLY = 0.0008
/** the room's own noise is never brought above this, and only what stands this many times over it counts as a voice */
const NOISE_CEILING = 0.01
const ABOVE_NOISE = 4
const NEARBY = 20 // windows each side: 2 s

/**
 * Quiet stretches made louder, which only a finished recording allows: the loudness around each moment is known, so a
 * far or soft voice is heard by the chunker and the model instead of being dropped as silence. Never makes anything quieter.
 */
export function levelled(samples: Int16Array): Int16Array {
  const win = BLOCK, n = Math.ceil(samples.length / win)
  const rms = Array.from({ length: n }, (_, w) => {
    const from = w * win, to = Math.min(samples.length, from + win)
    let sum = 0
    for (let i = from; i < to; i++) sum += (samples[i] / 32768) ** 2
    return Math.sqrt(sum / (to - from))
  })
  // the track's room noise: its quietest tenth
  const floor = [...rms].sort((a, b) => a - b)[Math.floor(n * 0.1)] ?? 0
  const most = Math.min(MAX_GAIN, Math.max(1, floor ? NOISE_CEILING / floor : MAX_GAIN))
  const gain = rms.map((_, w) => {
    let loudest = 0
    for (let k = Math.max(0, w - NEARBY); k <= Math.min(n - 1, w + NEARBY); k++) loudest = Math.max(loudest, rms[k])
    return loudest < Math.max(NOISE_ONLY, floor * ABOVE_NOISE) ? 1 : Math.min(most, Math.max(1, TARGET / loudest))
  })
  const out = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    // from one window's gain to the next without a step
    const at = i / win - 0.5, a = Math.max(0, Math.floor(at)), b = Math.min(n - 1, a + 1), f = Math.min(1, Math.max(0, at - a))
    out[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * (gain[a] + (gain[b] - gain[a]) * f))))
  }
  return out
}

/** how much audio may wait for whisper before feeding pauses: well under the pipeline's limit, so nothing is ever dropped */
const MAX_WAITING_MS = 30_000
/**
 * A finished recording through the live pipeline, both sides in step on meeting time, only as fast as whisper reads it:
 * unlike during the call, nothing is skipped however slow the model is.
 */
export async function feedPipeline(tracks: Partial<Record<Track, Int16Array>>, pipeline: Pick<Pipeline, 'push' | 'finish' | 'backlogMs'>, onProgress?: (share: number) => void): Promise<void> {
  const list = (['them', 'me'] as const).flatMap((t) => (tracks[t] ? [[t, tracks[t]!, levelled(tracks[t]!)] as const] : []))
  const longest = Math.max(0, ...list.map(([, s]) => s.length))
  for (let at = 0; at < longest; at += BLOCK) {
    for (const [t, s, loud] of list) {
      if (at >= s.length) continue
      const size = Math.min(BLOCK, s.length - at), block = new Float32Array(size), read = new Float32Array(size)
      for (let i = 0; i < size; i++) { block[i] = s[at + i] / 32768; read[i] = loud[at + i] / 32768 }
      pipeline.push(t, at / 16, block, read)
    }
    if (at % (BLOCK * 10) === 0) {
      while (pipeline.backlogMs() > MAX_WAITING_MS) await new Promise((r) => setTimeout(r, 100))
      onProgress?.(Math.min(0.99, Math.max(0, at - pipeline.backlogMs() * 16) / longest))
    }
  }
  await pipeline.finish()
}
