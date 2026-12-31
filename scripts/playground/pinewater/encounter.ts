import * as T from 'three'
import {poseArm} from './rangerPoses'
import {createBluewing} from './bluewing'
const mix=T.MathUtils.lerp, step=T.MathUtils.smootherstep
const v=(x:number,y:number,z:number)=>new T.Vector3(x,y,z)
const path=(keys:number[][])=>new T.CatmullRomCurve3(keys.map(p=>v(p[0],p[1],p[2])))
// Finger contact is resolved from the animated phalanx after posing the wrist.
// Flight paths stay in character space so the encounter can play anywhere.
export function encounter(h:any) {
  const b=h.bones
  const reach=poseArm(h,'_l',1,h.pivots.index_01_l.clone().sub(h.pivots.pinky_01_l).normalize())
  const steady=poseArm(h,'_r',-1,h.pivots.index_01_r.clone().sub(h.pivots.pinky_01_r).normalize())
  const insect=createBluewing(h.root)
  const incoming=path([[1.72,1.05,.95],[1.05,1.59,.62],[.57,1.7,.46],[.32,1.43,.54],[.56,1.33,.53],[.65,1.57,.47],[.42,1.59,.5],[.32,1.47,.49]])
  const outgoing=path([[.32,1.46,.49],[.31,1.56,.54],[.51,1.71,.59],[.7,1.62,.74],[.81,1.79,.91],[.76,2.03,1.14],[.46,2.34,1.42],[.13,2.55,1.9]])
  const arrival=path([[-1.65,.71,.4],[-1.02,1.24,.69],[-.57,1.49,.61],[-.38,1.69,.42],[-.17,1.58,.52],[.23,1.37,.62],[.53,1.65,.45],[1.4,1.97,.54]])
  const perch=v(0,0,0), eye=v(0,0,0),q=new T.Quaternion(),rel=new T.Quaternion()
  const head=b.head
  const inv=new T.Matrix4()
  const turn=new T.Quaternion(), look=new T.Euler(0,0,0,'YXZ')
  const tip=b.index_03_l
  insect.root.visible=false
  return (t:number,kind:string,wingTime=t)=>{
    const dock=kind==='dock',land=kind==='land'
    insect.root.visible=land||dock
    if(!insect.root.visible)return
    const extend=step(t,.43,1.91)*(1-step(t,6.27,7.85))
    const lift=step(t,2.85,4.28)*(1-step(t,6.08,7.12))
    const release=step(t,5.41,5.91)*(1-step(t,5.91,6.57))
    const touch=step(t,2.14,2.8)*(1-step(t,5.8,6.31))
    if(land){
      const tilt=lift*.062
      steady(extend,[-26,-117,146],[-.34,-1,.48],[.24,.95,.04],[.43,.19,-1])
      b.spine_02.rotation.y+=.18*extend-.065*lift
      b.spine_03.rotation.x+=.05*extend+.023*lift
      b.spine_03.rotation.z+=.052*extend
      reach(extend,[103-23*lift,-81+149*lift+46*release,341-71*lift+20*release],[.67,-1,-.13],[-.38,.15+tilt+.28*release,.94],[.08,1,-.21])
      for(const [j,digit] of ['index','middle','ring','pinky'].entries()){
        b[digit+'_01_l'].rotateZ(extend*(j-1.5)*.055)
        b[digit+'_02_l'].rotateX(extend*.075*j)
      }
    }
    h.root.updateWorldMatrix(true,false)
    inv.copy(h.root.matrixWorld).invert()
    tip.updateWorldMatrix(true,false)
    perch.set(0,0,0).applyMatrix4(tip.matrixWorld).applyMatrix4(inv)
    perch.y+=.010
    const pos=insect.root.position
    const depart=t>=5.8
    if(dock)arrival.getPoint(step(t,.45,4.54),pos)
    else if(depart)outgoing.getPoint(step(t,5.6,8.34),pos)
    else incoming.getPoint(T.MathUtils.clamp(t/2.9,0,1),pos)
    const flutter=1-touch
    pos.y+=flutter*(.037*Math.sin(9.1*t)+.013*Math.sin(19*t))
    pos.x+=flutter*.025*Math.sin(11*t)
    if(land)pos.lerp(perch,touch)
    const direction=dock?1.36:depart?2.14:-2.1
    const heading=land?mix(direction,-2.63+(depart?Math.PI*2:0),touch):direction
    insect.root.rotation.set(.29+.19*flutter*Math.cos(12*t)-touch*.02,heading+.27*flutter*Math.sin(5.1*t),-.11+touch*.29+flutter*.37*Math.sin(6.3*t),'YXZ')
    insect.animate(wingTime,touch)
    // Keep the eyes ahead of the shoulders with a smaller counter-rotation
    // in the neck. The gaze is limited near the edges of the field.
    head.updateWorldMatrix(true,false)
    eye.set(0,.021,.077).applyMatrix4(head.matrixWorld).applyMatrix4(inv)
    head.parent.getWorldQuaternion(q)
    h.root.getWorldQuaternion(rel)
    eye.subVectors(pos,eye).applyQuaternion(q.invert().multiply(rel))
    const yaw=T.MathUtils.clamp(Math.atan2(eye.x,eye.z),-.78,.84)
    const pitch=T.MathUtils.clamp(-Math.atan2(eye.y,Math.hypot(eye.x,eye.z)),-.34,.47)
    const interest=dock?step(t,.68,1.67):step(t,0,.82)*(1-step(t,7.36,8.22))
    look.set(pitch*.52,yaw*.71,-.076*Math.sin(t*1.7)-.058*lift)
    head.quaternion.slerp(turn.setFromEuler(look),interest)
    const delight=step(t,2.4,3.25)*(1-step(t,5.47,6.38))
    if(interest>0)h.smileAt(.71+.26*delight+.14*release,.68*delight,interest)
    if(h.eyes){
      h.eyes.offset.x-=.088*yaw*interest
      h.eyes.offset.y+=.123*pitch*interest
    }
  }
}
