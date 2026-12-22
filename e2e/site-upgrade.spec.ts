import { test, expect, type Page } from './fixtures'
import {
  createPlaylistWithSongs,
  createTestUser,
  deleteTestUsers,
  distinctSongs,
  login,
  stubPreviewAudio,
  waitForPlaying,
  type PlayableSong,
} from './helpers'

/** Quick search, shortcuts, Back's place, tab titles and the desktop extras. */
test.describe('site upgrade', () => {
  let user: { id: string; email: string }
  let songs: PlayableSong[]
  let playlist: string

  test.beforeAll(async ({}, info) => {
    user = await createTestUser(`upgrade-${info.project.name}`)
    songs = await distinctSongs(30)
    playlist = await createPlaylistWithSongs(user.id, 'Long list', songs.map((s) => s.id))
  })

  test.afterAll(async () => {
    await deleteTestUsers(user.email)
  })

  const palette = (page: Page) => page.getByRole('dialog', { name: 'Quick search' })
  const box = (page: Page) => palette(page).getByRole('combobox')

  test('Ctrl K finds a song and Enter opens it', async ({ page }) => {
    await login(page, user.email)
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeAttached()
    await page.keyboard.press('Control+k')
    await expect(box(page)).toBeFocused()

    const song = songs[5]
    await box(page).fill(`${song.title} ${song.artistName}`)
    // In Songs: "See all results for …" has the title in it too.
    const option = palette(page).getByRole('group', { name: 'Songs' }).getByRole('option', { name: song.title }).first()
    await expect(option).toBeVisible()
    await option.click()
    await expect(page).toHaveURL(/\/song\//)
    await expect(palette(page)).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: song.title })).toBeVisible()
    await expect(page).toHaveTitle(`${song.title} by ${song.artistName} · Beatboxed`)

    // The step the dialog added to the history is gone: one Back, not two.
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
  })

  test('arrows move the highlight, Enter follows it, Escape closes', async ({ page }) => {
    await login(page, user.email)
    await page.goto('/library')
    await expect(page).toHaveTitle('Library · Beatboxed')
    // The page itself, not just its title: the shortcuts come with the shell.
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeAttached()
    await page.keyboard.press('/')
    await box(page).fill('sett')
    await expect(palette(page).getByRole('option', { selected: true })).toHaveText('Settings')
    await page.keyboard.press('ArrowDown')
    await expect(palette(page).getByRole('option', { selected: true })).not.toHaveText('Settings')
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)

    await page.keyboard.press('Control+k')
    await box(page).fill('zzqx nothing')
    // Nothing matches: the last row still goes on to Explore.
    await expect(palette(page).getByRole('option')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/explore\?q=zzqx/)
  })

  test('typing fast keeps every letter, and a slash stays a slash', async ({ page }) => {
    await login(page, user.email)
    await page.goto('/explore')
    const search = page.getByRole('searchbox', { name: 'Search' })
    await search.click()
    await page.keyboard.type('AC/DC')
    await expect(search).toHaveValue('AC/DC')
    await expect(page).toHaveURL(/q=AC%2FDC/)
    await expect(palette(page)).toHaveCount(0)
  })

  test('Back returns to the same place in a list; a new page opens at the top', async ({ page }) => {
    await login(page, user.email)
    await page.goto(`/playlist/${playlist}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Long list' })).toBeVisible()
    const link = page.getByRole('link', { name: songs[24].title }).first()
    await link.scrollIntoViewIfNeeded()
    const before = await page.evaluate(() => window.scrollY)
    expect(before).toBeGreaterThan(300)
    await link.click()
    await expect(page).toHaveURL(/\/song\//)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)

    await page.goBack()
    await expect(page).toHaveURL(/\/playlist\//)
    await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThan(80)
  })

  test('Space pauses and plays; the volume is remembered', async ({ page, isMobile }) => {
    await stubPreviewAudio(page, songs)
    await login(page, user.email)
    await page.goto(`/playlist/${playlist}`)
    await page.getByRole('button', { name: /^Play$/ }).click()
    await waitForPlaying(page)
    const bar = page.getByRole('region', { name: 'Mini player' })
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Space')
    await expect(bar.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
    await page.keyboard.press('Space')
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

    const volume = bar.getByRole('slider', { name: 'Volume' })
    if (isMobile) return expect(volume).toBeHidden()
    await volume.fill('0.4')
    await bar.getByRole('button', { name: 'Mute' }).click()
    await expect(volume).toHaveValue('0')
    await bar.getByRole('button', { name: 'Unmute' }).click()
    await expect(volume).toHaveValue('0.4')
    expect(await page.evaluate(() => localStorage.getItem('beatboxed:volume'))).toBe('0.4')
  })

  test('wide screens get Trending and New review beside the feed; phones do not', async ({ page, isMobile }) => {
    await login(page, user.email)
    const aside = page.getByRole('complementary', { name: 'Discover' })
    const write = page.getByRole('button', { name: 'New review' })
    if (isMobile) {
      await expect(page.getByRole('tab', { name: 'For You' })).toBeVisible()
      await expect(aside).toHaveCount(0)
      return expect(write).toBeHidden()
    }
    const rows = aside.getByRole('region', { name: 'Trending' }).getByRole('listitem')
    await expect(rows).toHaveCount(5)
    await write.click()
    await expect(page.getByRole('dialog', { name: 'New review' })).toBeVisible()
  })

  test('an address that goes nowhere says so', async ({ page }) => {
    await login(page, user.email)
    await page.goto('/no-such-page')
    await expect(page.getByText("We can't find that page")).toBeVisible()
    await page.getByRole('link', { name: 'Go to Home' }).click()
    await expect(page).toHaveURL(/\/$/)
  })
})
