import { isLakeGame } from '@src/lib/playground/playTools'

const general = [
  'Each portal opens another Play project. In the parent game put the new standalone entry and its relative imports in portals/<slug>/game.ts and sibling files. Use a short lowercase slug. Call window.playground.portal(slug, returnView) at the crossing. That folder seeds the destination on first use only. The new game can have an entirely different renderer and controls. Call window.playground.ready() when drawn and window.playground.exitPortal() to return. To change an existing destination work in that project after entering it. Only parent-to-child and return trips are supported.',
  'Choose an entrance suited to this game and keep ordinary routes clear. Tell the player how to find it.',
].join(' ')

const lake = [
  'In Pinewater, default to placing portals at the treeline. Keep the clearing, spawn, build pads, house, workshop, dock and their walking paths and sightlines clear.',
  'On the original Pinewater map, try the east gap (x=11.5, z=5.2) facing west. Check the current terrain, trees and existing portals before choosing a free site.',
  'Keep the threshold and approaches clear of rocks, plants and other geometry on both sides. Limit crossings to the opening and return outside the trigger. Check the round trip and ordinary routes. Tell the player how to find the portal from spawn.',
].join(' ')

const warehouse = [
  'In Warehouse 01, read README.md and portals.json. The game already handles frames, placement, crossings and return. Leave CAD, layout.json and the renderer alone for ordinary portal requests.',
  'For a new frame add the next free lowercase key from t04 through the reported portalCapacity in portals.json, e.g. "t04": {"label":"Welding"}. For a named or current frame edit its existing key. Preserve other entries. If full, tell the player and offer to use an unlinked frame.',
  'For an EXISTING local Play project named by the player, set "project" to its exact sibling folder name and "label" to the requested gate name in portals.json. Example: "t01": {"label":"Lake","project":"Pinewater Lake"}. Omit destination. Do not create a world or inspect other projects. The host checks the link when the player confirms Open project. A personal link takes precedence.',
  'For a NEW Play world set "destination":"welding" and create portals/welding/game.ts with a visible return control in the same draft. Use an unused slug distinct from station IDs. Omit project and destination for an unlinked frame.',
].join(' ')

export function portalGuidance(files: Record<string, string>) {
  if (files['portals.json'] && files['portalNames.ts'])
    return general + '\n' + warehouse
  return isLakeGame(files) ? general + '\n' + lake : general
}
