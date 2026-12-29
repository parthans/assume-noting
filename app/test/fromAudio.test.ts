import { afterEach, expect, it } from 'vitest'
import { hookTranscription, resumeTranscripts, transcribeAgain, transcriptFinished, transcriptProgress, liveOff } from '../src/main/asr'
import { levelled } from '../src/main/asr/fromAudio'
import { liveTranscriptOn } from '../src/main/settings'
import type { Meeting } from '../src/main/store'

/** a second of quiet, two of talk, two of quiet */
const audio = () => Int16Array.from({ length: 5 * 16000 }, (_, i) => (i > 16000 && i < 48000 ? Math.round(8000 * Math.sin(i / 7)) : 0))
const old = { id: 7, meetingId: 'm', track: 'them' as const, startMs: 900, endMs: 3000, text: 'old words', speaker: 'Asha' }
let off: (() => void) | undefined
afterEach(() => off?.())

function hook(o: { text?: string; fail?: boolean; live?: boolean; old?: boolean } = {}) {
  const added: Array<{ text: string; speaker: string | null }> = [], deleted: number[] = [], kept: unknown[] = []
  let start: (m: Meeting) => void = () => {}, stop: (m: Meeting) => void = () => {}
  off = hookTranscription({
    store: { addSegments: (s) => { added.push(...s) }, updateMeeting: () => {}, segments: () => (o.old === false ? [] : [old]), deleteSegments: (ids: number[]) => { deleted.push(...ids) } },
    modelPath: () => '/m/asr/turbo.bin', send: () => {}, warn: () => {}, live: () => o.live ?? true,
    transcriber: (c) => { if (o.fail) throw new Error('no'); return [{ track: c.track, startMs: c.startMs, endMs: c.startMs + 2000, text: o.text ?? 'new words' }] },
    onStart: (f) => { start = f }, onStop: (f) => { stop = f },
    audioOf: async () => ({ them: '/x/them.m4a' }), decode: async () => audio(), backup: (_id, l) => kept.push(...l),
  })
  return { added, deleted, kept, start: () => start({ id: 'm' } as Meeting), stop: () => stop({ id: 'm' } as Meeting) }
}

it('transcribing again replaces the lines, keeping who spoke and a copy of the old ones', async () => {
  const h = hook()
  expect(await transcribeAgain('m')).toBe('done')
  expect(h.added.map((l) => [l.text, l.speaker])).toEqual([['new words', 'Asha']])
  expect(h.deleted).toEqual([7])
  expect(h.kept).toEqual([old])
  expect(transcriptProgress('m')).toBeNull()
})

it('a transcription that fails leaves the old lines alone', async () => {
  const h = hook({ fail: true })
  expect(await transcribeAgain('m')).toBe('failed')
  expect(h.added).toEqual([])
  expect(h.deleted).toEqual([])
})

it('with the live transcript off, the lines come from the recording once the meeting stops', async () => {
  const h = hook({ live: false, old: false })
  h.start()
  expect(liveOff('m')).toBe(true)
  expect(h.added).toEqual([])
  h.stop()
  await transcriptFinished('m')
  expect(h.added.map((l) => l.text)).toEqual(['new words'])
  expect(liveOff('m')).toBe(false)
})

it('words while recording are off by default only where they come out badly', () => {
  expect(liveTranscriptOn({ spoken: 'en' })).toBe(true)
  for (const spoken of ['multi', 'hi', 'mr'] as const) expect(liveTranscriptOn({ spoken })).toBe(false)
  expect(liveTranscriptOn({ spoken: 'mr', liveTranscript: true })).toBe(true)
})

const loudness = (s: Int16Array) => Math.sqrt(s.reduce((n, v) => n + v * v, 0) / s.length)
const tone = (amp: number) => Int16Array.from({ length: 16000 }, (_, i) => Math.round(amp * Math.sin(i / 7)))
const hiss = (amp: number, seconds: number) => Int16Array.from({ length: 16000 * seconds }, (_, i) => Math.round(amp * Math.sin(i * 12.9898)))
const joined = (...p: Int16Array[]) => { const out = new Int16Array(p.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of p) { out.set(x, at); at += x.length } return out }

it('a quiet voice is made louder, room noise and a loud voice are left alone', () => {
  const quiet = joined(hiss(20, 3), tone(600), hiss(20, 3))
  const up = levelled(quiet)
  expect(loudness(up.subarray(48000, 64000))).toBeGreaterThan(5 * loudness(quiet.subarray(48000, 64000)))
  const room = hiss(120, 10)
  expect(levelled(room)).toEqual(room)
  const loud = joined(hiss(20, 3), tone(20000), hiss(20, 3))
  expect(loudness(levelled(loud).subarray(48000, 64000))).toBeCloseTo(loudness(loud.subarray(48000, 64000)), 0)
})

it('reads a thin piece again in halves when one language is set for a saved recording', async () => {
  const { createTranscriber } = await import('../src/main/asr/transcribe')
  // two stretches of sound with a long pause between: the whole comes back empty, each half is heard
  const samples = new Float32Array(16000 * 12)
  for (let i = 0; i < samples.length; i++) if (i < 16000 * 5 || i > 16000 * 7) samples[i] = i % 2 ? 0.2 : -0.2
  let asked = 0
  const fetchFn = (async (_u: string, o: { body: FormData }) => {
    const whole = (o.body.get('file') as Blob).size > 16000 * 2 * 10
    asked++
    return { ok: true, json: async () => ({ segments: whole ? [] : [{ text: 'we will send the notes on friday', start: 0, end: 4 }] }) }
  }) as unknown as typeof fetch
  const read = (splitThin: boolean) => createTranscriber({ url: async () => 'http://x', language: () => 'en', splitThin, fetchFn })({ track: 'them', startMs: 0, samples })
  expect(await read(false)).toHaveLength(0)
  expect((await read(true)).length).toBeGreaterThan(1)
  expect(asked).toBeGreaterThan(3)
})

/** a hook with a file of unfinished readings, and models on disk for Auto */
async function kept(o: { pending?: Record<string, number>; spoken?: 'multi' | 'en'; live?: boolean; gate?: Promise<void> } = {}) {
  const { mkdtempSync, writeFileSync, readFileSync, existsSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'kept-')), file = join(dir, 'pending.json')
  for (const f of ['ggml-hinglish-q5_0.bin', 'ggml-large-v3-turbo-q5_0.bin']) writeFileSync(join(dir, f), '')
  if (o.pending) writeFileSync(file, JSON.stringify(o.pending))
  const added: string[] = []
  let start: (m: Meeting) => void = () => {}, stop: (m: Meeting) => void = () => {}
  off = hookTranscription({
    store: { addSegments: (s) => { added.push(...s.map((l) => l.text)) }, updateMeeting: () => {}, segments: () => [], deleteSegments: () => {} },
    modelPath: () => join(dir, 'ggml-hinglish-q5_0.bin'), send: () => {}, warn: () => {}, live: () => o.live ?? true, spoken: () => o.spoken ?? 'en',
    transcriber: (c) => [{ track: c.track, startMs: c.startMs, endMs: c.startMs + 2000, text: 'read from the recording' }],
    onStart: (f) => { start = f }, onStop: (f) => { stop = f }, pendingFile: file,
    audioOf: async () => ({ them: '/x/them.m4a' }), decode: async () => { await o.gate; return audio() },
  })
  return { added, start: () => start({ id: 'm' } as Meeting), stop: () => stop({ id: 'm' } as Meeting), noted: () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) }
}

it('a reading the last run did not finish is taken up at the next start, and forgotten once done', async () => {
  const h = await kept({ pending: { m: 1 } })
  resumeTranscripts()
  await transcriptFinished('m')
  expect(h.added).toEqual(['read from the recording'])
  expect(h.noted()).toEqual({})
})

it('a reading that has been started three times is given up', async () => {
  const h = await kept({ pending: { m: 3 } })
  resumeTranscripts()
  await transcriptFinished('m')
  expect(h.added).toEqual([])
  expect(h.noted()).toEqual({})
})

it('quitting in the middle of a reading saves nothing and keeps it for next time', async () => {
  const { stopTranscriptionServer } = await import('../src/main/asr')
  let go = () => {}
  const h = await kept({ gate: new Promise<void>((r) => { go = r }) })
  const done = transcribeAgain('m')
  await new Promise((r) => setTimeout(r, 20))
  stopTranscriptionServer()
  go()
  expect(await done).toBe('failed')
  expect(h.added).toEqual([])
  expect(h.noted()).toEqual({ m: 1 })
})

it('on Auto, live words are followed by a reading of the recording', async () => {
  const h = await kept({ spoken: 'multi' })
  h.start(); h.stop()
  await transcriptFinished('m')
  expect(h.added).toEqual(['read from the recording'])
})

it('keeps nothing made up by reading a thin piece in halves, and no loops', async () => {
  const { createTranscriber } = await import('../src/main/asr/transcribe')
  const samples = new Float32Array(16000 * 12)
  for (let i = 0; i < samples.length; i++) if (i < 16000 * 5 || i > 16000 * 7) samples[i] = i % 2 ? 0.2 : -0.2
  for (const bad of ['Thank you.', 'the the the the the the the the the the the the']) {
    let asked = 0
    const fetchFn = (async (_u: string, o: { body: FormData }) => {
      const whole = (o.body.get('file') as Blob).size > 16000 * 2 * 10
      return { ok: true, json: async () => ({ segments: [{ text: whole || asked++ === 0 ? 'ok we agree' : bad, start: 0, end: 4 }] }) }
    }) as unknown as typeof fetch
    const lines = await createTranscriber({ url: async () => 'http://x', language: () => 'en', splitThin: true, fetchFn })({ track: 'them', startMs: 0, samples, clearMs: 5000 })
    expect(lines.map((l) => l.text)).not.toContain(bad)
  }
})

it('a call recorded without live words is noted from its start, so a crash during it is made up for', async () => {
  const h = await kept({ live: false })
  h.start()
  expect(h.noted()).toEqual({ m: 0 })
})
