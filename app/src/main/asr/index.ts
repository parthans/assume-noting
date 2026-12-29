import { readFileSync, writeFileSync } from 'node:fs'
import { onCaptureStart, recordingFinished, type TranscribeWarn } from '../capture'
import { onMeetingStart, onMeetingStop } from '../meeting'
import { isFake } from '../paths'
import type { Meeting, Segment, Store } from '../store'
import { createPipeline, type Pipeline } from './pipeline'
import { echoConfidence } from './echo'
import { appleSpeechAvailable, installSpeechLocale, readSpeechLocales, speechDisagrees, speechFits, wantedSpeechLocale, type SpeechHost, type SpeechLocales } from './appleSpeech'
import { whisperLanguage, type Spoken } from '../../shared/spoken'
import { createWhisperServer, recoverer, vadModelPath, whisperServerPath, type WhisperServer } from './server'
import { autoLanguages } from './languageModel'
import { guessLanguage, threeWay, threeWayModels } from './threeWay'
import { createTranscriber, type Line, type Transcribe } from './transcribe'
import { decodeTrack, feedPipeline } from './fromAudio'
import type { Track } from '../capture'
import { meetingWords, respell, whisperPrompt } from '../vocab'
import type { TranscriptPartial } from '../../shared/types'
import type { Chunk } from './chunker'

/**
 * Live transcription of the meeting being recorded: the capture's audio goes through a pipeline (chunks, whisper-server,
 * echo check) that saves lines to the store and tells the window. A meeting's session is found by its id, whichever of
 * "meeting started" and "capture started" comes first, so the order the hooks were registered in does not matter.
 */
type Session = { pipeline: Pipeline | null; priorLines: Set<number>; done?: Promise<void>; store?: SessionStore; refresh?: (id: string) => void
  /** Apple's speech listens in this locale for the meeting (null: whisper only); off once whisper hears another language */
  speech?: string | null
  /** no live transcript: the saved recording is transcribed once the meeting is over */
  deferred?: boolean }

/**
 * The saved transcript comes from whisper; Apple's words are the live view. Languages listed here are the ones where Apple's
 * finals measured as good or better on real meeting audio, and are saved instead, skipping whisper.
 * None yet: the ruling waits for the measurements.
 */
export const APPLE_FINALS_LANGUAGES: ReadonlySet<string> = new Set<string>()

/** seconds of someone talking with no word from Apple's speech before whisper's own readings take over (its first words can take a while to warm up) */
const SPEECH_WATCH_POLLS = 15
/** Apple's speech is set aside for the rest of this meeting: whisper's quick readings come back */
function speechOff(s: Session, why: string) {
  if (!s.speech) return
  console.log(`speech: ${why}: Apple's words are set aside for this meeting`)
  s.speech = null
  s.pipeline?.setQuickReads(true)
}

/** what the Mac's speech can do, read once at start-up (nothing where it is not available) */
let speechLocales: SpeechLocales = { available: false, supported: [], installed: [] }
let speechDeps: { ui: () => string; last: () => string | null; install: (locale: string) => Promise<boolean> } | undefined
/** the spoken language picked (English only, Multi-language or one of the others), read each time it matters */
let spokenNow: (meetingId?: string) => Spoken = () => 'en'
const installing = new Set<string>()
/**
 * The locale Apple's speech listens in for a new meeting, or null for whisper only. A wanted locale whose model is not on the
 * Mac yet is fetched now (once, in the background) for the next meeting.
 */
const decided = new Map<string, string | null>()
export function speechLocaleFor(meetingId?: string): string | null {
  // one decision per meeting, whichever of the recorder and the transcription asks first
  if (meetingId && decided.has(meetingId)) return decided.get(meetingId)!
  const out = decide(meetingId)
  if (meetingId) { decided.set(meetingId, out); if (decided.size > 50) decided.delete(decided.keys().next().value!) }
  return out
}
function decide(meetingId?: string): string | null {
  if (!speechDeps || !speechLocales.available) return null
  const wanted = wantedSpeechLocale({ spoken: spokenNow(meetingId), supported: speechLocales.supported, last: speechDeps.last(), ui: speechDeps.ui() })
  if (!wanted) return null
  if (speechLocales.installed.includes(wanted)) return wanted
  if (!installing.has(wanted)) {
    installing.add(wanted)
    console.log(`speech: fetching Apple's ${wanted} model for the next meeting`)
    void speechDeps.install(wanted).then((ok) => { if (ok) speechLocales = { ...speechLocales, installed: [...speechLocales.installed, wanted] } }).finally(() => installing.delete(wanted))
  }
  return null
}
/**
 * The spoken language was changed (the note's footer or Settings): whisper hears it from the next chunk on. A recording
 * switched to one language whose Apple speech listens in another gets whisper's quick readings back instead.
 */
export function spokenChanged() {
  for (const [id, s] of sessions) if (s.speech && !speechFits(spokenNow(id), s.speech)) speechOff(s, 'another spoken language was picked')
}
/** segments and hideSegments: the echo sweep after the meeting (tests may leave them out) */
type SessionStore = Pick<Store, 'updateMeeting'> & Partial<Pick<Store, 'segments' | 'hideSegments' | 'meeting'>>

/** how a transcription from the saved recording ended; failed: the transcript there was is kept */
export type AgainResult = 'done' | 'failed' | 'no-audio' | 'no-model' | 'recording'
let fromAudio: ((id: string) => Promise<AgainResult>) | undefined
let readsAgain: (id: string) => boolean = () => false
let resume: () => void = () => {}
/** takes up the readings the last run did not finish: it quit or crashed while recording or writing a meeting up */
export const resumeTranscripts = (): void => resume()
/** the app is going: a reading cut short now is not saved, and is taken up again next time */
let quitting = false
/** a reading that never finishes (it takes the app down with it, say) is given up after this many starts */
const MAX_STARTS = 3
/** meetings being transcribed from their recording, with how far along (0 to 1) */
const progress = new Map<string, number>()
export const transcriptProgress = (id: string): number | null => progress.get(id) ?? null

/** Transcribes a finished meeting again from its saved recording, replacing its lines when it worked */
export async function transcribeAgain(id: string): Promise<AgainResult> {
  if (sessions.has(id)) return 'recording'
  if (!fromAudio) return 'failed'
  const s: Session = { pipeline: null, priorLines: new Set(), deferred: true }
  let result: AgainResult = 'failed'
  sessions.set(id, s)
  s.done = fromAudio(id).then((r) => { result = r }).catch((e) => console.error('transcribing again failed', e)).finally(() => { if (sessions.get(id) === s) sessions.delete(id); armServerIdle() })
  await s.done
  return result
}

let server: WhisperServer | undefined
let serverKey: string | undefined
const sessions = new Map<string, Session>()
/** how much was heard in each language, per meeting; kept after the transcript is done, for the notes */
const heard = new Map<string, Map<string, number>>()

/** The language most of the meeting was said in (whisper's name for it, e.g. "spanish"); null when not known */
export function meetingLanguage(id: string): string | null {
  let best: string | null = null, most = 0
  for (const [lang, n] of heard.get(id) ?? []) if (n > most) { best = lang; most = n }
  return best
}

/** How long whisper-server stays up after the last meeting's transcript is done: back-to-back meetings skip the load */
export const SERVER_IDLE_MS = 10 * 60_000
let idleTimer: NodeJS.Timeout | undefined
let idleMs = SERVER_IDLE_MS

/** whisper-server left the graphics card during a meeting (Windows and Linux) */
let gpuOffListener: (() => void) | undefined
export function onWhisperGpuOff(cb: () => void) { gpuOffListener = cb }

/** One whisper-server while meetings need it: started (warmed up) when one starts, let go a while after the last */
function serverFor(model: string, pidFile: string | undefined, make?: (model: string, pidFile?: string) => WhisperServer): WhisperServer {
  clearTimeout(idleTimer)
  const key = `${model}|${pidFile}`
  if (!server || serverKey !== key) {
    void server?.stop()
    server = make ? make(model, pidFile) : createWhisperServer({ binary: whisperServerPath(), model, pidFile, vadModel: vadModelPath(), gpuFallback: process.platform !== 'darwin', onGpuOff: () => gpuOffListener?.() })
    serverKey = key
  }
  return server
}

/** no meeting left to transcribe: whisper-server's memory goes back to the Mac after a while */
function armServerIdle() {
  clearTimeout(idleTimer)
  if (sessions.size || !server) return
  idleTimer = setTimeout(() => {
    if (sessions.size || !server) return
    const s = server
    server = undefined; serverKey = undefined
    void s.stop().catch((e) => console.error('stopping whisper-server failed', e))
  }, idleMs)
}

/** The note about "no speech model" waits a moment so the widget, which opens on the same meeting start, is there to show it */
const NO_MODEL_NOTE_DELAY_MS = 400

/** reading a saved recording: nobody is waiting on a single chunk, and a slow model on a busy Mac must not lose speech */
const REREAD_TIMEOUT_MS = 10 * 60_000
/** the extra servers a three-language reading runs, so quitting takes them too */
const running = new Set<WhisperServer>()

export function hookTranscription(p: {
  store: Pick<Store, 'addSegments' | 'updateMeeting'> & Partial<Pick<Store, 'segments' | 'hideSegments' | 'meeting' | 'deleteSegments'>>
  /** the speech model, once setup has it */
  modelPath: (meetingId?: string) => string | undefined
  send: (seg: Omit<Segment, 'id'>) => void
  /** saved echoes changed during recording or the final sweep: the window reads them again */
  refresh?: (meetingId: string) => void
  /** a quick reading of what is being said right now; none: no partials */
  sendPartial?: (part: TranscriptPartial) => void
  /** for tests: how long a me line waits for the echo check, and the extra wait while their line is on its way */
  holdMs?: number
  extraWaitMs?: number
  /** trouble to show the person (once per meeting each) */
  warn: (code: TranscribeWarn) => void
  /** where the meetings still being read from their recording are noted, to take up after a quit or crash */
  pendingFile?: string
  /** where whisper-server keeps its pid, so a later start can clean up after a crash */
  pidFile?: string
  /** for tests; heard(language, chars, locked) says what language a chunk was in */
  transcriber?: ((c: Chunk, heard?: (language: string, chars: number, locked?: boolean) => void, o?: { partial?: boolean }) => Promise<Line[]> | Line[]) | undefined
  onStart?: (fn: (m: Meeting) => void) => unknown
  onStop?: (fn: (m: Meeting) => void) => unknown
  /** for tests: a stand-in whisper-server, and how long it stays up after the last meeting */
  server?: (model: string, pidFile?: string) => WhisperServer
  serverIdleMs?: number
  /** who said a line of the other side, as the call app showed it (callNames); null: Them */
  nameOf?: (meetingId: string, startMs: number, endMs: number) => string | null
  /** Apple's on-device speech for the live words (macOS 26, Apple Silicon): where to ask what it can do, and the locale choices */
  speech?: { host: SpeechHost; binary: string; ui: () => string; last: () => string | null; locales?: () => Promise<SpeechLocales>; install?: (locale: string) => Promise<boolean> }
  /** the spoken language picked in Settings or the note (English only when left out) */
  spoken?: (meetingId?: string) => Spoken
  /** words while recording; false: the saved recording is transcribed after the meeting (live when left out) */
  live?: (meetingId?: string) => boolean
  /** a meeting's saved recording, one file per side */
  audioOf?: (meetingId: string) => Promise<Partial<Record<Track, string>>>
  /** how far a transcription from the recording has got (null: over) */
  onProgress?: (meetingId: string, share: number | null) => void
  /** where a copy of the replaced lines is kept */
  backup?: (meetingId: string, lines: Segment[]) => void
  /** for tests: reads a saved track */
  decode?: (file: string) => Promise<Int16Array>
}): () => void {
  idleMs = p.serverIdleMs ?? SERVER_IDLE_MS
  spokenNow = p.spoken ?? (() => 'en')
  if (p.speech && appleSpeechAvailable(p.speech.host)) {
    const sp = p.speech
    speechDeps = { ui: sp.ui, last: sp.last, install: sp.install ?? ((l) => installSpeechLocale(sp.binary, l)) }
    void (sp.locales ?? (() => readSpeechLocales(sp.binary)))().then((l) => { speechLocales = l; if (l.available) console.log(`speech: Apple's on-device speech can listen in ${l.installed.length} of ${l.supported.length} locales`) })
  } else { speechDeps = undefined; speechLocales = { available: false, supported: [], installed: [] } }
  // one recording at a time, and never in the way of a meeting being transcribed live
  let line: Promise<unknown> = Promise.resolve()
  const liveNow = () => [...sessions.values()].some((s) => s.pipeline)
  const clearOfLive = async () => { while (liveNow()) await new Promise((r) => setTimeout(r, 1000)) }
  const readRecording = async (id: string): Promise<AgainResult> => {
    const files = await p.audioOf?.(id) ?? {}
    if (!files.me && !files.them) return 'no-audio'
    const model = p.modelPath(id)
    if (!model && !p.transcriber && !isFake()) { p.warn('no-speech-model'); return 'no-model' }
    const say = (share: number | null) => { if (share === null) progress.delete(id); else progress.set(id, share); p.onProgress?.(id, share) }
    say(0)
    const extra: WhisperServer[] = []
    try {
      const tracks: Partial<Record<Track, Int16Array>> = {}
      for (const t of ['me', 'them'] as const) if (files[t]) tracks[t] = await (p.decode ?? decodeTrack)(files[t]!)
      await clearOfLive()
      const old = p.store.segments?.(id, { hidden: true }) ?? []
      const langs = new Map<string, number>()
      const hear = (lang: string, chars: number) => { langs.set(lang, (langs.get(lang) ?? 0) + chars) }
      const promptOf = () => { const m = p.store.meeting?.(id); return m ? whisperPrompt(meetingWords(m)) : '' }
      let transcribe: Transcribe
      if (p.transcriber) { const f = p.transcriber; transcribe = async (c, o) => f(c, hear, o) }
      else if (isFake()) transcribe = async (c, o) => (await import('./fake')).fakeTranscribe(c, o, promptOf(), whisperLanguage(spokenNow(id)))
      else {
        const run = createTranscriber({ timeoutMs: REREAD_TIMEOUT_MS, splitThin: true, url: async () => { await clearOfLive(); return serverFor(model!, p.pidFile, p.server).url() },
          onLanguage: (_t, lang, chars) => hear(lang, chars), prompt: promptOf, language: () => whisperLanguage(spokenNow(id)), among: () => autoLanguages(model, spokenNow(id)) })
        // a meeting that started meanwhile may have taken the server for its own model: once more when it is over
        const main: Transcribe = async (c, o) => { try { return await run(c, o) } catch { await clearOfLive(); return run(c, o) } }
        transcribe = main
        const three = threeWayModels(model, spokenNow(id))
        if (three) {
          // extra servers for as long as this recording is read, then gone
          const serve = (m: string) => {
            const srv = p.server ? p.server(m) : createWhisperServer({ binary: whisperServerPath(), model: m, vadModel: vadModelPath(), pidFile: p.pidFile && `${p.pidFile}.${extra.length}` })
            extra.push(srv); running.add(srv)
            return srv
          }
          // like the main model, these stand back while a meeting is being transcribed live
          const clearUrl = async (srv: WhisperServer) => { await clearOfLive(); return srv.url() }
          const forced = (srv: WhisperServer, language: string) => createTranscriber({ timeoutMs: REREAD_TIMEOUT_MS, splitThin: true, url: () => clearUrl(srv), recover: recoverer(srv), language: () => language,
            onLanguage: (_t, lang, chars) => hear(lang, chars), prompt: promptOf })
          const guess = serve(three.guess)
          // a guess that fails is asked once more of a server brought back
          const ask = async (c: Chunk) => { try { return await guessLanguage(await clearUrl(guess), c) } catch { await recoverer(guess)('gone'); return guessLanguage(await clearUrl(guess), c) } }
          transcribe = threeWay({ guess: ask, english: forced(guess, 'en'), hindi: main,
            ...(three.marathi ? { marathi: forced(serve(three.marathi), 'mr') } : {}) })
        }
      }
      let broke = false
      const found: Omit<Segment, 'id'>[] = []
      // names the call app showed are kept: the old line that overlaps most says who was talking
      const nameOf = (a: number, b: number) => {
        let name: string | null = null, most = 0
        for (const l of old) if (l.track === 'them' && l.speaker) { const o = Math.min(b, l.endMs) - Math.max(a, l.startMs); if (o > most) { most = o; name = l.speaker } }
        return name ?? p.nameOf?.(id, a, b) ?? null
      }
      const pipeline = createPipeline({ meetingId: id, transcribe, save: (segs) => { found.push(...segs) }, emit: () => {}, onWarn: (w) => { if (w === 'transcribe-failed') broke = true },
        nameOf, respell: (t) => { const m = p.store.meeting?.(id); return m ? respell(t, meetingWords(m)) : t }, holdMs: p.holdMs, extraWaitMs: p.extraWaitMs })
      await feedPipeline(tracks, pipeline, say)
      if (quitting) return 'failed'
      // a partly read recording never replaces a transcript; with none there yet, what was read is better than nothing
      if (old.length ? broke || !found.length : broke && !found.length) return 'failed'
      if (broke) p.warn('transcribe-failed')
      if (pipeline.echoPresent()) {
        const them = found.filter((l) => l.track === 'them')
        for (const l of found) {
          if (l.track !== 'me' || l.hidden) continue
          const c = echoConfidence(l, them, { echo: true, correlatedAt: (ms) => pipeline.echoAt(ms), over: (a, b) => pipeline.echoOver(a, b) })
          if (c) { l.hidden = true; if (c === 'high') l.echoConfident = true }
        }
      }
      found.sort((a, b) => a.startMs - b.startMs)
      if (old.length) p.backup?.(id, old)
      // the new lines first: a quit in between leaves both, never neither
      p.store.addSegments(found)
      if (old.length) p.store.deleteSegments?.(old.map((l) => l.id))
      let best: string | null = null, most = 0
      for (const [lang, n] of langs) if (n > most) { best = lang; most = n }
      if (best) p.store.updateMeeting(id, { language: best })
      p.refresh?.(id)
      return 'done'
    } finally {
      for (const srv of extra) void srv.stop().finally(() => running.delete(srv)).catch((e) => console.error('stopping whisper-server failed', e))
      say(null) }
  }
  quitting = false
  readsAgain = (id) => !!p.audioOf && !isFake() && !!threeWayModels(p.modelPath(id), spokenNow(id))
  const pendingRead = (): Record<string, number> => { try { return p.pendingFile ? JSON.parse(readFileSync(p.pendingFile, 'utf8')) : {} } catch { return {} } }
  const pendingWrite = (id: string, starts: number | null) => {
    if (!p.pendingFile) return
    const all = pendingRead()
    if (starts === null) delete all[id]; else all[id] = starts
    try { writeFileSync(p.pendingFile, JSON.stringify(all)) } catch (e) { console.error('noting an unfinished transcript failed', e) }
  }
  fromAudio = (id) => {
    pendingWrite(id, pendingRead()[id] ?? 0)
    const run = line.then(async () => {
      pendingWrite(id, (pendingRead()[id] ?? 0) + 1)
      const result = await readRecording(id).catch((e) => { if (!quitting) pendingWrite(id, null); throw e })
      // without a model yet there is nothing done: it stays for the next launch
      if (!quitting && result !== 'no-model') pendingWrite(id, null)
      return result
    })
    line = run.catch(() => {})
    return run
  }
  const open = (id: string): Session => {
    const have = sessions.get(id)
    // a meeting recorded on while its last part is still being written down starts a session of its own
    if (have && !have.done) return have
    const warned = new Set<TranscribeWarn>()
    const warnOnce = (k: TranscribeWarn) => { if (!warned.has(k)) { warned.add(k); p.warn(k) } }
    let transcribe: Transcribe | undefined
    const langs = new Map<string, number>()
    heard.set(id, langs)
    const hear = (lang: string, chars: number, locked = false) => {
      langs.set(lang, (langs.get(lang) ?? 0) + chars)
      // whisper, sure of the language (locked on it), hears another one than Apple listens in: back to whisper's own quick readings
      if (locked && s.speech && speechDisagrees(s.speech, lang)) speechOff(s, `whisper heard ${lang}, not ${s.speech}`)
    }
    const promptOf = () => { const m = p.store.meeting?.(id); return m ? whisperPrompt(meetingWords(m)) : '' }
    const deferred = p.live?.(id) === false
    if (deferred) { /* the recording is read when the meeting is over */ }
    else if (p.transcriber) { const f = p.transcriber; transcribe = async (c, o) => f(c, (l, n, locked) => hear(l, n, locked), o) }
    // fake mode's stand-in is loaded only in fake mode, so it stays out of what real runs load
    else if (isFake()) transcribe = async (c, o) => (await import('./fake')).fakeTranscribe(c, o, promptOf(), whisperLanguage(spokenNow(id)))
    else {
      const model = p.modelPath(id)
      if (model) {
        const srv = serverFor(model, p.pidFile, p.server)
        srv.resetBudget()
        // the model takes a few seconds to load: start now, so the first chunk does not wait for it
        srv.url().catch((e) => console.error('whisper-server did not start', e))
        transcribe = createTranscriber({ url: () => srv.url(), recover: recoverer(srv), onLanguage: (_t, lang, chars, locked) => hear(lang, chars, locked), prompt: promptOf,
          language: () => whisperLanguage(spokenNow(id)), among: () => autoLanguages(model, spokenNow(id)) })
      } else {
        console.warn('no speech model yet: this meeting is recorded but not transcribed')
        setTimeout(() => warnOnce('no-speech-model'), NO_MODEL_NOTE_DELAY_MS)
      }
    }
    // noted from the start, so a crash during the call still gets it written up at the next launch
    if (deferred || readsAgain(id)) pendingWrite(id, pendingRead()[id] ?? 0)
    const s: Session = {
      store: p.store, refresh: p.refresh, deferred, speech: deferred ? null : speechLocaleFor(id), priorLines: new Set(p.store.segments?.(id).map((s) => s.id) ?? []),
      pipeline: transcribe ? createPipeline({ meetingId: id, transcribe, save: (segs) => {
        p.store.addSegments(segs)
        if (segs.some(s => s.hidden)) p.refresh?.(id)
      }, emit: p.send, emitPartial: p.sendPartial, holdMs: p.holdMs, extraWaitMs: p.extraWaitMs, onWarn: warnOnce,
        nameOf: p.nameOf && ((a, b) => p.nameOf!(id, a, b)),
        respell: (t) => { const m = p.store.meeting?.(id); return m ? respell(t, meetingWords(m)) : t } }) : null,
    }
    if (s.speech) s.pipeline?.setQuickReads(false)
    sessions.set(id, s)
    return s
  }

  // called by the app once interrupted recordings are repaired and the models are ready
  resume = () => {
    for (const [id, starts] of Object.entries(pendingRead())) {
      if (starts >= MAX_STARTS) pendingWrite(id, null)
      else if (!sessions.has(id)) void transcribeAgain(id).then((r) => { if (r === 'done') p.refresh?.(id) })
    }
  }

  const offStart = (p.onStart ?? onMeetingStart)((m) => { open(m.id) })
  // each capture of a meeting (a restarted recorder is a new one) feeds that meeting's session
  const offCapture = onCaptureStart((c, meetingId) => {
    const s = open(meetingId)
    c.on('pcm', (track, ms, samples) => s.pipeline?.push(track, ms, samples))
    // Apple's speech that never speaks up: the helper says so, or someone has talked for a while with no word from it
    c.on('speech-off', () => speechOff(s, 'the helper could not run it'))
    // Apple listening on one track only: whisper's own quick readings cover the other
    c.on('speech-ready', (tracks) => { if (!s.speech || !s.pipeline) return; for (const t of ['me', 'them'] as const) if (!tracks.includes(t)) s.pipeline.setQuickReads(true, t) })
    let heardSpeech = false, talkedPolls = 0
    const watch = setInterval(() => {
      if (!s.speech || heardSpeech || !s.pipeline) { clearInterval(watch); return }
      if (s.pipeline.talking('me') || s.pipeline.talking('them')) talkedPolls++
      if (talkedPolls >= SPEECH_WATCH_POLLS) { clearInterval(watch); speechOff(s, 'no words came while people talked') }
    }, 1000)
    c.on('ended', () => clearInterval(watch))
    // Apple's words: the live view (whisper's line replaces them), or the saved line too where Apple measured as good
    c.on('speech', (f) => {
      heardSpeech = true
      if (!s.speech || !s.pipeline) return
      const saves = APPLE_FINALS_LANGUAGES.has(s.speech.split('-')[0])
      if (f.final && saves) s.pipeline.speechLines(f.track, [{ track: f.track, startMs: Math.round(f.startMs), endMs: Math.round(f.endMs), text: f.text }])
      else s.pipeline.speechPartial(f.track, { final: f.final, startMs: Math.round(f.startMs), endMs: Math.round(f.endMs), text: f.text, ...(f.words ? { words: f.words } : {}) })
    })
  })
  const offStop = (p.onStop ?? onMeetingStop)((m) => {
    const s = sessions.get(m.id)
    if (s) finishSession(m.id, s, () => recordingFinished(m.id), p.store)
  })
  return () => {
    for (const off of [offStart, offCapture, offStop]) if (typeof off === 'function') off()
  }
}

/**
 * Every line is in: me lines that are the mic's copy of what the other side said are hidden (kept, out of the transcript,
 * to be shown again). Live, a me line is only checked against their lines that had arrived in time; without headphones
 * some echoes slip through that. Only a meeting where echo was heard in the audio: with headphones every me line is the person's own.
 */
function sweepEcho(id: string, s: Session) {
  const store = s.store
  if (!store?.segments || !store.hideSegments || !s.pipeline?.echoPresent()) return
  try {
    const pipe = s.pipeline
    // A resumed session may overlap the previous final line; its audio cannot reclassify saved words.
    const lines = store.segments(id).filter(line => !s.priorLines.has(line.id)), them = lines.filter(line => line.track === 'them')
    const matches = lines.filter(line => line.track === 'me').map(line => ({ id: line.id, confidence: echoConfidence(line, them, { echo: true, correlatedAt: ms => pipe.echoAt(ms), over: (a, b) => pipe.echoOver(a, b) }) }))
    const gone = matches.filter(line => line.confidence).map(line => line.id)
    if (!gone.length) return
    store.hideSegments(gone, matches.filter(line => line.confidence === 'high').map(line => line.id))
    console.log(`echo: ${gone.length} me line(s) hidden after the meeting`)
    s.refresh?.(id)
  } catch (e) { console.error('hiding echoes failed', e) }
}

/** After the recorder is done (no more audio coming), the pipeline finishes what it has, then echoes are swept */
function finishSession(id: string, s: Session, audioDone: () => Promise<void> = () => Promise.resolve(), store?: SessionStore): Promise<void> {
  s.store ??= store
  s.done ??= audioDone().then(async () => {
    if (s.deferred) { await fromAudio?.(id); return sweepEcho(id, s) }
    await s.pipeline?.finish()
    sweepEcho(id, s)
    // live words on Auto come from one mixed model: the saved transcript is read again from the recording, each language by its own
    if (s.pipeline && readsAgain(id)) { s.pipeline = null; heard.delete(id); await fromAudio?.(id) }
  }).catch((e) => console.error('finishing the transcript failed', e)).finally(() => {
    // the meeting's main language is kept with it, for notes written later (after a restart too)
    const lang = meetingLanguage(id)
    if (lang) { try { s.store?.updateMeeting(id, { language: lang }) } catch (e) { console.error('saving the language failed', e) } }
    if (sessions.get(id) === s) { heard.delete(id); sessions.delete(id) }
    armServerIdle()
  })
  return s.done
}

/** Resolves when the meeting's transcript is all saved (after it stops); at once when there is nothing left to do */
export const transcriptFinished = (id: string): Promise<void> => sessions.get(id)?.done ?? Promise.resolve()

export const transcriptPartials = (): TranscriptPartial[] => [...sessions.values()].flatMap((s) => s.pipeline?.partials() ?? [])

/** The most audio waiting for transcription on any track of any meeting, in ms: model work makes way past 30 s */
export const transcriptionBacklogMs = (): number => Math.max(0, ...[...sessions.values()].map((s) => s.pipeline?.backlogMs() ?? 0))

/** Lines are still being worked on or held */
export const transcribing = (): boolean => sessions.size > 0
/** this meeting is recording without a live transcript: its lines come after it */
export const liveOff = (id: string): boolean => sessions.get(id)?.deferred === true

/** Quitting: finish the transcript of any meeting (the recorder has been stopped first); after capMs give up */
export async function settleTranscription(capMs = 20_000): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const cap = new Promise<void>((r) => { timer = setTimeout(r, capMs) })
  await Promise.race([Promise.all([...sessions].map(([id, s]) => finishSession(id, s))), cap])
  clearTimeout(timer)
}

/** Quitting: whisper-server goes with the app */
export function stopTranscriptionServer() { quitting = true; for (const s of running) s.kill(); clearTimeout(idleTimer); server?.kill(); server = undefined; serverKey = undefined }
