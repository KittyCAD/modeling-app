import { defaultLayoutConfig } from '@src/lib/layout/configs/default'

/**
 * Layouts that can be loaded by the user at runtime
 * via the "Set layout" command.
 */
const userLoadableLayouts = Object.freeze({
  default: defaultLayoutConfig,
  /** Legacy layout name; Zookeeper now opens from the app rail. */
  zookeeper: defaultLayoutConfig,
  ttc: defaultLayoutConfig,
})

function isUserLoadableLayoutKey(
  s?: unknown
): s is keyof typeof userLoadableLayouts {
  return (
    s !== undefined &&
    typeof s === 'string' &&
    Object.keys(userLoadableLayouts).includes(s)
  )
}

export { userLoadableLayouts, isUserLoadableLayoutKey }
