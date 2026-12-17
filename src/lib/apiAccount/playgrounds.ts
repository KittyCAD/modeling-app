import { signal } from '@preact/signals-core'
import { type Recipe, recipes } from '@src/lib/apiAccount/recipeRequest'
import { initial, measure } from '@src/lib/apiAccount/flangeModel'

export function createPlayground() {
  return {
    selection: signal<Recipe>(recipes[0]),
    part: signal(initial),
  }
}

export function createPlaygrounds() {
  // Recipes target the last focused, still mounted Playground. Each copy owns its inputs.
  type Target = ReturnType<typeof createPlayground>
  const mounted = signal<readonly Target[]>([])
  return {
    get current() {
      return mounted.value.at(-1)?.selection.value
    },
    get part() {
      return mounted.value.at(-1)?.part.value
    },
    select(recipe: Recipe) {
      const target = mounted.peek().at(-1)
      if (target) target.selection.value = recipe
    },
    focus(target: Target) {
      const all = mounted.peek()
      if (all.at(-1) !== target)
        mounted.value = [...all.filter((item) => item !== target), target]
    },
    attach(target: Target) {
      this.focus(target)
      return () => {
        mounted.value = mounted.peek().filter((item) => item !== target)
      }
    },
  }
}
export type Playgrounds = ReturnType<typeof createPlaygrounds>

export function assistantPrompt(
  part: typeof initial,
  instruction = 'Use Zoo MCP to make an editable KCL model of this part.'
) {
  const { pitch, drill, grams } = measure(part)
  return `${instruction}\n\nCircular ${part.material.name.toLowerCase()} flange plate. Use millimeters.

Outside diameter ${part.diameter}, thickness ${part.thickness}, concentric bore Ø${part.bore}. Add ${part.holes} equally spaced Ø${drill} through holes on a Ø${pitch} bolt circle, starting on the positive X axis. Make the dimensions editable.

Show the model and compare its mass to ${grams.toFixed(1)} g at ${part.material.density} kg/m³. Ask me before using any paid services or overwriting files.`
}
