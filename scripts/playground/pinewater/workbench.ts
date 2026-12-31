import type * as T from 'three'
import {
  loadPlans,
  maxToys,
  paints,
  parseRequest,
  type Plan,
} from './requests'
import { makeToy, toyNames } from './toys'
import type { PlaygroundWorld } from './bridge'
import { pads } from './world'

type Toy = ReturnType<typeof makeToy> & Plan
export type Activity = {
  items: string[]
  selected: number
  message: string
  playing: boolean
  saving: boolean
}
export const initialActivity: Activity = {
  items: [],
  selected: -1,
  message: '',
  playing: false,
  saving: true,
}
export type Bench = PlaygroundWorld & {
  choose: (i: number) => void
  play: (power: number) => Promise<string>
  tick: (dt: number) => void
  pick: (ray: T.Raycaster) => boolean
  close: () => void
  destination: () => T.Vector3 | undefined
  following: () => boolean
  setFollowing: (enabled: boolean) => void
  working: () => boolean
}

export function workbench(
  scene: T.Scene,
  key: string,
  notify: (state: Activity) => void,
  focus: (position: T.Vector3) => void,
  location: () => string
): Bench {
  const toys: Toy[] = []
  let selected = -1
  let following = true
  let building = 0
  let buildingToy: Toy | undefined
  let saving = true
  let message = ''
  let testing: ((result: string) => void) | undefined
  let results: { player?: string; zookeeper?: string } = {}
  let pendingLaunch: (() => void) | undefined
  let disposed = false
  function update(reply: string) {
    message = reply
    notify({
      items: toys.map((toy) => toyNames[toy.kind]),
      selected,
      message,
      playing: !!testing,
      saving,
    })
    return reply
  }
  function save() {
    try {
      localStorage.setItem(
        key,
        JSON.stringify(toys.map(({ kind, paint }) => ({ kind, paint })))
      )
      saving = true
    } catch {
      saving = false
    }
  }
  function add(plan: Plan) {
    const toy = { ...makeToy(plan.kind, paints[plan.paint]), ...plan }
    const [x, z] = pads[toys.length]
    toy.group.position.set(x, 0.025, z)
    toys.push(toy)
    scene.add(toy.group)
    selected = toys.length - 1
    results = {}
    return toy
  }
  function removeLast() {
    const toy = toys.pop()
    if (!toy) return
    if (buildingToy === toy) {
      buildingToy = undefined
      building = 0
    }
    scene.remove(toy.group)
    toy.dispose()
    selected = toys.length - 1
    results = {}
  }
  for (const plan of loadPlans(key)) add(plan)
  update('')

  function choose(index: number) {
    if (testing || !toys[index]) return
    if (selected !== index) results = {}
    selected = index
    focus(toys[index].group.position)
    update('Ready when you are. I can go first, or you can try a launch.')
  }
  function play(power: number, player: 'player' | 'zookeeper') {
    if (testing) return Promise.resolve('A test is already running.')
    const toy = toys[selected]
    if (!toy) return Promise.resolve(update('There’s nothing to playtest yet.'))
    focus(toy.group.position)
    const percent = Math.round(power * 100) + '%'
    return new Promise<string>((resolve) => {
      testing = resolve
      update(
        player === 'player'
          ? 'Your turn at ' + percent + '. Watching the result.'
          : 'My turn. I’ll try ' + percent + ' power.'
      )
      pendingLaunch = () =>
        toy.test((result) => {
          results[player] = percent + '  /  ' + result
          testing = undefined
          const report = [
            results.zookeeper && 'Zookeeper  /  ' + results.zookeeper,
            results.player && 'You  /  ' + results.player,
          ]
            .filter(Boolean)
            .join('\n')
          resolve(update(report))
        }, power)
    })
  }
  const execute = async (request: string) => {
    if (disposed) return 'The playground closed.'
    if (testing) return 'A test is running. Try again in a moment.'
    const command = parseRequest(request)
    switch (command.action) {
      case 'build': {
        if (toys.length === maxToys)
          return update(
            'All eight spots are full. Undo the last build to free one.'
          )
        const toy = add(command.plan)
        buildingToy?.group.scale.setScalar(1)
        buildingToy = toy
        building = 0.65
        toy.group.scale.setScalar(0.01)
        save()
        focus(toy.group.position)
        if (command.test) return play(command.power, 'zookeeper')
        return update(
          'Built a ' +
            toyNames[toy.kind].toLowerCase() +
            '. Shall I test it, or do you want the first turn?'
        )
      }
      case 'test': {
        if (command.kind) {
          const index = toys.findLastIndex((t) => t.kind === command.kind)
          if (index < 0)
            return update(
              'There’s no ' +
                toyNames[command.kind].toLowerCase() +
                ' here yet.'
            )
          if (selected !== index) results = {}
          selected = index
        }
        return play(command.power, 'zookeeper')
      }
      case 'stay':
      case 'follow': {
        following = command.action === 'follow'
        return update(following ? 'Right behind you.' : 'I’ll wait here.')
      }
      case 'undo': {
        if (!toys.length) return update('Nothing left to undo.')
        removeLast()
        save()
        if (toys[selected]) focus(toys[selected].group.position)
        return update('Removed the last build.')
      }
      case 'help':
        return update(
          'I didn’t recognize that local command. Check Controls or connect Codex for free-form chat.'
        )
    }
  }
  return {
    execute,
    inspect: () => ({
      location: location(),
      following,
      objects: toys.map((t) => ({ kind: t.kind, color: t.paint })),
      selected: toys[selected]?.kind,
      results,
      testing: !!testing,
      availableSpots: maxToys - toys.length,
    }),
    destination: () => toys[selected]?.group.position,
    following: () => following,
    setFollowing: (enabled) => { following = enabled },
    working: () => !!testing || building > 0,
    choose,
    play: (power) => play(power, 'player'),
    pick(ray) {
      const index = toys.findIndex(
        (t) => ray.intersectObject(t.group, true).length > 0
      )
      if (index < 0) return false
      choose(index)
      return true
    },
    tick(dt) {
      if (building > 0) {
        building = Math.max(0, building - dt)
        const t = 1 - building / 0.65
        buildingToy?.group.scale.setScalar(
          1 - (1 - t) ** 3 + Math.sin(t * Math.PI) * 0.09
        )
        if (building === 0) buildingToy = undefined
      }
      if (building === 0 && pendingLaunch) {
        pendingLaunch()
        pendingLaunch = undefined
      }
      toys[selected]?.tick(dt)
    },
    close() {
      disposed = true
      pendingLaunch = undefined
      testing?.('Playtest stopped because the playground closed.')
      testing = undefined
      while (toys.length) removeLast()
    },
  }
}
