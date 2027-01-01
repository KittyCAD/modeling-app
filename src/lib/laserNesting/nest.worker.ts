import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { type Inventory, inventory } from '@src/lib/laserNesting/extract'
import {
  nest,
  type Order,
  type Result,
  type Stock,
} from '@src/lib/laserNesting/nest'

export type Task = { model: SolidModel } | { orders: Order[]; stock: Stock }
export type Answer =
  | { error: string }
  | { inventory: Inventory }
  | { result: Result }
self.onmessage = ({ data }: MessageEvent<Task>) => {
  let answer: Answer
  try {
    if ('model' in data) {
      answer = { inventory: inventory(data.model) }
    } else {
      const result = nest(data.orders, data.stock)
      answer = result instanceof Error ? { error: result.message } : { result }
    }
  } catch {
    answer = {
      error:
        'Could not process this geometry. Try fewer parts or simplify the contours.',
    }
  }
  self.postMessage(answer)
}
