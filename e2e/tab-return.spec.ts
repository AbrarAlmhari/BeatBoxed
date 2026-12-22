import { test, expect } from './fixtures'
import { createTestUser, deleteTestUsers, distinctSongs, login } from './helpers'

/**
 * Supabase signs the session in again each time someone comes back to the
 * tab. That must not reload the page they were on.
 */
test('coming back to the tab keeps a half-written review', async ({ page }, info) => {
  const me = await createTestUser(`tab-return-${info.project.name}`)
  const [song] = await distinctSongs(1)
  await login(page, me.email)
  await page.goto(`/song/${song.id}`)
  await page.getByRole('button', { name: 'Write a review', exact: true }).last().click()
  const box = page.getByRole('region', { name: 'Reviews', exact: true }).getByRole('textbox').last()
  await box.fill('Half a thought about the chorus')
  const flip = (state: string) =>
    page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s })
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    }, state)
  await flip('hidden')
  await flip('visible')
  await page.waitForTimeout(1500)
  await expect(box).toHaveValue('Half a thought about the chorus')
  await deleteTestUsers(me.email)
})
