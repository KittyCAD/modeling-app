import { signal } from '@preact/signals-core'
import { Registry, contribute } from 'plankton'
import { it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { kclReply } from '@src/lib/kcl/reply'
import { fileReply } from '@src/lib/projectSession/fileReply'
import { replyInterpretersFacet } from '@src/lib/zookeeper/next/registry/contract'
import {
  replyContributions,
  toolActivities,
} from '@src/lib/zookeeper/registry/replies'
import { replyFact } from '@src/lib/zookeeper/replyFacts'
import { ActivityList } from '@src/lib/activity/ActivityList'

it('reveals reasoning, plans and KCL through independently removable interpreters', async () => {
  const registry = new Registry()
  try {
    await registry.configure([
      replyContributions,
      contribute(replyInterpretersFacet, () => kclReply),
      contribute(replyInterpretersFacet, () => fileReply),
    ])
    const read = (reasoning: unknown) =>
      replyFact({ reasoning }, registry.get(replyInterpretersFacet))
    const examples = [
      { type: 'generated_kcl_code', code: 'width = 20' },
      {
        type: 'design_plan',
        steps: [
          { filepath_to_edit: 'main.kcl', edit_instructions: 'Add a bracket' },
        ],
      },
      { type: 'markdown', content: '**Strong**' },
      { type: 'deleted_project_file', file_name: 'old.md' },
      { type: 'kcl_docs', content: 'Line documentation' },
      { type: 'feature_tree_outline', content: 'Extrude' },
      { type: 'kcl_code_examples', content: 'Code example' },
      { type: 'kcl_code_error', error: 'Missing length' },
      { type: 'updated_kcl_file', file_name: 'part.kcl', content: 'size = 4' },
    ]
    const results = examples.map(read).filter((x) => x !== undefined)
    expect(results.length).toBe(examples.length)
    render(<ActivityList items={toolActivities({ results }).items} />)
    expect(screen.queryByText('width = 20')).toBeNull()
    for (const button of screen.getAllByRole('button')) fireEvent.click(button)
    expect(screen.getByText('width = 20')).toBeTruthy()
    expect(screen.getByText(/Add a bracket/)).toBeTruthy()
    expect(screen.getByText('Strong').tagName).toBe('STRONG')
    expect(screen.getByText('Deleted old.md')).toBeTruthy()
    await registry.configure(replyContributions)
    expect(read(examples[0])).toBeUndefined()
    expect(read(examples[1])).toBeDefined()
  } finally {
    await registry.dispose()
  }
})
it('summarizes only the files in the patch and drops output bytes', () => {
  const frame = {
    tool_output: {
      result: {
        type: 'edit_kcl_code',
        status_code: 200,
        outputs: { 'main.kcl': 'secret', 'unchanged.kcl': 'other' },
        zookeeper_edit_patch: {
          changed_files: [{ status: 'modified', path: 'main.kcl' }],
        },
      },
    },
  }
  expect(replyFact(frame, kclReply)).toEqual({
    detail: {
      format: 'text',
      label: 'KCL edit completed',
      body: 'modified · main.kcl',
    },
  })
})

it('keeps one activity log open through tool updates and leaves warnings visible', async () => {
  const registry = new Registry()
  try {
    await registry.configure(replyContributions)
    const view = (running: boolean) => {
      const tool = {
        kind: 'tool',
        call_id: 'one',
        name: 'read',
        label: 'Read main.kcl',
      }
      const results = [
        { reasoning: { type: 'markdown', content: 'Checking **dimensions**' } },
        { reasoning: { type: 'text', content: 'Inspecting the model' } },
        { activity: { ...tool, status: 'started' } },
        { activity: { kind: 'warning', text: 'Missing units' } },
        ...(running ? [] : [{ activity: { ...tool, status: 'completed' } }]),
      ]
        .map((frame) => replyFact(frame, registry.get(replyInterpretersFacet)))
        .filter((x) => x !== undefined)
      return <ActivityList items={toolActivities({ results, running }).items} />
    }
    const { rerender } = render(view(true))
    expect(screen.getByText('Missing units')).toBeTruthy()
    expect(screen.queryByText('dimensions')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View activity' }))
    rerender(view(false))
    expect(screen.getByRole('button', { name: 'Hide activity' })).toBeTruthy()
    expect(screen.getByText('dimensions').tagName).toBe('STRONG')
    expect(screen.getByText('Read main.kcl')).toBeTruthy()
    expect(screen.getByText('3 steps')).toBeTruthy()
  } finally {
    await registry.dispose()
  }
})

it('only creates image previews while the timeline is expanded', () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:views')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  try {
    const file = { name: '2 views.jpeg', mimetype: 'image/jpeg', data: [1] }
    const frame = replyFact({ files: { files: [file] } })
    if (!frame || !('files' in frame)) throw new Error('Missing files')
    const context = {
      results: [frame],
      downloads: { states: signal({}), fetch: vi.fn() },
    }
    const timeline = toolActivities(context)
    expect(timeline.handled).toEqual([file])
    expect(toolActivities(context, new Set(timeline.handled)).items).toEqual([])
    render(<ActivityList items={timeline.items} />)
    expect(create).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'View activity' }))
    expect(screen.getByRole('img', { name: file.name })).toHaveAttribute(
      'src',
      'blob:views'
    )
    expect(
      screen.getByRole('button', { name: /Download 2 views\.jpeg/ })
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Hide activity' }))
    expect(revoke).toHaveBeenCalledWith('blob:views')
  } finally {
    vi.restoreAllMocks()
  }
})
