export function shouldLockViewControls(
  sketching: boolean,
  allowOrbitInSketchMode: boolean
) {
  return sketching && !allowOrbitInSketchMode
}
