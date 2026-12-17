import { signal, type Signal } from '@preact/signals-core'
import type { Recipe } from '@src/lib/apiAccount/recipeRequest'

export function createPlaygrounds() {
  // Recipes target the last focused, still mounted Playground. Each copy owns its inputs.
  type Target = Signal<Recipe>
  const mounted = signal<readonly Target[]>([])
  return {
    get current() {
      return mounted.value.at(-1)?.value
    },
    select(recipe: Recipe) {
      const target = mounted.peek().at(-1)
      if (target) target.value = recipe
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
