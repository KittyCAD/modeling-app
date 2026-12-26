import {
  area,
  box,
  type Loop,
  type Profile,
} from '@src/lib/laserNesting/geometry'

function circle(x: number, y: number, r: number): Loop {
  return Array.from({ length: 96 }, (_, i) => {
    const a = (-Math.PI * 2 * i) / 96
    return [x + r * Math.cos(a), y + r * Math.sin(a)]
  })
}
function profile(label: string, loops: Loop[]): Profile {
  const { right, top } = box(loops)
  return {
    key: `example:${label}`,
    label,
    thickness: 3,
    width: right,
    height: top,
    loops,
    area: area(loops),
  }
}
export function sample() {
  return [
    profile('Angle bracket', [
      [
        [0, 0],
        [88, 0],
        [88, 24],
        [30, 24],
        [30, 68],
        [0, 68],
      ],
      circle(14, 56, 5),
      circle(14, 12, 5),
      circle(74, 12, 5),
    ]),
    profile('Flange ring', [
      circle(29, 29, 29).reverse(),
      circle(29, 29, 13),
      circle(29, 50, 2.5),
      circle(29, 8, 2.5),
      circle(8, 29, 2.5),
      circle(50, 29, 2.5),
    ]),
    profile('Link plate', [
      [
        [8, 0],
        [39, 0],
        [47, 8],
        [47, 60],
        [39, 68],
        [8, 68],
        [0, 60],
        [0, 8],
      ],
      circle(23, 53, 6),
      circle(23, 15, 6),
    ]),
  ]
}
