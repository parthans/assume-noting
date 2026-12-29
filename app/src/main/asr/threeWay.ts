/**
 * Auto, when reading a saved recording: Hindi, English and Marathi. Each Indian model is deaf to the other's language (the
 * Hinglish one writes Marathi as Hindi, the Marathi one the reverse), so the app's standard model says which language each
 * chunk is in, and that language's model reads it. English is read by the standard model itself: the Hinglish one hears
 * accented English as Hindi and writes it in Hindi script.
 */
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { LANGUAGE_MODELS } from './languageModel'
import { wavBytes, type Transcribe } from './transcribe'
import type { Chunk } from './chunker'
import type { Spoken } from '../../shared/spoken'

const STANDARD = 'ggml-large-v3-turbo-q5_0.bin'
/** under this a guess at the language is unreliable: the side's last language stands */
const MIN_GUESS_MS = 3000

export type Heard = 'hi' | 'mr' | 'en'

/** the model to guess with (it reads English too) and, when it is there, the one to read Marathi with */
export function threeWayModels(model: string | undefined, spoken: Spoken, exists: (p: string) => boolean = existsSync): { guess: string; marathi?: string } | undefined {
  if (spoken !== 'multi' || !model || basename(model) !== LANGUAGE_MODELS.multi) return undefined
  const guess = join(dirname(model), STANDARD), marathi = join(dirname(model), LANGUAGE_MODELS.mr!)
  return exists(guess) ? { guess, ...(exists(marathi) ? { marathi } : {}) } : undefined
}

/** asks a whisper-server which of the three a chunk is in; undefined when it can't say */
export async function guessLanguage(url: string, c: Chunk, fetchFn: typeof fetch = fetch): Promise<Heard | undefined> {
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(wavBytes(c.samples))], { type: 'audio/wav' }), 'chunk.wav')
  for (const [k, v] of Object.entries({ language: 'auto', response_format: 'verbose_json', temperature: '0.0', beam_size: '1', best_of: '1' })) form.set(k, v)
  const res = await fetchFn(`${url}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(10 * 60_000) })
  if (!res.ok) throw new Error(`whisper-server answered ${res.status}`)
  const probs = ((await res.json()) as { language_probabilities?: Record<string, number> }).language_probabilities ?? {}
  const best = (['hi', 'mr', 'en'] as const).map((l) => [l, probs[l] ?? 0] as const).sort((a, b) => b[1] - a[1])[0]!
  return best[1] > 0 ? best[0] : undefined
}

export function threeWay(o: { guess(c: Chunk): Promise<Heard | undefined>; english: Transcribe; hindi: Transcribe; marathi?: Transcribe }): Transcribe {
  const last: Partial<Record<Chunk['track'], Heard>> = {}
  return async (c, opt) => {
    const short = c.samples.length / 16 < MIN_GUESS_MS
    const heard = (short ? last[c.track] : undefined) ?? await o.guess(c).catch((e) => { console.error('telling the language failed', e); return undefined }) ?? last[c.track]
    if (heard && !short) last[c.track] = heard
    return heard === 'en' ? o.english(c, opt) : heard === 'mr' && o.marathi ? o.marathi(c, opt) : o.hindi(c, opt)
  }
}
