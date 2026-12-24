import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Spoken } from '../../shared/spoken'

/** Auto (Multi-language) listens for these, first one first: what the Hinglish model was trained on */
export const AUTO_LANGUAGES = ['hi', 'en'] as const

/**
 * Speech models for one spoken language, kept next to the app's own in models/asr. Whisper fine-tunes in whisper.cpp's
 * format, put there by hand (scripts/indian-models.md). Without the file the app's own model listens, as before.
 */
export const LANGUAGE_MODELS: Partial<Record<Spoken, string>> = {
  multi: 'ggml-hinglish-q5_0.bin',
  hi: 'ggml-hinglish-q5_0.bin',
  mr: 'ggml-marathi-q5_0.bin',
}

export function modelForLanguage(standard: string | undefined, spoken: Spoken, exists: (p: string) => boolean = existsSync): string | undefined {
  const file = LANGUAGE_MODELS[spoken]
  if (!standard || !file) return standard
  const own = join(dirname(standard), file)
  return exists(own) ? own : standard
}

/** Marathi listens for these: people mix in English, which the Marathi model gets entirely wrong when told it is Marathi */
export const MARATHI_LANGUAGES = ['mr', 'en'] as const

/** the languages to choose between on every chunk: only with that choice's own model listening */
export const autoLanguages = (model: string | undefined, spoken: Spoken): readonly string[] | undefined => {
  if (!model || basename(model) !== LANGUAGE_MODELS[spoken]) return undefined
  if (spoken === 'multi') return AUTO_LANGUAGES
  return spoken === 'mr' ? MARATHI_LANGUAGES : undefined
}
