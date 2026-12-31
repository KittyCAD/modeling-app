import type { Human } from '@src/lib/playground/standalone/humanoid'
import { poseArm } from '@src/lib/playground/standalone/ranger/rangerPoses'
import * as T from 'three'
import { mount, tau } from '@src/lib/playground/standalone/ranger/rangerShape'

// Each clip starts and ends at its gesture's resting pose.
function clip(step: number, ...keys: [sweep: number, curlRadians: number][]) {
  return { step, keys: [[0, 0], ...keys, [0, 0]] }
}

const idleWag = clip(0.4, [-1, 0.08], [1, 0.16], [-0.82, 0.04], [0.47, 0.09])
const tailClips = new Map([
  ['idle', idleWag],
  ['wave', clip(0.45, [1, 0.1], [-1.12, 0.19], [0.95, 0.08], [-0.68, 0.14])],
  ['salute', clip(0.32, [0.38, 0.15], [-0.9, 0.38], [0.35, 0.15])],
  ['present', clip(0.47, [-0.85, 0.08], [0.26, 0.21])],
  ['scout', clip(0.29, [0, 0], [0, 0], [0.15, 0.38], [-0.1, -0.13])],
])

function tail(h: Human) {
  const group = mount(h, 'pelvis')
  const n = 64,
    m = 12
  const geo = new T.BufferGeometry()
  const base = (n + 1) * m,
    tufts = 84
  const positions = new T.BufferAttribute(
    new Float32Array((base + 3 * tufts) * 3),
    3
  )
  const colors = [],
    index = []
  for (let i = 0; i <= n; i++)
    for (let j = 0; j < m; j++) {
      const a = i * m + j,
        b = i * m + ((j + 1) % m)
      if (i < n) index.push(a, b, a + m, b, b + m, a + m)
      const stripe = Math.sin(
        i * 0.66 + 0.48 * Math.sin((tau * j) / m) + 0.24 * Math.cos(j * 17 + i)
      )
      const c = new T.Color(
        i > 56 || (stripe > 0.52 && i > 9)
          ? 0x563323
          : stripe > 0.15
            ? 0xaf6a32
            : 0xd79851
      )
      c.multiplyScalar(1 + 0.16 * Math.sin(j * 13 + i * 0.47))
      colors.push(c.r, c.g, c.b)
    }
  for (let k = 0; k < tufts; k++) {
    const a = base + k * 3
    index.push(a, a + 1, a + 2)
    const c = new T.Color(k % 5 === 0 ? 0x805139 : k % 2 ? 0x69432e : 0x563323)
    for (const l of [0.75, 0.83, 1.3]) colors.push(c.r * l, c.g * l, c.b * l)
  }
  geo.setAttribute('position', positions)
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setIndex(index)
  const mesh = new T.Mesh(
    geo,
    new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide })
  )
  mesh.name = 'Tail'
  mesh.frustumCulled = false
  mesh.castShadow = true
  group.add(mesh)
  const path = new T.CatmullRomCurve3(
    Array.from({ length: 8 }, () => new T.Vector3())
  )
  const u = new T.Vector3(),
    v = new T.Vector3(),
    p = new T.Vector3(),
    dir = new T.Vector3()

  // Yaw and elevation along the tail. Blend angles, keeping each link its
  // anatomical length even when the tip sweeps entirely across the body.
  const resting = [
    15, -13, 27, -52, 50, -76, 65, -64, 91, -39, 122, 12, 154, 57,
  ]
  const greeting = [15, -10, 29, -44, 54, -63, 73, -39, 89, 0, 108, 50, 125, 98]
  const invitation = [
    9, -8, -15, -35, -53, -38, -81, -7, -87, 42, -73, 82, -60, 124,
  ]
  const watching = [19, -10, 30, -29, 43, -23, 56, 2, 52, 22, 65, 14, 87, -35]
  const running = [0, -8, 2, -24, 2, -29, 2, -18, 2, 8, 0, 22, 0, 7]
  const working = [22, -12, 31, -48, 42, -60, 53, -29, 64, 17, 89, 77, 92, 148]
  const length = [137, 158, 158, 147, 140, 128, 126]
  const angles = resting.slice()
  const sway = length.map(() => 0)
  const lift = length.map(() => 0)
  const leverage = [0, 0.19, 0.29, 0.29, 0.22, 0.22, 0.25]
  const tipDelay = 0.27
  let current: typeof idleWag | undefined = idleWag
  let elapsed = -1.4
  let idleBeat = 0
  let restSide = 1
  let turn = 1
  return (
    dt: number,
    next: typeof current,
    cycle: number,
    gait: number,
    work: number,
    hello: number,
    offer: number,
    scout: number
  ) => {
    const a = path.points
    a[0].set(0, 924, -59)
    const idle = 1 - gait - work - hello - offer - scout
    if (next !== current) {
      current = next
      elapsed = current === idleWag ? -4 : 0
    }
    elapsed += dt
    // Alternate a short wag with a change of resting side, leaving a quiet
    // interval after each. Keep the chosen side when a gesture interrupts.
    if (current === idleWag) {
      const switchSides = idleBeat % 2 === 1
      const duration = switchSides
        ? 0
        : idleWag.step * (idleWag.keys.length - 1) + tipDelay
      if (elapsed >= duration) {
        if (switchSides) restSide *= -1
        idleBeat++
        elapsed -= 9 + 1.5 * Math.sin(idleBeat * 2.4)
      }
    }
    turn = T.MathUtils.clamp(turn + restSide * dt * 1.25, -1, 1)
    const facing = 2 * T.MathUtils.smoothstep(turn, -1, 1) - 1
    // Present and Scout follow a particular hand. Greetings can use either side.
    const sweepSign =
      current === tailClips.get('present') || current === tailClips.get('scout')
        ? 1
        : facing
    for (let i = 0; i < 7; i++) {
      const f = i / 6
      const angle = (k: number) => {
        const target =
          (resting[k] * idle + greeting[k] * hello) *
            (k % 2 === 0 ? facing : 1) +
          invitation[k] * offer +
          watching[k] * scout +
          running[k] * gait +
          working[k] * work
        angles[k] = T.MathUtils.damp(angles[k], target, 6.8 - 3.5 * f, dt)
        return T.MathUtils.degToRad(angles[k])
      }
      // The base leads the tip. Ease out interrupted beats without snapping
      // the tail back to centre when a new gesture or a step takes over.
      const time = elapsed - tipDelay * f
      let side = 0,
        curl = 0
      if (current && time > 0) {
        const frame = time / current.step
        const j = Math.floor(frame)
        if (j + 1 < current.keys.length) {
          const blend = T.MathUtils.smoothstep(frame - j, 0, 1)
          const from = current.keys[j],
            to = current.keys[j + 1]
          side = T.MathUtils.lerp(from[0], to[0], blend)
          curl = T.MathUtils.lerp(from[1], to[1], blend)
        }
      }
      sway[i] = T.MathUtils.damp(sway[i], side * sweepSign, 18, dt)
      lift[i] = T.MathUtils.damp(lift[i], curl, 18, dt)
      const wag =
        leverage[i] * sway[i] - f * gait * 0.095 * Math.sin(tau * cycle - 2 * f)
      const yaw = angle(2 * i)
      const pitch = angle(2 * i + 1) + lift[i] * f ** 3
      const r = Math.cos(pitch)
      a[i + 1]
        .set(r * Math.sin(yaw) + wag, Math.sin(pitch), -r * Math.cos(yaw))
        .setLength(length[i])
        .add(a[i])
    }
    u.set(1, 0, 0)
    for (let i = 0; i <= n; i++) {
      const angle = (Math.max(0, i - 60) * Math.PI) / 8
      const f = i < 60 ? i / 62 : (60 + 2 * Math.sin(angle)) / 62
      path.getPoint(f, p)
      path.getTangent(f, dir)
      v.crossVectors(dir, u).normalize()
      u.crossVectors(v, dir).normalize()
      const r =
        (30 - 10 * f + 6 * Math.exp(-(((f - 0.96) / 0.11) ** 2))) *
        Math.cos(angle)
      if (i >= 56 && i <= 62)
        for (let j = 0; j < 12; j++) {
          const k = (i - 56) * 12 + j,
            a = (tau * j) / 12 + i * 2.34
          for (let q = 0; q < 3; q++) {
            const theta =
              a + (q === 2 ? 0.07 * Math.sin(k) : q === 0 ? -0.17 : 0.17)
            const w = q === 2 ? r + 1.7 + 1.2 * Math.sin(7 * k) : r - 1.5
            const x = w * Math.cos(theta),
              y = w * Math.sin(theta),
              d = q === 2 ? 8 + 2 * Math.cos(13 * k) : -2
            positions.setXYZ(
              base + 3 * k + q,
              p.x + x * u.x + y * v.x + d * dir.x,
              p.y + x * u.y + y * v.y + d * dir.y,
              p.z + x * u.z + y * v.z + d * dir.z
            )
          }
        }
      for (let j = 0; j < m; j++) {
        const x = r * Math.cos((tau * j) / m),
          y = r * Math.sin((tau * j) / m)
        positions.setXYZ(
          i * m + j,
          p.x + x * u.x + y * v.x,
          p.y + x * u.y + y * v.y,
          p.z + x * u.z + y * v.z
        )
      }
    }
    positions.needsUpdate = true
    geo.computeVertexNormals()
  }
}

export function motion(h: Human) {
  const b = h.bones,
    swayTail = tail(h)
  let hello = 0,
    offer = 0,
    scout = 0,
    salute = 0
  let gait = 0,
    work = 0,
    cycle = 0,
    run = 0
  const frame = new T.Euler(0, 0, 0, 'YXZ'),
    fore = new T.Quaternion()
  const hands = [-1, 1].map((s) => {
    const side = s > 0 ? '_l' : '_r'
    // Across the knuckles, from little finger to index in bind space.
    const axis = h.pivots['index_01' + side]
      .clone()
      .sub(h.pivots['pinky_01' + side])
      .normalize()
    const forward = h.pivots['middle_01' + side]
      .clone()
      .sub(h.pivots['hand' + side])
      .normalize()
    const digits = ['index', 'middle', 'ring', 'pinky'].map((f, i) => {
      const [base, mid, tip] = [1, 2, 3].map((j) => b[f + '_0' + j + side])
      const together = new T.Quaternion().setFromUnitVectors(
        h.pivots[tip.name].clone().sub(h.pivots[base.name]).normalize(),
        forward
          .clone()
          .addScaledVector(axis, (i - 1.5) * 0.085)
          .normalize()
      )
      return { base, mid, tip, together }
    })
    return { s, side, axis, digits, reachTo: poseArm(h, side, s, axis) }
  })
  for (const s of [-1, 1])
    b[s > 0 ? 'clavicle_l' : 'clavicle_r'].position.x -= s * 0.009
  const pelvis = b.pelvis.position.clone()
  const inv = new T.Quaternion()
  return (
    t: number,
    dt: number,
    distance: number,
    busy: boolean,
    pitch: number,
    gesture = 'idle'
  ) => {
    const moving = distance > 0.0001
    gait = T.MathUtils.damp(gait, moving ? 1 : 0, 14, dt)
    run = T.MathUtils.damp(
      run,
      T.MathUtils.smoothstep(distance / Math.max(0.001, dt), 1.6, 4.5),
      14,
      dt
    )
    work = T.MathUtils.damp(work, busy ? 1 : 0, 7, dt)
    cycle = (cycle + distance / 2.47) % 1
    const wave = Math.sin(cycle * tau),
      breath = Math.sin(2.25 * t)
    const idle = (1 - gait) * (1 - work)
    hello = T.MathUtils.damp(hello, gesture === 'wave' ? 1 : 0, 7, dt)
    offer = T.MathUtils.damp(offer, gesture === 'present' ? 1 : 0, 7, dt)
    scout = T.MathUtils.damp(scout, gesture === 'scout' ? 1 : 0, 7, dt)
    salute = T.MathUtils.clamp(
      salute + dt * (gesture === 'salute' ? 2.2 : -1.9),
      0,
      1
    )
    const pose = idle * T.MathUtils.smoothstep(salute, 0, 1)
    const free = idle - pose
    const hi = free * hello,
      show = free * offer,
      scan = free * scout
    const bounce = hi * (0.5 + 0.5 * Math.sin(t * 6.4 - 0.5))
    const search = Math.sin(1.16 * t) * scan
    const settle = Math.sin(0.83 * t)
    const shift =
      (0.036 + 0.009 * settle) * idle +
      0.028 * pose +
      0.023 * hi -
      0.093 * show -
      0.055 * scan +
      0.023 * wave * gait
    const pump = Math.cos(tau * cycle + 0.32)
    const lean = run * (0.166 + 0.012 * Math.sin(2 * tau * cycle))
    const cant = (shift - 0.023 * wave * gait) * 0.69
    const drop =
      0.012 -
      0.0065 * idle +
      0.006 * scan +
      0.001 * hi +
      0.001 * show -
      0.009 * bounce +
      gait * (0.05 - 0.019 * Math.cos(2 * tau * (cycle - 0.12)))
    b.pelvis.position.copy(pelvis)
    b.pelvis.position.x += shift
    b.pelvis.position.y -= drop
    b.pelvis.rotation.z = cant
    b.spine_01.rotation.z = -cant
    b.spine_01.rotation.x = 0.035 * gait + 0.14 * work + 0.043 * scan
    b.spine_02.rotation.set(
      lean,
      -0.083 * idle + 0.13 * hi + 0.25 * show + 0.16 * scan,
      -shift * 1.61
    )
    b.spine_03.rotation.set(
      0.019 * breath + 0.073 * work,
      (0.065 * gait + 0.069 * run) * pump + 0.05 * show,
      0.006 + 0.033 * idle - 0.045 * show - 0.065 * scan + 0.16 * pose
    )
    b.neck_01.rotation.set(
      0.12 * work - 0.012 * breath - lean,
      0.079 * idle - 0.09 * run * pump - 0.075 * hi - 0.12 * show + 0.12 * scan,
      0.08 * pose
    )
    b.head.rotation.set(
      pitch * (idle - 0.78 * scan - pose) +
        0.13 * work +
        0.016 * breath +
        0.018 * idle -
        0.1 * scan -
        0.038 * bounce,
      0.044 * Math.sin(t * 1.52) - 0.08 * hi - 0.077 * show + 0.095 * search,
      -0.054 +
        0.045 * Math.sin(1.3 * t) +
        0.189 * hi +
        0.034 * bounce +
        0.025 * show +
        0.062 * scan +
        0.21 * pose
    )
    for (const { s, side, axis, digits, reachTo } of hands) {
      const phase = (cycle + (s < 0 ? 0.5 : 0)) % 1
      const swing = Math.max(0, (phase - 0.24) / 0.76)
      const step =
        phase < 0.24
          ? 0.2964 - phase * 2.47
          : -0.2964 * Math.cos(Math.PI * swing)
      const lift = 0.19 * Math.sin(Math.PI * swing) ** 2
      const thigh = b['thigh' + side],
        calf = b['calf' + side],
        foot = b['foot' + side]
      // Solve the two leg segments to a moving ankle. Cancel their
      // combined orientation at the sole throughout the contact interval.
      const ax = s * (0.12 - 0.012 * gait) - shift,
        ay = 0.8091 - drop - lift * gait
      const dx = ax * Math.cos(cant) - ay * Math.sin(cant) - s * 0.101
      const dy = ay * Math.cos(cant) + ax * Math.sin(cant) - 0.0118
      const dz = 0.0133 + gait * step + s * 0.052 * (1 - gait)
      const angle =
        Math.atan2(dx, dy) - Math.asin((s * 0.0746) / Math.hypot(dx, dy))
      const down = Math.sqrt(Math.max(0.01, dx * dx + dy * dy - 0.0746 ** 2))
      const a = 0.39533,
        c = 0.40375
      const knee = Math.acos(
        T.MathUtils.clamp(
          (down * down + dz * dz - a * a - c * c) / (2 * a * c),
          -1,
          1
        )
      )
      const hip =
        Math.atan2(dz, down) +
        Math.atan2(c * Math.sin(knee), a + c * Math.cos(knee))
      thigh.rotation.set(0.082 - hip, 0, angle, 'ZXY')
      calf.rotation.x = knee - 0.129
      inv
        .copy(b.pelvis.quaternion)
        .multiply(thigh.quaternion)
        .multiply(calf.quaternion)
        .invert()
      foot.quaternion.copy(inv)
      foot.rotateY(s * (0.07 + idle * (0.078 - s * 0.044)))
      foot.rotateX(
        0.31 * gait * Math.sin(tau * swing) * Math.sin(Math.PI * swing)
      )
      const reach = Math.sin(6 * t + s * 1.4)
      const arm = b['upperarm' + side],
        lower = b['lowerarm' + side]
      const back = s * pump,
        front = (1 - back) * 0.5
      const rest = idle * (s * 0.039 + 0.027 * Math.sin(1.17 * t + s))
      const drive =
        0.12 +
        rest +
        0.32 * gait * back +
        run * (0.28 * back + 0.05) -
        work * (0.72 + 0.16 * reach)
      const flex =
        0.49 +
        0.17 * s * idle +
        0.14 * gait +
        run * (0.93 + 0.23 * front - 0.08 * s * wave) +
        work * (0.43 - 0.17 * reach)
      // Set both segments in chest space. The A-pose is 42 degrees
      // out from vertical and the forearm already bends forward by 40.
      const yaw = -s * (0.04 * run + 0.19 * work)
      arm.rotation.set(
        drive,
        yaw,
        -s *
          (0.5 +
            0.01 * s * idle -
            0.082 * gait +
            0.055 * gait * front +
            0.075 * work),
        'YXZ'
      )
      fore.setFromEuler(
        frame.set(
          drive + 0.695 - flex,
          yaw - s * 0.17 * run * front,
          -s *
            (0.42 +
              0.062 * idle +
              0.045 * run +
              0.2 * run * front +
              0.22 * work)
        )
      )
      lower.quaternion.copy(arm.quaternion).invert().multiply(fore)
      b['hand' + side].rotation.set(
        0.264 + 0.035 * s * idle - 0.1 * run,
        s * 0.025,
        s * (0.135 - 0.06 * run)
      )

      if (s < 0) {
        const swing = Math.sin(6.4 * t)
        if (hi > 0.0001)
          reachTo(
            hi,
            [-271 + 26 * swing, 91 + 11 * breath, 166],
            [-1, -1.6, -0.19],
            [0.4 * Math.sin(6.4 * t - 0.57), 1, 0.18],
            [0.06, -0.16, 1]
          )
        if (scan > 0.0001)
          reachTo(
            scan,
            [-80, 199, 215],
            [-1, -0.5, 0.06],
            [0.89, 0.46, 0.35],
            [0.37, -0.65, -0.67]
          )
        if (show > 0.0001)
          reachTo(
            show,
            [-27, -111, 144],
            [-0.34, -1, 0.48],
            [0.24, 0.95, 0.04],
            [0.43, -0.19, -1]
          )
      } else {
        if (hi + scan > 0.0001)
          reachTo(
            hi + scan,
            [79, -299, 70],
            [1, -0.15, -0.47],
            [-0.59, -0.41, 0.7],
            [-0.69, 0.18, -0.72]
          )
        if (show > 0.0001)
          reachTo(
            show,
            [310, -155 + 18 * breath, 233],
            [0.27, -1, -0.44],
            [0.8, 0.14 + 0.1 * breath, 0.48],
            [-0.1, 1, 0.18]
          )
      }
      if (pose > 0.0001) {
        // Fold the elbows on the way up and down, keeping the hands
        // forward of the shoulders as they approach the brim.
        reachTo(
          4 * pose * (1 - pose),
          [s * 98, 5, 296],
          [s, -1, 0],
          [-0.32 * s, 1, 0.05],
          [-s, 0, -0.5]
        )
        if (s < 0)
          reachTo(
            pose,
            [-36, 194, 260],
            [-1, -0.53, 0.2],
            [0.58, 0.82, -0.04],
            [0, 0, -1]
          )
        else
          reachTo(
            pose,
            [9, 365, 230],
            [1, 0.5, -0.32],
            [-1, 0.19, -0.08],
            [0, -1, -0.52]
          )
      }
      const grip =
        0.56 * run +
        0.17 * work +
        idle * (0.041 + 0.036 * s + 0.018 * breath) +
        (s < 0 ? 0.26 * show - 0.071 * hi : -0.065 * show)
      digits.forEach(({ base, mid, tip, together }, i) => {
        const curl = (0.075 + 0.035 * i + grip) * (1 - 0.84 * pose)
        base.quaternion.setFromAxisAngle(axis, -s * curl * 0.65)
        base.quaternion.slerp(together, pose)
        mid.quaternion.setFromAxisAngle(axis, -s * curl)
        tip.quaternion.setFromAxisAngle(axis, -s * curl * 0.38)
      })
      b['thumb_01' + side].rotation.set(
        0.24 - 0.37 * grip,
        s * (0.46 - 0.43 * grip - (s < 0 ? 0.45 * hi + 0.22 * scan : 0)),
        0
      )
      b['thumb_02' + side].rotation.set(0.11, s * 0.14, 0)
      b['thumb_03' + side].rotation.set(0.06, s * 0.09, 0)
    }
    swayTail(
      dt,
      busy || moving ? undefined : tailClips.get(gesture),
      cycle,
      gait,
      work * (1 - gait),
      hi + pose,
      show,
      scan
    )
    return { work, salute: pose }
  }
}
