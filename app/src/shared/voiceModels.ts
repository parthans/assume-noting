/**
 * Speech models for one language that Settings can download (asr/languageModel.ts picks them up by file name).
 * Whisper fine-tunes under Apache 2.0, converted to whisper.cpp's format; see scripts/indian-models.md.
 */
const BASE = 'https://github.com/parthans/assume-noting/releases/download/voice-models-1/'

export const VOICE_MODELS = [
  { id: 'hinglish', file: 'ggml-hinglish-q5_0.bin', codes: ['hi', 'en'], sizeGB: 1.08, url: `${BASE}ggml-hinglish-q5_0.bin`, sha256: 'ec99a44643648ae7a4c0da658af838b8923a6372e1e06c080e527fe694e07e6e' },
  { id: 'marathi', file: 'ggml-marathi-q5_0.bin', codes: ['mr'], sizeGB: 1.08, url: `${BASE}ggml-marathi-q5_0.bin`, sha256: '97568557c2b99e7891cbbe093cd380fc2c9a9d02f6c6f1317bc2da7f111f7841' },
] as const

export type VoiceModelId = (typeof VOICE_MODELS)[number]['id']
export type VoiceModelState = { id: VoiceModelId; installed: boolean; /** 0 to 1 while downloading */ progress?: number; failed?: boolean }
