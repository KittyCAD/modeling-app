import { describe, expect, it } from 'vitest'

import { routeZookeeperPrompt } from '@src/lib/localModeling/route'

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

  it('tries the ready local model for a single supported operation', () => {
    expect(
      routeZookeeperPrompt('Round this edge by 2 mm', true, {
        modelReady: true,
        hasSelection: true,
      })
    ).toEqual({
      route: 'mini',
      prompt: 'Round this edge by 2 mm',
      fallbackToZookeeper: true,
    })
    expect(
      routeZookeeperPrompt('Change the colour of this model to blue', true, {
        modelReady: true,
      })
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    expect(
      routeZookeeperPrompt('Change the colour of this part to blue', true, {
        modelReady: true,
        hasSelection: true,
      })
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    expect(
      routeZookeeperPrompt('change the colour of this to green', true, {
        modelReady: true,
        hasSelection: true,
      })
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    expect(
      routeZookeeperPrompt('Bevel these edges by 2 mm', true, {
        modelReady: true,
        hasSelection: true,
      })
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    expect(
      routeZookeeperPrompt('Move this body 5 mm along X', true, {
        modelReady: true,
        hasSelection: true,
      })
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    for (const prompt of [
      'Move this body 5 mm along X',
      'Rotate this body 30 degrees around Z',
      'Scale this body by 1.2',
    ]) {
      expect(
        routeZookeeperPrompt(prompt, true, { modelReady: true })
      ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    }
    expect(
      routeZookeeperPrompt('Change blockHeight to 25 mm', true, {
        modelReady: true,
      })
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    expect(
      routeZookeeperPrompt('Set opacity of this body to 40%', true, {
        modelReady: true,
      })
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
    expect(
      routeZookeeperPrompt('change the opasity of this model to 40%', true, {
        modelReady: true,
      })
    ).toMatchObject({ route: 'mini', fallbackToZookeeper: true })
  })

  it('leaves ordinary, attached, and not-yet-ready prompts on Zookeeper', () => {
    expect(routeZookeeperPrompt('Round this edge by 2 mm', true)).toEqual({
      route: 'zookeeper',
    })
    expect(
      routeZookeeperPrompt('Round this edge by 2 mm', true, {
        modelReady: true,
      })
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt('Change the colour of this part to blue', true, {
        modelReady: true,
      })
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt('Bevel these edges by 2 mm', true, {
        modelReady: true,
      })
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt('change the colour of this to green', true, {
        modelReady: true,
      })
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt('Round this edge by 2 mm', true, {
        modelReady: true,
        hasAttachments: true,
      })
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt('Create a 40 mm cube', true, {
        modelReady: true,
      })
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt('How do I round this edge by 2 mm?', true, {
        modelReady: true,
      })
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt("Don't round this edge by 2 mm", true, {
        modelReady: true,
      })
    ).toEqual({ route: 'zookeeper' })
    expect(
      routeZookeeperPrompt('mini: Round this edge by 2 mm', false)
    ).toEqual({
      route: 'zookeeper',
    })
  })
})
