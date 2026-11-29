import { test, expect, type Page } from './fixtures'
import {
  createReview,
  createTestUser,
  deleteTestUsers,
  distinctSongs,
  login,
  miniPlayer,
  nameUser,
  stubPreviewAudio,
  twoSongsBySameArtist,
} from './helpers'

/**
 * Every bar pinned to the top or bottom of the screen (the top bar, tab
 * bars, the Song page's jump bar, Stats' time range, the bottom bar, the mini
 * player), on every main page, at phone, tablet and computer sizes, scrolled
 * part way and all the way down:
 *  - it is solid, so nothing scrolling under it shows through;
 *  - nothing is drawn over it;
 *  - bars stacked at the top start at the screen's edge and touch each
 *    other with no gap, and the same for bars stacked at the bottom.
 */

type Bar = { label: string; top: number; bottom: number; bg: string; covered: number }

let email: string
let userId: string
let songs: Awaited<ReturnType<typeof distinctSongs>>
let artistId: string

test.describe.configure({ timeout: 300_000 })

test.beforeAll(async ({}, info) => {
  const p = info.project.name
  const u = await createTestUser(`sticky-${p}`)
  email = u.email
  userId = u.id
  await nameUser(userId, `sticky${p}`.slice(0, 20), 'Sticky Bars')
  songs = await distinctSongs(8)
  for (const [i, s] of songs.entries()) {
    await createReview(
      userId,
      s.id,
      (i % 5) + 1,
      `Review number ${i + 1}: long enough to show in the feed, with a second sentence to fill the card out.`
    )
  }
  artistId = (await twoSongsBySameArtist()).artistId
})

test.afterAll(async () => {
  await deleteTestUsers(email)
})

/** Every pinned bar on screen right now, measured. */
async function pinnedBars(page: Page): Promise<Bar[]> {
  return page.evaluate(() => {
    const parseAlpha = (c: string) => {
      if (c === 'transparent') return 0
      const slash = c.match(/\/\s*([\d.]+)(%?)\s*\)$/)
      if (slash) return slash[2] ? Number(slash[1]) / 100 : Number(slash[1])
      const rgba = c.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+)\)$/)
      return rgba ? Number(rgba[1]) : 1
    }
    const out: { label: string; top: number; bottom: number; bg: string; covered: number; alpha: number }[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const cs = getComputedStyle(el)
      if (cs.position !== 'sticky' && cs.position !== 'fixed') continue
      if (cs.display === 'none' || cs.visibility === 'hidden') continue
      const r = el.getBoundingClientRect()
      // Bars only: not full-screen layers, the side rail or small floaters.
      if (r.width < 200 || r.height < 20 || r.height > innerHeight * 0.5) continue
      if (r.bottom <= 0 || r.top >= innerHeight) continue
      if (cs.position === 'sticky') {
        const top = parseFloat(cs.top)
        const bottom = parseFloat(cs.bottom)
        const atTop = !Number.isNaN(top) && Math.abs(r.top - top) < 1 && scrollY > 0
        const atBottom = !Number.isNaN(bottom) && Math.abs(innerHeight - r.bottom - bottom) < 1
        if (!atTop && !atBottom) continue
      }
      const y = r.top + r.height / 2
      const xs = [0.05, 0.25, 0.5, 0.75, 0.95].map((f) => r.left + f * r.width)
      const covered = xs.filter((x) => {
        const hit = document.elementFromPoint(x, y)
        return !hit || !el.contains(hit)
      }).length
      const label =
        el.getAttribute('aria-label') ||
        el.tagName.toLowerCase() + (el.className ? `.${String(el.className).split(' ').slice(0, 3).join('.')}` : '')
      out.push({ label, top: r.top, bottom: r.bottom, bg: cs.backgroundColor, covered, alpha: parseAlpha(cs.backgroundColor) })
    }
    return out.map(({ alpha, ...b }) => ({ ...b, bg: alpha < 1 ? `see-through (${b.bg})` : 'solid' }))
  })
}

function checkBars(bars: Bar[], vh: number, where: string) {
  for (const b of bars) {
    expect(b.bg, `${where}: ${b.label} is solid`).toBe('solid')
    expect(b.covered, `${where}: nothing drawn over ${b.label}`).toBe(0)
  }
  const top = bars.filter((b) => b.top < vh / 2).sort((a, b) => a.top - b.top)
  if (top.length) expect(top[0].top, `${where}: ${top[0].label} starts at the top edge`).toBeLessThanOrEqual(1)
  for (let i = 1; i < top.length; i++) {
    const gap = top[i].top - Math.max(...top.slice(0, i).map((b) => b.bottom))
    expect(gap, `${where}: no gap above ${top[i].label}`).toBeLessThanOrEqual(1)
  }
  const bottom = bars.filter((b) => b.top >= vh / 2).sort((a, b) => b.bottom - a.bottom)
  if (bottom.length) expect(vh - bottom[0].bottom, `${where}: ${bottom[0].label} reaches the bottom edge`).toBeLessThanOrEqual(1)
  for (let i = 1; i < bottom.length; i++) {
    const gap = Math.min(...bottom.slice(0, i).map((b) => b.top)) - bottom[i].bottom
    expect(gap, `${where}: no gap below ${bottom[i].label}`).toBeLessThanOrEqual(1)
  }
}

/** Long enough to scroll on any page: room after each sticky bar's own content. */
async function makeRoom(page: Page) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (getComputedStyle(el).position !== 'sticky' || !el.parentElement) continue
      if (el.parentElement.querySelector(':scope > [data-test-room]')) continue
      const room = document.createElement('div')
      room.dataset.testRoom = ''
      room.style.height = '3000px'
      el.parentElement.append(room)
    }
    const main = document.querySelector('main')
    if (main && !main.querySelector(':scope > [data-test-room]')) {
      const room = document.createElement('div')
      room.dataset.testRoom = ''
      room.style.height = '3000px'
      main.append(room)
    }
  })
}

async function checkPage(page: Page, where: string) {
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(500)
  await makeRoom(page)
  const vh = page.viewportSize()!.height
  for (const y of [700, 1600, 'end'] as const) {
    await page.evaluate((to) => window.scrollTo(0, to === 'end' ? document.documentElement.scrollHeight : to), y)
    await page.waitForTimeout(400)
    checkBars(await pinnedBars(page), vh, `${where} @${y}`)
  }
}

const SIZES = {
  mobile: [
    { name: 'phone', width: 412, height: 915 },
    { name: 'small phone', width: 360, height: 780 },
  ],
  desktop: [
    { name: 'tablet', width: 820, height: 1180 },
    { name: 'small laptop', width: 1024, height: 768 },
    { name: 'computer', width: 1280, height: 800 },
  ],
} as const

test('pinned bars stay solid, uncovered and gap-free on every main page', async ({ page }, info) => {
  // Beatie's hello bubble is a floating note, not a bar; it has had its say.
  await page.addInitScript((id) => localStorage.setItem(`beatboxed:beatie-hello-seen:${id}`, '1'), userId)
  await stubPreviewAudio(page, songs)
  await login(page, email)

  for (const size of SIZES[info.project.name as keyof typeof SIZES]) {
    await page.setViewportSize({ width: size.width, height: size.height })
    for (const path of [
      '/',
      '/explore',
      '/library',
      '/profile',
      '/notifications',
      '/settings',
      `/song/${songs[0].id}`,
      `/artist/${artistId}`,
    ]) {
      await page.goto(path)
      await checkPage(page, `${size.name} ${path}`)
    }

    // The profile's Stats tab, with its time range pinned under the tabs.
    await page.goto('/profile')
    await page.getByRole('tab', { name: 'Stats' }).click()
    await checkPage(page, `${size.name} /profile stats`)

    // The mini player, above the bottom bar on phones.
    await page.goto(`/song/${songs[0].id}`)
    await page.getByRole('button', { name: 'Play preview' }).first().click()
    await expect(miniPlayer(page)).toBeVisible()
    await checkPage(page, `${size.name} with the mini player`)
  }
})
