import { expect, it } from 'vitest'
import { autoLanguages, modelForLanguage } from '../src/main/asr/languageModel'

it('Hindi and Marathi use their own speech model when it is there; everything else the standard one', () => {
  const std = '/m/asr/turbo.bin'
  expect(modelForLanguage(std, 'hi', () => true)).toBe('/m/asr/ggml-hinglish-q5_0.bin')
  expect(modelForLanguage(std, 'mr', () => true)).toBe('/m/asr/ggml-marathi-q5_0.bin')
  expect(modelForLanguage(std, 'hi', () => false)).toBe(std)
  expect(modelForLanguage(std, 'en', () => true)).toBe(std)
  expect(modelForLanguage(std, 'multi', () => true)).toBe('/m/asr/ggml-hinglish-q5_0.bin')
  expect(modelForLanguage(std, 'multi', () => false)).toBe(std)
  expect(modelForLanguage(undefined, 'hi', () => true)).toBeUndefined()
})

it('auto chooses between Hindi and English only when the Hinglish model is listening', () => {
  expect(autoLanguages('/m/asr/ggml-hinglish-q5_0.bin', 'multi')).toEqual(['hi', 'en'])
  expect(autoLanguages('/m/asr/ggml-hinglish-q5_0.bin', 'hi')).toBeUndefined()
  expect(autoLanguages('/m/asr/turbo.bin', 'multi')).toBeUndefined()
})

it('Marathi also hears English, chunk by chunk', () => {
  expect(autoLanguages('/m/asr/ggml-marathi-q5_0.bin', 'mr')).toEqual(['mr', 'en'])
  expect(autoLanguages('/m/asr/turbo.bin', 'mr')).toBeUndefined()
})
