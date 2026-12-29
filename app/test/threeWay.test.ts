import { expect, it } from 'vitest'
import { threeWay, threeWayModels } from '../src/main/asr/threeWay'
import type { Chunk } from '../src/main/asr/chunker'

const chunk = (s: number): Chunk => ({ track: 'them', startMs: 0, samples: new Float32Array(s * 16000) })
const says = (text: string) => async (c: Chunk) => [{ track: c.track, startMs: 0, endMs: 1, text }]

it('sends each language to its own model, and keeps the last language for a short chunk', async () => {
  const guesses = ['mr', 'en', 'hi'] as const
  let at = 0
  const t = threeWay({ guess: async () => guesses[at++], english: says('e'), hindi: says('h'), marathi: says('m') })
  expect((await t(chunk(5)))[0]!.text).toBe('m')
  expect((await t(chunk(1)))[0]!.text).toBe('m')
  expect((await t(chunk(5)))[0]!.text).toBe('e')
  expect((await t(chunk(5)))[0]!.text).toBe('h')
  expect(at).toBe(3)
})

it('without the Marathi model, English still goes to the standard one', async () => {
  const t = threeWay({ guess: async () => 'mr', english: says('e'), hindi: says('h') })
  expect((await t(chunk(5)))[0]!.text).toBe('h')
  expect(threeWayModels('/models/ggml-hinglish-q5_0.bin', 'multi', (p) => !p.includes('marathi'))).toEqual({ guess: '/models/ggml-large-v3-turbo-q5_0.bin' })
})

it('only for Auto with the standard model there', () => {
  const m = '/models/ggml-hinglish-q5_0.bin'
  expect(threeWayModels(m, 'multi', () => true)?.marathi).toBe('/models/ggml-marathi-q5_0.bin')
  expect(threeWayModels(m, 'hi', () => true)).toBeUndefined()
  expect(threeWayModels(m, 'multi', () => false)).toBeUndefined()
})

it('a language that cannot be told does not lose the chunk', async () => {
  const t = threeWay({ guess: async () => { throw new Error('gone') }, english: says('e'), hindi: says('h') })
  expect((await t(chunk(5)))[0]!.text).toBe('h')
})
