import { Client } from '@kittycad/lib'
import { expect, it, vi } from 'vitest'
import {
  type DraftPart,
  emptySpecs,
  partsOf,
  selectModel,
} from '@src/lib/manufacturing/draft'
import { changedModels } from '@src/lib/manufacturing/modelChange'
import { partFromListing, savedDrawings } from '@src/lib/manufacturing/project'

function file(relative_path: string, sha256?: string, byte_size = 20) {
  return { relative_path, file_role: 'project_file', byte_size, sha256 }
}

function model(
  entry: string,
  version: string,
  dependencies: string[] = []
): DraftPart {
  return {
    entry,
    specs: emptySpecs,
    files: [],
    source: 'Assembly',
    project: { root: '', id: 'project', version, pdfs: [] },
    dependencies,
  }
}

async function fixture() {
  const files = [
    file('plate.kcl', 'a'),
    file('parts/cap.STP', 'latest-step'),
    file('helper.kcl', 'b'),
    file('pin.kcl'),
    file('size.kcl'),
    file('other.kcl', 'x'),
  ]
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json({
      id: 'project',
      revision: 'latest',
      title: 'Assembly',
      access: { scope: 'personal', can_edit: true },
      files,
    })
  )
  const account = {
    orgId: undefined,
    clientFor: () =>
      new Client({ baseUrl: 'https://test.invalid', fetch: request }),
  }
  const controller = new AbortController()
  const listing = await savedDrawings(account, 'project', controller.signal)
  if (listing instanceof Error) throw listing
  request.mockClear()
  return { account, listing, request, controller }
}

it('checks selected KCL and STEP sources and submitted dependencies, once per pin', async () => {
  const { account, listing, request, controller } = await fixture()
  request
    .mockResolvedValueOnce(
      Response.json({
        id: 'first',
        files: [
          file('plate.kcl', 'a'),
          file('parts/cap.STP', 'submitted-step'),
          file('helper.kcl', 'c'),
          file('other.kcl', 'x'),
          file('pin.kcl', 'y'),
          file('size.kcl', undefined, 21),
        ],
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        id: 'second',
        files: [file('main.kcl', 'x'), file('other.kcl', 'z')],
      })
    )
  const parts = [
    model('plate.kcl', 'first', ['helper.kcl']),
    model('pin.kcl', 'first'),
    model('parts/cap.STP', 'first'),
    model('size.kcl', 'first'),
    model('other.kcl', 'second'),
    model('main.kcl', 'second'),
  ]
  const changed = await changedModels(
    account,
    listing,
    parts,
    controller.signal
  )
  expect(changed).toEqual(
    new Set(['plate.kcl', 'size.kcl', 'other.kcl', 'parts/cap.STP'])
  )
  expect(request).toHaveBeenCalledTimes(2)
  expect(parts[0].project.version).toBe('first')
})

it('flags a removed dependency only if it existed at submission', async () => {
  const { account, listing, request, controller } = await fixture()
  request.mockResolvedValueOnce(
    Response.json({
      id: 'first',
      files: [file('plate.kcl', 'a'), file('pin.kcl'), file('removed.kcl')],
    })
  )
  const parts = [
    model('plate.kcl', 'first', ['removed.kcl']),
    model('pin.kcl', 'first', ['unknown.kcl']),
  ]
  expect(
    await changedModels(account, listing, parts, controller.signal)
  ).toEqual(new Set(['plate.kcl']))
})

it('ignores unrelated changes, aborted checks and inaccessible manifests', async () => {
  const { account, listing, request, controller } = await fixture()
  request
    .mockResolvedValueOnce(
      Response.json({
        id: 'first',
        files: [file('plate.kcl', 'a'), file('other.kcl', 'z')],
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  const parts = [
    model('plate.kcl', 'first'),
    model('other.kcl', 'private'),
    model('pin.kcl', 'latest'),
  ]
  expect(
    await changedModels(account, listing, parts, controller.signal)
  ).toEqual(new Set())
  controller.abort()
  expect(
    await changedModels(account, listing, parts, controller.signal)
  ).toEqual(new Set())
  expect(request).toHaveBeenCalledTimes(2)
})

it('stages the exact listed save for the edited row without changing any submitted pins', async () => {
  const { listing, request } = await fixture()
  const parts = [model('plate.kcl', 'first'), model('pin.kcl', 'second')]
  const pin = parts[1]
  const selected = partFromListing(listing, pin.entry)
  if (selected instanceof Error) throw selected
  const next = selectModel(
    {
      parts,
      jobId: 'job',
      jobVersionId: 'version',
      editing: { part: pin, model: pin },
    },
    selected
  )
  if (next instanceof Error) throw next
  expect(next.editing?.model.project.version).toBe('latest')
  expect(partsOf(next).map((p) => p.project.version)).toEqual([
    'first',
    'second',
  ])
  expect(request).not.toHaveBeenCalled()
})
