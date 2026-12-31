import type { Human } from '@src/lib/playground/standalone/humanoid'
import * as T from 'three'

// Author in shoulder space. Each goal specifies the wrist (millimetres),
// elbow direction, finger direction and palm normal. Solve against the
// actual skeleton so the same gestures fit either arm.
export function poseArm(h: Human, side: string, s: number, axis: T.Vector3) {
  const joint = (name: string) => h.pivots[name + side]
  const upper = joint('lowerarm').clone().sub(joint('upperarm'))
  const lower = joint('hand').clone().sub(joint('lowerarm'))
  const finger = joint('middle_01').clone().sub(joint('hand'))
  const normal = new T.Vector3().crossVectors(finger, axis).multiplyScalar(s)
  const u = upper.length(),
    l = lower.length()
  const arm = h.bones['upperarm' + side],
    fore = h.bones['lowerarm' + side],
    hand = h.bones['hand' + side]
  const basis = new T.Matrix4(),
    x = new T.Vector3(),
    y = new T.Vector3(),
    z = new T.Vector3()
  function frame(q: T.Quaternion, along: T.Vector3, toward: T.Vector3) {
    x.copy(along).normalize()
    z.crossVectors(x, toward).normalize()
    y.crossVectors(z, x)
    return q.setFromRotationMatrix(basis.makeBasis(x, y, z))
  }
  const upBind = frame(new T.Quaternion(), upper, lower).invert()
  const lowBind = frame(new T.Quaternion(), lower, upper).invert()
  const handBind = frame(new T.Quaternion(), finger, normal).invert()
  const a = new T.Quaternion(),
    b = new T.Quaternion(),
    c = new T.Quaternion(),
    q = new T.Quaternion()
  const wrist = new T.Vector3(),
    elbow = new T.Vector3(),
    out = new T.Vector3(),
    along = new T.Vector3()
  const twist = lower.normalize()
  return (
    weight: number,
    goal: number[],
    pole: number[],
    fingers: number[],
    palm: number[]
  ) => {
    wrist.fromArray(goal).multiplyScalar(0.001)
    const d = T.MathUtils.clamp(
      wrist.length(),
      Math.abs(u - l) + 0.001,
      u + l - 0.001
    )
    along.copy(wrist).normalize()
    const reach = (u * u + d * d - l * l) / (2 * d)
    elbow.fromArray(pole)
    elbow
      .addScaledVector(along, -elbow.dot(along))
      .setLength(Math.sqrt(Math.max(0, u * u - reach * reach)))
      .addScaledVector(along, reach)
    out.subVectors(wrist, elbow)
    frame(a, elbow, out).multiply(upBind)
    frame(b, out, elbow).multiply(lowBind)
    frame(c, wrist.fromArray(fingers), along.fromArray(palm)).multiply(handBind)
    // Spread pronation between the forearm and wrist, maintaining
    // the orientation of the palm without dislocating the wrist.
    q.copy(b).invert().multiply(c)
    const turn =
      2 * Math.atan2(q.x * twist.x + q.y * twist.y + q.z * twist.z, q.w)
    b.multiply(
      q.setFromAxisAngle(
        twist,
        0.67 * Math.atan2(Math.sin(turn), Math.cos(turn))
      )
    )
    arm.quaternion.slerp(a, weight)
    fore.quaternion.slerp(q.copy(a).invert().multiply(b), weight)
    hand.quaternion.slerp(q.copy(b).invert().multiply(c), weight)
  }
}
