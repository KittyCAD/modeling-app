export interface ModelingEditReceipt {
  kind: 'modeling-edit'
  command: string
  file?: string
  commit: 'changed' | 'unchanged'
  scene: 'succeeded' | 'unchanged'
}

export function isModelingEditReceipt(
  value: unknown
): value is ModelingEditReceipt {
  if (!value || typeof value !== 'object') return false
  const receipt = value as Partial<ModelingEditReceipt>
  return (
    receipt.kind === 'modeling-edit' &&
    typeof receipt.command === 'string' &&
    (receipt.commit === 'changed' || receipt.commit === 'unchanged') &&
    (receipt.scene === 'succeeded' || receipt.scene === 'unchanged')
  )
}
