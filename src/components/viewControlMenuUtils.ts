type ModelingModeMatcher = {
  matches: (state: 'sketchSolveMode') => boolean
}

export function isSketchSessionForViewControls(
  modelingState: ModelingModeMatcher
) {
  return modelingState.matches('sketchSolveMode')
}

export function shouldLockViewControls(
  modelingState: ModelingModeMatcher,
  allowOrbitInSketchMode: boolean
) {
  return (
    isSketchSessionForViewControls(modelingState) && !allowOrbitInSketchMode
  )
}
