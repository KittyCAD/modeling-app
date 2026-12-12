export default function render(page) {
  page.title('Open-frame engine assembly')
  page.assembly('../../engine.kcl')
  page.text(
    'Fit the bearing and crankshaft in the open frame. Assemble the linkage on the bench before lowering the cylinder over the piston.'
  )

  const frame = ['crankcase.kcl', 'main-bearing.kcl', 'crankshaft.kcl']
  const linkage = ['connecting-rod.kcl', 'piston.kcl', 'wrist-pin.kcl']
  const installed = [...frame, ...linkage]
  const moving = (part, from) => ({ part, from })

  function step(title, text, parts, camera, section) {
    page.heading(title)
    page.text(text)
    page.scene({ parts, camera, section })
  }

  step(
    '1. Seat the main bearing',
    'Set the crankcase foot flat. From the open side of the frame, slide the sleeve into the rear boss along +Y, with the wide lip facing the opening. Bring the lip up to the boss face without forcing it: the nominal CAD pose overlaps that face by 0.1 mm and does not specify a press fit.',
    [frame[0], moving(frame[1], [0, -28, 0])],
    [1, -2.5, 1.2]
  )
  step(
    '2. Slide in the crankshaft',
    'Feed the long, centered journal through the bearing from the open side along +Y. Leave the web inside the frame and the short crankpin pointing toward the opening. Set the crankpin above and toward −X from the journal center to line up with the rod in the next fitting step.',
    [...frame.slice(0, 2), moving(frame[2], [0, -38, 0])],
    [1, -2.5, 1.1]
  )
  step(
    '3. Bench assembly: fit the rod into the piston',
    'Keep the grooved end of the piston up. Bring the rod’s small eye up into the open underside of the piston, leaving the large eye below and offset toward −X. Line up the small-eye bore with the piston’s cross-bore.',
    ['piston.kcl', moving('connecting-rod.kcl', [0, 0, -22])],
    [1.5, -2, 0.6]
  )
  step(
    '4. Bench assembly: insert the wrist pin',
    'While both bores are still accessible, slide the hollow wrist pin along +Y through the near piston wall, the small rod eye, and the far piston wall. Center the pin so neither end projects beyond the piston’s cylindrical outside surface.',
    ['piston.kcl', 'connecting-rod.kcl', moving('wrist-pin.kcl', [0, -26, 0])],
    [1.5, -2, 0.7]
  )
  step(
    '5. Slide the bench assembly onto the crankpin',
    'Bring the pinned piston and rod in together from the slotted side. Keep the piston above the deck and the large eye below it. Line up the large eye with the exposed crankpin, then slide the group straight along +Y so the rod passes through the deck slot and the eye slips over the pin.',
    [...frame, ...linkage.map((part) => moving(part, [0, -40, 0]))],
    [1.5, -2.5, 1.5]
  )
  step(
    '6. Lower the cylinder over the piston',
    'Hold the cylinder with its flange down and center the bore over the piston. Lower it straight along −Z without cocking it. Check that the flange rests flat on the deck.',
    [...installed, moving('cylinder.kcl', [0, 0, 32])],
    [1.6, -2.4, 1.35]
  )
  step(
    '7. Check the assembled fit in section',
    'Use the cutaway to see the piston inside the liner and the wrist pin crossing the rod’s small eye. Below the deck, check that the large eye surrounds the offset crankpin and the main journal passes through the bearing. This view confirms placement, not running clearance, pin retention, or freedom through a full revolution.',
    [...installed, 'cylinder.kcl'],
    [-1.7, -2.4, 1.05],
    { normal: [1, 0, 0], offset: 0, parts: ['cylinder.kcl', 'piston.kcl'] }
  )
}
