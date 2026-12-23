import { test, expect, type Page } from './fixtures'
import {
  adminFetch,
  createReview,
  createTestUser,
  deleteTestUsers,
  distinctSongs,
  login,
  setPrivate,
  type PlayableSong,
} from './helpers'


/**
 * One-tap ratings and how they're spread, taste match, sharing a review as
 * a picture, the monthly recap, and the keyboard shortcuts list.
 */
let songs: PlayableSong[]
const emails: string[] = []

async function person(name: string, project: string) {
  const user = await createTestUser(`rr-${name}-${project}`)
  emails.push(user.email)
  return user
}

const rate = (userId: string, stars: number[], from = 0) =>
  adminFetch('/rest/v1/reviews', {
    method: 'POST',
    body: JSON.stringify(stars.map((rating, i) => ({ user_id: userId, song_id: songs[from + i].id, rating }))),
  })

const reviewOf = async (userId: string, songId: string) =>
  (await (await adminFetch(`/rest/v1/reviews?user_id=eq.${userId}&song_id=eq.${songId}&select=rating,body`)).json())[0] as
    | { rating: number; body: string | null }
    | undefined

const card = (page: Page) => page.getByRole('region', { name: 'Rate this song' })
const star = (page: Page, n: number) => card(page).getByRole('button', { name: `Rate ${n} out of 5` })

test.beforeAll(async () => {
  songs = await distinctSongs(6)
})
test.afterAll(async () => {
  for (const email of emails) await deleteTestUsers(email)
})

test('a tap rates the song, can be changed and cleared, and the reviews below follow', async ({ page }, info) => {
  const me = await person('tap', info.project.name)
  await login(page, me.email)
  await page.goto(`/song/${songs[0].id}`)

  await star(page, 4).click()
  await expect(card(page).getByText('You gave it 4 stars')).toBeVisible()
  await expect.poll(async () => (await reviewOf(me.id, songs[0].id))?.rating).toBe(4)
  const reviews = page.getByRole('region', { name: 'Reviews', exact: true })
  await expect(reviews.getByText('Your review', { exact: true })).toBeVisible()

  await star(page, 2).click()
  await expect(card(page).getByText('You gave it 2 stars')).toBeVisible()
  await expect.poll(async () => (await reviewOf(me.id, songs[0].id))?.rating).toBe(2)

  await card(page).getByRole('button', { name: 'Clear' }).click()
  await expect(card(page).getByText('What would you give it?')).toBeVisible()
  await expect.poll(async () => await reviewOf(me.id, songs[0].id)).toBeUndefined()
  await expect(reviews.getByRole('button', { name: 'Write a review' })).toBeVisible()
})

test('a slow answer from before Clear does not bring the rating back', async ({ page }, info) => {
  const me = await person('slow', info.project.name)
  await login(page, me.email)
  await page.goto(`/song/${songs[0].id}`)
  const reviews = page.getByRole('region', { name: 'Reviews', exact: true })
  await expect(reviews.getByRole('button', { name: 'Write a review' })).toBeVisible()

  // Hold the list's read after the rating until Clear's own read is done.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let reads = 0
  let heldDone: Promise<void> | undefined
  await page.route(/\/rest\/v1\/reviews\?.*order=/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    reads += 1
    if (reads > 1) return route.fallback()
    const answer = await route.fetch()
    heldDone = held.then(() => route.fulfill({ response: answer }))
    await heldDone
  })

  await star(page, 2).click()
  await expect(card(page).getByText('You gave it 2 stars')).toBeVisible()
  await expect.poll(() => heldDone !== undefined).toBe(true)
  await card(page).getByRole('button', { name: 'Clear' }).click()
  await expect.poll(async () => await reviewOf(me.id, songs[0].id)).toBeUndefined()
  await expect.poll(() => reads).toBeGreaterThan(1)

  release()
  await heldDone
  await page.waitForTimeout(500)
  await expect(reviews.getByText('Your review', { exact: true })).toHaveCount(0)
  await expect(reviews.getByRole('button', { name: 'Write a review' })).toBeVisible()
})

test('a tap keeps what you wrote, and offers no Clear', async ({ page }, info) => {
  const me = await person('keep', info.project.name)
  await createReview(me.id, songs[1].id, 3, 'The second verse is the whole song for me.')
  await login(page, me.email)
  await page.goto(`/song/${songs[1].id}`)
  await expect(card(page).getByText('You gave it 3 stars')).toBeVisible()
  await expect(card(page).getByRole('button', { name: 'Clear' })).toHaveCount(0)
  await star(page, 5).click()
  await expect
    .poll(async () => await reviewOf(me.id, songs[1].id))
    .toEqual({ rating: 5, body: 'The second verse is the whole song for me.' })
})

test('taste match: the percentage, both ratings side by side, and private accounts stay private', async ({ page }, info) => {
  const me = await person('taste', info.project.name)
  const them = await person('other', info.project.name)
  const few = await person('few', info.project.name)
  await rate(me.id, [5, 4, 5, 2])
  await rate(them.id, [5, 4, 4, 5]) // 1, 1, 0.75, 0.1
  await rate(few.id, [5, 5])
  await login(page, me.email)

  await page.goto(`/profile/${them.id}`)
  await page.getByRole('button', { name: /71% taste match/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('listitem')).toHaveCount(4)
  await expect(dialog.getByRole('link', { name: /You gave it 2, .* gave it 5, out of 5/ })).toBeVisible()

  // Two songs in common is chance: nothing shows.
  await page.goto(`/profile/${few.id}`)
  await expect(page.getByRole('tab', { name: /Reviews/ })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(/taste match/)).toHaveCount(0)

  await setPrivate(them.id, true)
  await page.goto(`/profile/${them.id}`)
  await expect(page.getByText('This account is private.', { exact: false }).first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(/taste match/)).toHaveCount(0)
})

test('your review as a picture: shown, saved, and a link to it', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const me = await person('share', info.project.name)
  const id = await createReview(me.id, songs[3].id, 5, 'أغنية رائعة\nThe strings at the end are worth the whole wait.')
  await login(page, me.email)
  await page.goto(`/song/${songs[3].id}`)
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Share your review' })
  await expect(dialog.getByRole('img', { name: /5 out of 5 stars/ })).toBeVisible()
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Save picture' }).click()
  expect((await download).suggestedFilename()).toMatch(/^beatboxed-.*\.png$/)
  await dialog.getByRole('button', { name: 'Copy link' }).click()
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(new RegExp(`/song/${songs[3].id}\\?review=${id}$`))

  // The same from the review's own menu, wherever its card is.
  await page.goto('/profile')
  await page.getByRole('button', { name: 'Review options' }).first().click()
  await page.getByRole('button', { name: 'Share as a picture' }).click()
  await expect(dialog.getByRole('img', { name: /5 out of 5 stars/ })).toBeVisible()
})

test('the recap: this month, an empty month before it, and nothing after it', async ({ page }, info) => {
  const me = await person('recap', info.project.name)
  await rate(me.id, [3, 5, 4])
  await login(page, me.email)
  await page.goto('/profile?tab=stats')
  await page.getByRole('link', { name: /Your month in music/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: /^Your \w+ in music$/ })).toBeVisible()
  await expect(page.getByText(/You rated 3 songs/)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your top song' })).toContainText(songs[1].title)
  await expect(page.getByRole('button', { name: 'Next month' })).toBeDisabled()
  await page.getByRole('button', { name: 'Share your month' }).click()
  await expect(page.getByRole('dialog').getByRole('img', { name: /3 songs rated, 4.0 stars/ })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Previous month' }).click()
  await expect(page.getByText(/You didn't rate anything in/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Share your month' })).toHaveCount(0)
})

test('early in a month Home offers last month, until it is closed', async ({ page }, info) => {
  const me = await person('offer', info.project.name)
  // The clock goes back, never forward: a later one would expire the login.
  const now = new Date()
  const early = new Date(now.getFullYear(), now.getMonth(), Math.min(now.getDate(), 3), 0, 5)
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12)
  await adminFetch('/rest/v1/reviews', {
    method: 'POST',
    body: JSON.stringify(songs.map((s) => ({ user_id: me.id, song_id: s.id, rating: 4, created_at: lastMonth.toISOString() }))),
  })
  await page.clock.setFixedTime(early)
  await login(page, me.email)
  const offer = page.getByRole('region', { name: 'Monthly recap' })
  const name = new Intl.DateTimeFormat('en', { month: 'long' }).format(lastMonth)
  await expect(offer.getByRole('heading', { name: `Your ${name} in music is ready` })).toBeVisible()

  await offer.getByRole('link', { name: 'See your top songs' }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Your ${name} in music` })).toBeVisible()
  await expect(page.getByText('Your top song', { exact: true })).toBeVisible()

  await page.evaluate(() => Object.keys(localStorage).filter((k) => /recap/i.test(k)).forEach((k) => localStorage.removeItem(k)))
  await page.goto('/')
  await offer.getByRole('button', { name: 'Dismiss' }).click()
  await expect(offer).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('tablist', { name: 'Feed' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(offer).toHaveCount(0)
})

test('shortcuts: ? lists them, N writes a review, and neither acts while typing', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboards only')
  const me = await person('keys', info.project.name)
  await login(page, me.email)
  await page.goto('/explore')
  const search = page.getByRole('searchbox').or(page.getByRole('textbox')).first()
  await search.fill('')
  await search.pressSequentially('n?')
  await expect(search).toHaveValue('n?')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.goto('/library')
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible()
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('n')
  await expect(page.getByRole('dialog')).toBeVisible()
})
