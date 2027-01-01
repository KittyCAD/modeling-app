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

it('selects a patterned solid and its copies by their own body IDs', () => {
  const codeRef = {
    range: [0, 4, 0] as SourceRange,
    pathToNode: [],
    nodePath: { steps: [] },
  }
  const source: Artifact = {
    type: 'sweep',
    id: 'original',
    subType: 'extrusion',
    trajectoryId: null,
    method: 'new',
    codeRef,
    pathId: 'profile',
    surfaceIds: [],
    edgeIds: [],
    consumed: false,
  }
  const pattern: Artifact = {
    type: 'pattern',
    id: 'pattern',
    subType: 'linear',
    sourceId: source.id,
    copyIds: ['first', 'second'],
    copyFaceIds: [],
    copyEdgeIds: [],
    codeRef,
  }
  const artifactGraph: ArtifactGraph = new Map(
    [source, pattern].map((a) => [a.id, a])
  )
  const send = vi.fn()
  const host = {
    send,
    readOnly: false,
    context: { selectionRanges: { graphSelections: [], otherSelections: [] } },
    kclManager: {
      code: 'part',
      artifactGraph,
      execStateSignal: signal({ operations: [], artifactGraph }),
    },
  } as unknown as ComponentProps<typeof BodiesContents>['host']
  render(<BodiesContents host={host} />)
  for (const name of ['Body 1', 'Body 3', 'Body 2']) {
    fireEvent.click(screen.getByRole('button', { name }))
  }
  const picks = send.mock.calls.map(([event]) => event.data.selection)
  expect(picks.map((p) => [p.entityRef, p.patternIndex])).toEqual([
    [{ type: 'solid3d', solid3d_id: 'original' }, 0],
    [{ type: 'solid3d', solid3d_id: 'second' }, 2],
    [{ type: 'solid3d', solid3d_id: 'first' }, 1],
  ])
  expect(selectionV2Equals(picks[1], picks[2])).toBe(false)
})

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
  const cursor = { from: 0, to: 0 }
  const host = {
    send,
    readOnly: false,
    context: { selectionRanges: { graphSelections: [], otherSelections: [] } },
    kclManager: {
      code: 'part\n',
      ast: { body: [] },
      artifactGraph,
      execStateSignal: signal({ operations: [], artifactGraph }),
      editorState: { selection: { main: cursor } },
    },
  } as unknown as ComponentProps<typeof BodiesContents>['host']
  const { rerender } = render(<BodiesContents host={host} />)
  fireEvent.click(screen.getByRole('button', { name: 'Body 1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Body 2' }), {
    shiftKey: true,
  })
  const picks = send.mock.calls.map(([event]) => event.data.selection)
  expect(picks.map((pick) => pick.entityRef)).toEqual([
    { type: 'solid3d', solid3d_id: 'left' },
    { type: 'solid3d', solid3d_id: 'right' },
  ])
  expect(selectionV2Equals(picks[0], picks[1])).toBe(false)

  function highlights() {
    rerender(<BodiesContents host={host} />)
    return screen
      .getAllByTestId('feature-tree-operation-item')
      .map((row) => row.classList.contains('bg-primary/25'))
  }

  host.context.selectionRanges.graphSelections = [picks[1]]
  expect(highlights()).toEqual([false, true])

  // A cursor outside the shared range must not drop a multi-selection.
  cursor.from = cursor.to = 5
  host.context.selectionRanges.graphSelections = picks
  expect(highlights()).toEqual([true, true])

  host.context.selectionRanges.graphSelections = []
  expect(highlights()).toEqual([false, false])
  cursor.from = cursor.to = 0
  expect(highlights()).toEqual([true, true])
})
