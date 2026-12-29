import type { PostEffectType } from '@kittycad/lib'
import {
  getOppositeTheme,
  getThemeColorForEngine,
  Themes,
} from '@src/lib/theme'
import { hexToRgba } from '@src/lib/utils'

export type ViewportRendering =
  | 'default'
  | Exclude<PostEffectType, 'ssao' | 'noeffect'>

export const viewportRenderingOptions: {
  name: string
  value: ViewportRendering
}[] = [
  { name: 'Default', value: 'default' },
  { name: 'Retro CAD', value: 'retrocad' },
  { name: 'Phosphor', value: 'phosphor' },
]

export function isViewportRendering(
  value: unknown
): value is ViewportRendering {
  return viewportRenderingOptions.some((option) => option.value === value)
}

export function viewportRenderingFromStoredValue(
  value: unknown
): ViewportRendering | undefined {
  if (value === 'ssao' || value === 'noeffect') return 'default'
  return isViewportRendering(value) ? value : undefined
}

export function getViewportPostEffect(
  style: ViewportRendering,
  enableSSAO: boolean
): PostEffectType {
  return style === 'default' ? (enableSSAO ? 'ssao' : 'noeffect') : style
}

export function getViewportTheme(
  theme: Themes,
  mode: ViewportRendering | PostEffectType
): Themes {
  return mode === 'retrocad' || mode === 'phosphor' ? Themes.Dark : theme
}

/**
 * Choose the foreground theme used by `SceneInfra` for sketch graphics. Its
 * drawing helpers use that theme's color directly, so a light background needs
 * dark foregrounds. Retrocad/Phosphor use a dark background regardless of the
 * app theme, in both the streamed and the local renderer.
 */
export function getSceneOverlayTheme(
  theme: Themes,
  mode: ViewportRendering | PostEffectType
) {
  return getOppositeTheme(getViewportTheme(theme, mode))
}

export function getViewportBackgroundColor(
  theme: Themes,
  mode: ViewportRendering | PostEffectType,
  canvasColor?: string
) {
  if (mode === 'retrocad' || mode === 'phosphor')
    return { r: 0, g: 0, b: 0, a: 1 }
  return (
    (canvasColor ? hexToRgba(canvasColor) : null) ??
    getThemeColorForEngine(theme)
  )
}
