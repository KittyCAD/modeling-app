import { signal } from '@preact/signals-core'
import { AquariumAction } from '@src/lib/cloudProjects/next/AquariumAction'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

it('checks Aquarium edit access directly when the project list fails', async () => {
  const cloud = {
    projectListStatus: signal('failed'),
    getProjectSharingInfo: async (id: string) => ({
      access: { can_edit: id === 'plate' },
    }),
  } as unknown as CloudStorageService
  render(
    <AquariumAction
      className=""
      cloud={cloud}
      projectId="plate"
      onOpen={vi.fn()}
      onCopy={vi.fn()}
    />
  )
  expect(
    await screen.findByRole('button', { name: 'Open working copy' })
  ).toBeVisible()
})
