import { getCoverColors } from './coverColors'
import logo from '@/assets/beatboxed-icon.webp'

/**
 * Sharing pictures, drawn in the browser (nothing is uploaded).
 * Covers come from hosts that allow it (see coverColors.ts); one that
 * doesn't load leaves a plain tile rather than failing the picture.
 */

/** Whether this device's share sheet takes pictures (phones, mostly). */
export function canShareFile(file: File) {
  return typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [file] }))
}

/** True once handed over; false when the person closed the share sheet. */
export async function shareFile(file: File, text: string): Promise<boolean> {
  try {
    await navigator.share({ files: [file], text })
    return true
  } catch (err) {
    if ((err as Error).name === 'AbortError') return false
    throw err
  }
}

export function saveFile(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/* ------------------------------------------------------------- drawing */

/** 4:5, the tallest a picture can be in most feeds. */
const W = 1080
const H = 1350
const PAD = 96
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

type Ctx = CanvasRenderingContext2D
type Style = { size: number; weight: number; color: string; heading?: boolean }

function setFont(ctx: Ctx, s: Style) {
  ctx.font = `${s.weight} ${s.size}px ${token(s.heading ? '--font-heading' : '--font-sans')}`
  ctx.fillStyle = s.color
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** The text in lines that fit `width`, the last ending in "…" if cut. */
function wrap(ctx: Ctx, text: string, width: number, maxLines: number): string[] {
  const lines: string[] = []
  const fit = (s: string) => ctx.measureText(s).width <= width
  for (const paragraph of text.split(/\n+/)) {
    let line = ''
    for (const word of paragraph.trim().split(/\s+/)) {
      let rest = word
      if (fit(line ? `${line} ${rest}` : rest)) {
        line = line ? `${line} ${rest}` : rest
        continue
      }
      if (line) lines.push(line)
      // A word wider than the line is broken where it runs out of room.
      while (!fit(rest)) {
        const chars = Array.from(rest)
        let n = chars.length - 1
        while (n > 1 && !fit(chars.slice(0, n).join(''))) n -= 1
        lines.push(chars.slice(0, n).join(''))
        rest = chars.slice(n).join('')
      }
      line = rest
    }
    if (line) lines.push(line)
  }
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  let last = Array.from(kept[maxLines - 1])
  while (last.length > 1 && !fit(`${last.join('').trimEnd()}…`)) last = last.slice(0, -1)
  kept[maxLines - 1] = `${last.join('').trimEnd()}…`
  return kept
}

/** Draws text from its top edge; returns where the next thing can start. */
function text(ctx: Ctx, value: string, y: number, s: Style & { lines: number; leading?: number; x?: number; width?: number }) {
  setFont(ctx, s)
  const x = s.x ?? PAD
  const width = s.width ?? W - PAD * 2
  const rtl = RTL.test(value)
  ctx.direction = rtl ? 'rtl' : 'ltr'
  ctx.textAlign = rtl ? 'right' : 'left'
  ctx.textBaseline = 'alphabetic'
  const step = s.size * (s.leading ?? 1.25)
  for (const line of wrap(ctx, value, width, s.lines)) {
    ctx.fillText(line, rtl ? x + width : x, y + s.size)
    y += step
  }
  ctx.direction = 'ltr'
  ctx.textAlign = 'left'
  return y
}

function cover(ctx: Ctx, img: HTMLImageElement | null, x: number, y: number, size: number, radius: number) {
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, size, size, radius)
  ctx.clip()
  if (img) {
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, x, y, size, size)
  } else {
    ctx.fillStyle = token('--color-surface-2')
    ctx.fillRect(x, y, size, size)
  }
  ctx.restore()
}

const STAR = new Path2D(
  'M12 1.8l3.09 6.26 6.91 1.01-5 4.87 1.18 6.88L12 17.57l-6.18 3.25L7 13.94 2 9.07l6.91-1.01z'
)
function stars(ctx: Ctx, rating: number, x: number, y: number, size: number) {
  for (let i = 0; i < 5; i++) {
    ctx.save()
    ctx.translate(x + i * size * 1.12, y)
    ctx.scale(size / 24, size / 24)
    ctx.fillStyle = i < rating ? token('--color-star') : 'rgb(255 255 255 / 0.18)'
    ctx.fill(STAR)
    ctx.restore()
  }
}

/** The page: background lit by the cover's colours, and the name at the foot. */
async function page(coverUrl: string | null, foot: string) {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  const colors = (coverUrl && (await getCoverColors(coverUrl))) || [token('--color-glow-1'), token('--color-accent')]
  // The weights drawn below, which the page may not have used yet.
  await Promise.all([
    ...[400, 500, 600, 700].map((w) => document.fonts.load(`${w} 40px Inter`)),
    ...[600, 700].map((w) => document.fonts.load(`${w} 40px Sora`)),
    ...[400, 700].map((w) => document.fonts.load(`${w} 40px "IBM Plex Sans Arabic"`, 'ا')),
  ]).catch(() => undefined)

  ctx.fillStyle = token('--color-background')
  ctx.fillRect(0, 0, W, H)
  const glow = (color: string, x: number, y: number, r: number, alpha: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgb(0 0 0 / 0)')
    ctx.globalAlpha = alpha
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
    ctx.globalAlpha = 1
  }
  glow(colors[0], 180, 120, 1050, 0.55)
  glow(colors[1], 1040, 520, 820, 0.35)

  const icon = await loadImage(logo)
  const y = H - PAD - 56
  if (icon) ctx.drawImage(icon, PAD, y, 56, 56)
  setFont(ctx, { size: 32, weight: 700, color: token('--color-foreground'), heading: true })
  ctx.textBaseline = 'middle'
  ctx.fillText('Beatboxed', PAD + 72, y + 29)
  setFont(ctx, { size: 30, weight: 500, color: token('--color-muted-foreground') })
  ctx.textAlign = 'right'
  ctx.fillText(wrap(ctx, foot, 480, 1)[0] ?? '', W - PAD, y + 29)
  ctx.textAlign = 'left'
  return { canvas, ctx }
}

function toFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const safe = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'share'
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(new File([blob], `beatboxed-${safe}.png`, { type: 'image/png' })) : reject(new Error('no picture'))),
      'image/png'
    )
  )
}

export type ShareableReview = {
  id: string
  songId: string
  title: string
  artistName: string
  coverUrl: string | null
  rating: number
  headline: string | null
  body: string | null
  handle: string
}

export async function drawReview(r: ShareableReview): Promise<File> {
  const { canvas, ctx } = await page(r.coverUrl, r.handle)
  const art = r.coverUrl ? await loadImage(r.coverUrl) : null
  const white = token('--color-foreground')
  const muted = token('--color-muted-foreground')
  const words = Boolean(r.headline?.trim() || r.body?.trim())

  if (!words) {
    // Stars only: the cover is the picture.
    cover(ctx, art, PAD, PAD, 640, 36)
    let y = text(ctx, r.title, PAD + 690, { size: 68, weight: 700, color: white, heading: true, lines: 2, leading: 1.15 })
    y = text(ctx, r.artistName, y + 10, { size: 38, weight: 500, color: muted, lines: 1 })
    stars(ctx, r.rating, PAD, y + 24, 68)
    return toFile(canvas, r.title)
  }

  const size = 300
  cover(ctx, art, PAD, PAD, size, 28)
  const x = PAD + size + 44
  const width = W - PAD - x
  let y = text(ctx, r.title, PAD + 8, { size: 50, weight: 700, color: white, heading: true, lines: 3, leading: 1.18, x, width })
  y = text(ctx, r.artistName, y + 6, { size: 34, weight: 500, color: muted, lines: 1, x, width })
  stars(ctx, r.rating, x, PAD + size - 54, 50)

  y = PAD + size + 72
  if (r.headline?.trim()) {
    y = text(ctx, r.headline.trim(), y, { size: 54, weight: 700, color: white, heading: true, lines: 3, leading: 1.2 }) + 24
  }
  if (r.body?.trim()) {
    const body = r.body.trim()
    // As large as fits; past the smallest size it's cut.
    const leading = 1.42
    const room = H - PAD - 56 - 60 - y
    const fits = (size: number) => {
      setFont(ctx, { size, weight: 400, color: white })
      return wrap(ctx, body, W - PAD * 2, 99).length * size * leading <= room
    }
    const s = (r.headline ? [48, 42, 36] : [72, 64, 56, 48, 42, 36]).find(fits) ?? 36
    text(ctx, body, y, {
      size: s,
      weight: 400,
      color: 'rgb(255 255 255 / 0.9)',
      lines: Math.max(1, Math.floor(room / (s * leading))),
      leading,
    })
  }
  return toFile(canvas, r.title)
}

export type ShareableRecap = {
  month: string
  handle: string
  total: number
  average: number
  artists: number
  topArtist: string | null
  songs: { title: string; artistName: string; coverUrl: string | null; rating: number }[]
}

export async function drawRecap(r: ShareableRecap): Promise<File> {
  const lead = r.songs[0]
  const { canvas, ctx } = await page(lead?.coverUrl ?? null, r.handle)
  const white = token('--color-foreground')
  const muted = token('--color-muted-foreground')

  let y = text(ctx, `My ${r.month} in music`, PAD, { size: 76, weight: 700, color: white, heading: true, lines: 2, leading: 1.12 })
  const facts = [
    `${r.total} ${r.total === 1 ? 'song' : 'songs'}`,
    `${r.artists} ${r.artists === 1 ? 'artist' : 'artists'}`,
    `${r.average.toFixed(1)}★ average`,
  ].join('  ·  ')
  y = text(ctx, facts, y + 14, { size: 36, weight: 500, color: muted, lines: 1 })
  if (r.topArtist) {
    y = text(ctx, `Most rated: ${r.topArtist}`, y + 4, { size: 36, weight: 600, color: token('--color-lilac'), lines: 1 })
  }

  const top = r.songs.slice(0, 5)
  const art = await Promise.all(top.map((s) => (s.coverUrl ? loadImage(s.coverUrl) : null)))
  const start = y + 44
  const gap = 22
  const row = Math.min(150, (H - PAD - 56 - 56 - start - gap * (top.length - 1)) / Math.max(1, top.length))
  top.forEach((s, i) => {
    const at = start + i * (row + gap)
    cover(ctx, art[i], PAD, at, row, 16)
    const x = PAD + row + 32
    const width = W - PAD - x - 210
    const next = text(ctx, s.title, at + row / 2 - 46, { size: 38, weight: 600, color: white, lines: 1, x, width })
    text(ctx, s.artistName, next - 2, { size: 30, weight: 400, color: muted, lines: 1, x, width })
    stars(ctx, s.rating, W - PAD - 34 * 1.12 * 5 + 4, at + row / 2 - 17, 34)
  })
  return toFile(canvas, `my-${r.month}`)
}
