import { describe, expect, it } from 'vitest'
import {
  readCustomView,
  readCustomViewAction,
} from '@src/lib/communityPlugins/customView'

describe('custom document views', () => {
  it('rejects elements outside the host component vocabulary', () => {
    expect(
      readCustomView({
        kind: 'group',
        children: [{ kind: 'iframe', src: 'https://example.com' }],
      })
    ).toBeInstanceOf(Error)
  })

  it('caps deeply nested trees before rendering them', () => {
    let tree: unknown = { kind: 'text', text: 'Hello' }
    for (let i = 0; i < 20; i++) tree = { kind: 'group', children: [tree] }
    expect(readCustomView(tree)).toBeInstanceOf(Error)
  })

  it('accepts navigation within the authorized pages and rejects invalid targets', () => {
    expect(readCustomViewAction({ type: 'page', page: 2 }, 3)).toEqual({
      type: 'page',
      page: 2,
    })
    for (const page of [-1, 0.5, 3]) {
      expect(readCustomViewAction({ type: 'page', page }, 3)).toBeInstanceOf(
        Error
      )
    }
  })
})
