import { signal } from '@preact/signals-core'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { Artifact, ArtifactGraph, SourceRange } from '@src/lang/wasm'
import { selectionV2Equals } from '@src/lang/queryAst'
import { BodiesContents } from '@src/lib/kcl/featureTree/BodiesPane'

vi.mock('@src/lib/boot', () => ({ useSingletons: vi.fn() }))
vi.mock('@src/lib/commandBarConfigs/modelingCommandStdLibCommands', () => ({
  STD_LIB_COMMANDS: {},
}))

it('selects each body by identity when the same source range also describes a profile', () => {
  const codeRef = {
    range: [0, 4, 0] as SourceRange,
    pathToNode: [],
    nodePath: { steps: [] },
  }
  const artifacts: Artifact[] = [
    {
      type: 'path',
      subType: 'sketch',
      id: 'profile',
      planeId: 'plane',
      segIds: [],
      consumed: true,
      trajectorySweepId: null,
      codeRef,
    },
    ...['left', 'right'].map(
      (id): Artifact => ({
        type: 'sweep',
        id,
        subType: 'extrusion',
        trajectoryId: null,
        method: 'new',
        codeRef,
        pathId: 'profile',
        surfaceIds: [],
        edgeIds: [],
        consumed: false,
      })
    ),
  ]
  const artifactGraph: ArtifactGraph = new Map(artifacts.map((a) => [a.id, a]))
  const send = vi.fn()
  const host = {
    actions: {
      select: send,
      selection: signal({ graphSelections: [], otherSelections: [] }),
    },
    readOnly: false,

    kclManager: {
      code: 'part',
      ast: { body: [] },
      artifactGraph,
      execStateSignal: signal({ operations: [], artifactGraph }),
      source: { editorState: { selection: { main: { from: 0, to: 0 } } } },
    },
  } as unknown as ComponentProps<typeof BodiesContents>['host']
  render(<BodiesContents host={host} />)
  fireEvent.click(screen.getByRole('button', { name: 'Body 1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Body 2' }), {
    shiftKey: true,
  })
  const picks = send.mock.calls.map(([event]) => event.selection)
  expect(picks.map((pick) => pick.entityRef)).toEqual([
    { type: 'solid3d', solid3d_id: 'left' },
    { type: 'solid3d', solid3d_id: 'right' },
  ])
  expect(selectionV2Equals(picks[0], picks[1])).toBe(false)
})
