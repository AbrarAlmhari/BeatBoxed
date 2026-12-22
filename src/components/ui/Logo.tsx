import full from '@/assets/logo-full.webp'
import icon from '@/assets/beatboxed-icon.webp'
import { cn } from '@/lib/cn'

/**
 * The artwork is dark, so on the app's dark background it's turned light
 * (the hue rotation keeps its purples purple) and lit violet. drop-shadow
 * follows the image's shape, but its blur is in pixels, so each size has its
 * own.
 */
const LIGHT = 'invert(1) hue-rotate(180deg) saturate(1.4)'
const GLOW = {
  /** ~260–288px wide: the auth pages' wordmark. */
  lg: `${LIGHT} drop-shadow(0 0 16px rgb(139 92 246 / 0.5))`,
  /** ~120–150px wide: the sidebar and top bar wordmarks. */
  md: `${LIGHT} drop-shadow(0 0 8px rgb(139 92 246 / 0.55))`,
  /** ~36–40px: the boombox on its own. */
  sm: `${LIGHT} drop-shadow(0 0 5px rgb(139 92 246 / 0.55))`,
} as const

export function Logo({
  variant,
  glow,
  className,
}: {
  variant: 'full' | 'icon'
  /** Size bucket to tune blur radii against; omit for no glow. */
  glow?: keyof typeof GLOW
  className?: string
}) {
  return (
    <img
      src={variant === 'full' ? full : icon}
      alt="Beatboxed"
      draggable={false}
      style={glow ? { filter: GLOW[glow] } : undefined}
      className={cn('object-contain', className)}
    />
  )
}
