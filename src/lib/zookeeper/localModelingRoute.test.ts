import { describe, expect, it } from 'vitest'

import { routeZookeeperPrompt } from '@src/lib/zookeeper/localModelingRoute'

describe('Zookeeper panel research router', () => {
  it('routes prefixed prompts to the local model without the prefix', () => {
    expect(routeZookeeperPrompt('mini: Round this edge by 2 mm', true)).toEqual(
      {
        route: 'mini',
        prompt: 'Round this edge by 2 mm',
        fallbackToZookeeper: false,
      }
    )
    expect(
      routeZookeeperPrompt('  MINI:  Hollow this with 3mm walls', true)
    ).toEqual({
      route: 'mini',
      prompt: 'Hollow this with 3mm walls',
      fallbackToZookeeper: false,
    })
  })

  it('tries the local model for a selected single-operation request', () => {
    const options = { hasSelection: true, modelReady: true }
    expect(
      routeZookeeperPrompt('Round this edge by 2 mm', true, options)
    ).toEqual({
      route: 'mini',
      prompt: 'Round this edge by 2 mm',
      fallbackToZookeeper: true,
    })
    expect(
      routeZookeeperPrompt('Hollow this with 1.5 mm walls', true, options)
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    expect(
      routeZookeeperPrompt('Extrude this sketch 20 mm', true, options)
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    expect(
      routeZookeeperPrompt('change the colour of this to white', true, options)
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
  })

  it('leaves requests without selection, with attachments, or outside scope on Zookeeper', () => {
    expect(routeZookeeperPrompt('Round this edge by 2 mm', true)).toEqual({
      route: 'zookeeper',
    })
    expect(
      routeZookeeperPrompt('change the colour of this to white', true)
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt('Round this edge by 2 mm', true, {
        hasSelection: true,
        modelReady: true,
        hasAttachments: true,
      })
    ).toEqual({ route: 'zookeeper' })
    for (const request of [
      'Change the colour of this face to blue',
      'Make this red and blue',
      'Round this edge by 2 mm and make it red',
      'Create a cube 40 mm wide',
      'How do I round this edge by 2 mm?',
      'Round this edge by 2 mm and shell the body by 1 mm',
      "Don't round this edge by 2 mm",
      'Round this edge by -2 mm',
    ]) {
      expect(
        routeZookeeperPrompt(request, true, {
          hasSelection: true,
          modelReady: true,
        })
      ).toEqual({ route: 'zookeeper' })
    }
    expect(
      routeZookeeperPrompt('mini: Round this edge by 2 mm', false)
    ).toEqual({
      route: 'zookeeper',
    })
  })

  it('uses Zookeeper until the local model is ready', () => {
    expect(
      routeZookeeperPrompt('change the colour of this to white', true, {
        hasSelection: true,
        modelReady: false,
      })
    ).toEqual({ route: 'zookeeper' })
  })
})
