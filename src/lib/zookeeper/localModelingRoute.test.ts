import { describe, expect, it } from 'vitest'

import { routeZookeeperPrompt } from '@src/lib/zookeeper/localModelingRoute'

describe('Zookeeper panel research router', () => {
  it('routes prefixed prompts to the local model without the prefix', () => {
    expect(routeZookeeperPrompt('mini: Round this edge by 2 mm', true)).toEqual(
      {
        route: 'mini',
        prompt: 'Round this edge by 2 mm',
      }
    )
    expect(
      routeZookeeperPrompt('  MINI:  Hollow this with 3mm walls', true)
    ).toEqual({
      route: 'mini',
      prompt: 'Hollow this with 3mm walls',
    })
  })

  it('leaves every other prompt on the existing Zookeeper path', () => {
    expect(routeZookeeperPrompt('Round this edge by 2 mm', true)).toEqual({
      route: 'zookeeper',
    })
    expect(
      routeZookeeperPrompt('mini: Round this edge by 2 mm', false)
    ).toEqual({
      route: 'zookeeper',
    })
  })
})
