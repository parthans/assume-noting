import { expect, it } from 'vitest'
import { threeWay, threeWayModels } from '../src/main/asr/threeWay'
import type { Chunk } from '../src/main/asr/chunker'

const chunk = (s: number): Chunk => ({ track: 'them', startMs: 0, samples: new Float32Array(s * 16000) })
const says = (text: string) => async (c: Chunk) => [{ track: c.track, startMs: 0, endMs: 1, text }]

it('sends Marathi to the Marathi model, the rest to the Hinglish one, and keeps the last language for a short chunk', async () => {
  const guesses = ['mr', 'en'] as const
  let at = 0
  const t = threeWay({ guess: async () => guesses[at++], hindi: says('h'), marathi: says('m') })
  expect((await t(chunk(5)))[0]!.text).toBe('m')
  expect((await t(chunk(1)))[0]!.text).toBe('m')
  expect((await t(chunk(5)))[0]!.text).toBe('h')
  expect(at).toBe(2)
})

it('only for Auto with all three models there', () => {
  const m = '/models/ggml-hinglish-q5_0.bin'
  expect(threeWayModels(m, 'multi', () => true)?.marathi).toBe('/models/ggml-marathi-q5_0.bin')
  expect(threeWayModels(m, 'hi', () => true)).toBeUndefined()
  expect(threeWayModels(m, 'multi', () => false)).toBeUndefined()
})
