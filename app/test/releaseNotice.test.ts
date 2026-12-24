import { expect, it } from 'vitest'
import { newerRelease } from '../src/main/updates'

it('names a newer release, and nothing for the same, an older or an unrelated tag', () => {
  expect(newerRelease('assume-noting-0.5.0', '0.4.0')).toBe('0.5.0')
  expect(newerRelease('assume-noting-0.10.0', '0.9.0')).toBe('0.10.0')
  expect(newerRelease('assume-noting-0.4.0', '0.4.0')).toBeUndefined()
  expect(newerRelease('assume-noting-0.3.9', '0.4.0')).toBeUndefined()
  expect(newerRelease('voice-models-1', '0.4.0')).toBeUndefined()
})
