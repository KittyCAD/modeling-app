export const portalGuidance = [
  'Each portal opens another Play project. In the parent game put the new standalone entry and its relative imports in portals/<slug>/game.ts and sibling files. Use a short lowercase slug. Call window.playground.portal(slug, returnView) at the crossing. That folder seeds the destination on first use only. The new game can have an entirely different renderer and controls. Call window.playground.ready() when drawn and window.playground.exitPortal() to return. To change an existing destination work in that project after entering it. Only parent-to-child and return trips are supported.',
  'Choose an entrance suited to this game and keep ordinary routes clear. Tell the player how to find it.',
].join(' ')

export const lakeGuidance = [
  'In Pinewater, default to placing portals at the treeline. Keep the clearing, spawn, build pads, house, workshop, dock and their walking paths and sightlines clear.',
  'On the original Pinewater map, try the east gap (x=11.5, z=5.2) facing west. Check the current terrain, trees and existing portals before choosing a free site.',
  'Keep the threshold and approaches clear of rocks, plants and other geometry on both sides. Limit crossings to the opening and return outside the trigger. Check the round trip and ordinary routes. Tell the player how to find the portal from spawn.',
].join(' ')
