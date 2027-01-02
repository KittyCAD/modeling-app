import { listProjectFiles } from '@src/lib/projectSession/next/fileTree'
import { projectPaneData } from '@src/lib/projectSession/next/projectPaneData'
import { expect, it } from 'vitest'

it('counts nested empty folders separately from files in the project pane', () => {
  const main = { name: 'main.kcl', path: '/project/main.kcl', children: null }
  const contents = {
    name: 'project',
    path: '/project',
    children: [
      main,
      {
        name: 'parts',
        path: '/project/parts',
        children: [
          { name: 'empty', path: '/project/parts/empty', children: [] },
        ],
      },
    ],
  }
  const metadata = { title: 'Project', readWriteAccess: true }
  const files = listProjectFiles(contents.children)

  expect(files).toEqual([main])
  expect(projectPaneData({ contents, metadata }, files)).toMatchObject({
    directory_count: 2,
    kcl_file_count: 1,
  })
})
