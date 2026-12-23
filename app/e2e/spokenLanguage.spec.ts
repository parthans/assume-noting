import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')

async function launch(userData = mkdtempSync(join(tmpdir(), 'yogurt-spoken-'))) {
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page, userData }
}
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
const languages = async (app: ElectronApplication) => (await fake<{ languages: string[] }>(app, 'prompts')).languages
const saved = (userData: string) => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).spoken

test('@everywhere the spoken language picker: Auto by default, English only or Auto for the recording going on, remembered and shown in Settings', async () => {
  const a = await launch()
  const { app, page } = a
  try {
    await page.getByRole('button', { name: 'Start recording', exact: true }).click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await expect(page.getByTestId('spoken-name')).toHaveText('Auto')
    await page.getByTestId('spoken-chip').click()
    await page.getByTestId('spoken-en').click()
    await expect(page.getByTestId('spoken-name')).toHaveText('English')
    // whisper is told English from the next words on
    await expect.poll(async () => (await languages(app)).at(-1), { timeout: 30_000 }).toBe('en')

    await page.getByTestId('spoken-chip').click()
    const menu = page.getByTestId('spoken-menu')
    await expect(menu).toBeVisible()
    await expect(page.getByTestId('spoken-en')).toContainText('English only')
    await expect(page.getByTestId('spoken-en')).toContainText('Highest quality')
    await expect(page.getByTestId('spoken-en')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('spoken-multi')).toContainText('Auto')
    await expect(page.getByTestId('spoken-multi')).toContainText('Hindi and English')
    await expect(page.getByTestId('spoken-multi-info')).toHaveAttribute('title', /Marathi/)

    // the recording going on detects from its next words, and the choice is kept for the next ones
    const told = (await languages(app)).length
    await page.getByTestId('spoken-multi').click()
    await expect(menu).toHaveCount(0)
    await expect(page.getByTestId('spoken-name')).toHaveText('Auto')
    await expect.poll(() => saved(a.userData)).toBe('multi')
    await expect.poll(async () => (await languages(app)).slice(told), { timeout: 30_000 }).toContain('auto')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')

    // the keyboard: Escape closes, the checked one has focus when it opens
    await page.getByTestId('spoken-chip').click()
    // (a hidden test window never has focus itself, so the element is read instead)
    const focused = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid)
    await expect.poll(focused).toBe('spoken-multi')
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    // Settings → Language shows the same choice, and changes it back
    await page.getByTestId('note-stop').click()
    await page.getByTestId('settings-open').click()
    await expect(page.getByTestId('settings-spoken')).toHaveValue('multi')
    await page.getByTestId('settings-spoken').selectOption('en')
    await expect(page.getByTestId('settings-spoken')).toHaveValue('en')
    // whatever is picked is written down: nothing written means "follow the computer's language"
    await expect.poll(() => saved(a.userData)).toBe('en')
    await page.getByTestId('settings-spoken').selectOption('multi')
    await expect(page.getByTestId('settings-spoken')).toHaveValue('multi')
    await expect.poll(() => saved(a.userData)).toBe('multi')
  } finally { await app.close() }

  // after a relaunch the next recording starts in Auto
  const b = await launch(a.userData)
  try {
    await b.page.getByRole('button', { name: 'Start recording', exact: true }).click()
    await expect(b.page.getByTestId('spoken-name')).toHaveText('Auto')
    await expect.poll(async () => (await languages(b.app)).length, { timeout: 30_000 }).toBeGreaterThan(0)
    expect(new Set(await languages(b.app))).toEqual(new Set(['auto']))
  } finally { await b.app.close() }
})

test('@everywhere a computer in Chinese starts in Chinese; a language picked by name is what whisper is told; notes can be asked for in another language', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-spoken-zh-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, YOGURT_SYSTEM_LANGUAGES: 'zh-CN' } })
  const page = await app.firstWindow()
  const settings = () => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8'))
  try {
    await expect(page.getByTestId('home')).toBeVisible()
    // the notes are to be in English, whatever is spoken
    await page.evaluate(() => window.yogurt.settings.setNotesLanguage('en'))
    await expect.poll(() => settings().notesLanguage).toBe('en')

    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    // nothing was picked: the computer is in Chinese, so whisper is told Chinese
    await expect(page.getByTestId('spoken-name')).toHaveText('中文')
    await expect.poll(async () => (await languages(app)).length, { timeout: 30_000 }).toBeGreaterThan(0)
    expect(new Set(await languages(app))).toEqual(new Set(['zh']))

    // the menu lists the languages by their own names; picking one counts from the next words on
    await page.getByTestId('spoken-chip').click()
    await expect(page.getByTestId('spoken-zh')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('spoken-ja')).toHaveText('日本語')
    const told = (await languages(app)).length
    await page.getByTestId('spoken-ja').click()
    await expect(page.getByTestId('spoken-name')).toHaveText('日本語')
    await expect.poll(() => settings().spoken).toBe('ja')
    await expect.poll(async () => (await languages(app)).slice(told), { timeout: 30_000 }).toContain('ja')

    // the notes prompt asks for English
    await page.getByTestId('note-stop').click()
    await expect.poll(async () => (await fake<{ notes: string[] }>(app, 'prompts')).notes.some((p) => p.includes('Write in English, headings too.')), { timeout: 60_000 }).toBe(true)

    // Settings shows both choices
    await page.getByTestId('settings-open').click()
    await expect(page.getByTestId('settings-spoken')).toHaveValue('ja')
    await expect(page.getByTestId('settings-notes-language')).toHaveValue('en')
    await page.getByTestId('settings-notes-language').selectOption('')
    await expect.poll(() => settings().notesLanguage).toBeUndefined()
  } finally { await app.close() }
})
