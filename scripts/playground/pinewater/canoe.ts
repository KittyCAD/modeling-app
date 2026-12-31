import { canoeLimit, confineToLake } from './world'
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const { sin, cos, abs, PI } = Math
const { damp } = T.MathUtils
const berth = { x: -16, z: 8.35, heading: PI/2 }
export type CanoePose = { x: number, z: number, heading: number }

// Build a cedar canoe along local X. The rising gunwales, hull planks, inner
// ribs and decks use the same section so they meet all the way to the stems.
function makeBoat(){
  const boat = new T.Group()
  boat.name = 'Dockside canoe'
  const pieces:T.BufferGeometry[]=[]
  function part(g:T.BufferGeometry,c:number){
    const geo=g.index?g.toNonIndexed():g
    geo.deleteAttribute('uv')
    const color=new T.Color(c)
    const channels=[]
    for(let j=0;j<geo.attributes.position.count;j++) channels.push(color.r,color.g,color.b)
    geo.setAttribute('color',new T.Float32BufferAttribute(channels,3))
    pieces.push(geo)
  }
  function join(parent:T.Group){
    const geometry=mergeGeometries(pieces)!
    const shell=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.64}))
    shell.castShadow=shell.receiveShadow=true
    parent.add(shell)
    pieces.length=0
  }
  const vec=(x:number,y:number,z:number)=>new T.Vector3(x,y,z)
  const width=(t:number)=>.012+.546*(1-Math.pow(abs(t),1.95))
  const lip=(t:number)=>.125+.26*t**4
  function sheet(points:T.Vector3[][],color:number){
    const g=new T.BufferGeometry().setFromPoints(points.flat())
    const idx=[]
    for(let i=0;i<points.length-1;i++)for(let j=0;j<points[0].length-1;j++){
      const a=i*points[0].length+j,b=a+points[0].length
      idx.push(a,b,b+1,a,b+1,a+1)
    }
    g.setIndex(idx)
    g.computeVertexNormals()
    part(g,color)
  }
  const sections=Array.from({length:45},(_,i)=>i/22-1)
  const strip=(h:number,r:number,t:number,side:number)=>vec(2.31*t,lip(t)+h,width(t)*side*r)
  for(const side of [-1,1]){
    const lines=[
      [-.48,0,0x773119],[-.46,.45,0x923a1e],[-.4,.73,0xab3022],
      [-.32,.91,0xc43821],[-.2,.986,0xd94929],[-.092,1,0xffdf94],
      [-.073,1,0xb82618],[-.016,.99,0x943c1c]
    ]
    for(let i=0;i<lines.length-1;i++){
      const [h,w,c]=lines[i],[h1,w1]=lines[i+1]
      sheet(sections.map(t=>[strip(h,w,t,side),strip(h1,w1,t,side)]),c)
    }
    const rail=sections.map(t=>strip(0,.985,t,side))
    part(new T.TubeGeometry(new T.CatmullRomCurve3(rail),44,.033,8,false),0xf2af58)
    for(const t of [-.7,-.46,-.21,.04,.29,.54,.76]){
      const rib=lines.map(([h,w])=>strip(h+.014,Math.max(0,w-.032/width(t)),t,side))
      part(new T.TubeGeometry(new T.CatmullRomCurve3(rib),12,.016,5,false),0xe39b56)
    }
    const front=Array.from({length:6},(_,i)=>side*(.78+.044*i))
    sheet(front.map(t=>[-1,1].map(s=>strip(-.009,.984,t,s))),0xbb642e)
    part(new T.CylinderGeometry(.022,.027,.44,8).translate(side*2.31,.14,0),0xe8b66b)
  }
  // Planked bottom sits above the water plane even at the low end of the bob.
  for(let i=0;i<11;i++){
    const edges=[i,i+1].map(k=>.948*(2*k/11-1))
    sheet(sections.map(t=>edges.map(w=>strip(-.274,.012+Math.abs(w),t,w<0?-1:1))),
      i%2?0x934723:0xb15932)
  }
  for(const x of [-1.16,0,1.16]){
    const beam=width(x/2.31)*1.80
    for(const j of [-1,0,1]){
      part(new T.BoxGeometry(.088,.052,beam).translate(x+.092*j,.055,0),j===0?0xd48b4a:0xf6b868)
    }
    for(const z of [-1,1])for(const j of [-1,1]){
      part(new T.CylinderGeometry(.012,.012,.009,8).translate(x+.092*j,.081,z*(beam*.5-.055)),0x733519)
    }
  }
  // A coil of line on the bow deck.
  for(let i=0;i<4;i++) part(new T.TorusGeometry(.049+i*.013,.007,5,22)
    .rotateX(-PI/2).rotateZ(-.27).translate(-1.93,.27+i*.002,0),0xffd389)
  join(boat)

  const paddle=new T.Group()
  boat.add(paddle)
  part(new T.CylinderGeometry(.018,.023,1.14,9).translate(0,-.016,0),0xbf7134)
  part(new T.CylinderGeometry(.027,.027,.126,9).rotateZ(PI/2).translate(0,.56,0),0xf7c77a)
  const blade=[[-.5,.021],[-.63,.086],[-.84,.099],[-.872,.099],[-.95,.097],[-1.014,.07]]
  for(let i=1;i<blade.length;i++){
    sheet(blade.slice(i-1,i+1).map(([y,w])=>Array.from({length:11},(_,j)=>vec(.014*cos(j*PI/5),y,w*sin(j*PI/5)))),i===3?0xffebba:i>3?0xbd3923:0xe39f55)
  }
  join(paddle)
  return {boat,paddle}
}

export function addCanoe(scene:T.Scene){
  const {boat,paddle}=makeBoat()
  scene.add(boat)
  const p=boat.position
  let heading=berth.heading, speed=0, spin=0, stroke=0, power=0
  let aboard=false
  boat.userData.castSurface=true
  const trail=new T.InstancedMesh(new T.RingGeometry(.91,1,28),
    new T.MeshBasicMaterial({color:0xd6f5ea,transparent:true,opacity:.42,depthWrite:false,side:T.DoubleSide}),32)
  trail.frustumCulled=false
  scene.add(trail)
  const ring=new T.Object3D()
  const ripples=Array.from({length:32},()=>({x:0,z:0,age:5}))
  let index=0,interval=0
  function moveTo(save?:CanoePose){
    aboard=!!save
    const pose=save??berth
    p.set(pose.x,0,pose.z)
    heading=pose.heading
    speed=spin=power=stroke=interval=0
    for(const r of ripples)r.age=5
  }
  moveTo()
  // Keep enough room for the ends of the hull to swing, even from rest.
  function confine(){
    const dx=abs(sin(heading))*1.82+.56,dz=abs(cos(heading))*1.82+.56
    // Slide along the nearest island edge, allowing a full circuit.
    const left=-12.6-dx, right=30+dx, north=-11-dz, south=27+dz
    const edge=Math.min(p.x-left,right-p.x,p.z-north,south-p.z)
    if(edge>0){
      if(edge===p.x-left)p.x=left
      else if(edge===right-p.x)p.x=right
      else if(edge===p.z-north)p.z=north
      else p.z=south
    }
    confineToLake(p, canoeLimit)
    const west=-19.95-dx, gap=1.23+dz
    if(p.x<0&&p.x>west&&abs(p.z-6)<gap){
      if(p.x-west<gap-abs(p.z-6))p.x=west
      else p.z=6+(p.z<6?-gap:gap)
    }
  }
  function drive(dt:number,throttle:number,turn:number,fast:boolean,eye:T.Vector3){
    // Helm and camera are separate. Steering rotates both, looking only the camera.
    spin=damp(spin,turn*1.27,8,dt)
    const delta=spin*dt
    heading+=delta
    speed=damp(speed,throttle*(throttle<0?2.4:fast?5.4:3.7),throttle?2.3:1.34,dt)
    const a=p.x,b=p.z
    p.x-=sin(heading)*speed*dt
    p.z-=cos(heading)*speed*dt
    confine()
    if(Math.hypot(a-p.x,b-p.z)<abs(speed*dt)*.28)speed*=.72
    stroke+=dt*(fast?6.6:4.9)*throttle
    power=damp(power,abs(throttle),8,dt)
    eye.set(p.x+sin(heading)*1.07,.9+p.y*.62,p.z+cos(heading)*1.07)
    return delta
  }
  function tick(t:number,dt:number){
    p.y=.014*sin(t*1.52)+.006*cos(t*3.7)
    boat.rotation.set(.022*sin(1.84*t)-spin*.035,heading-PI/2,.012*cos(1.61*t),'YXZ')
    if(aboard){
      paddle.position.set(.5-.4*cos(stroke)*power,.59-.21*sin(stroke)*power,.60)
      paddle.rotation.set(-.37,.04,-.48*cos(stroke)*power-.32,'YXZ')
    }else{
      paddle.position.set(.12,.127,.08)
      paddle.rotation.set(0,.27,PI/2,'YXZ')
    }
    interval+=dt*abs(speed)
    if(interval>.39){
      interval=0
      for(const s of [-1,1]){
        const r=ripples[index++%ripples.length]
        r.age=0
        r.x=p.x+.32*sin(heading)+s*.49*cos(heading)
        r.z=p.z+.32*cos(heading)-s*.49*sin(heading)
      }
    }
    let n=0
    for(const r of ripples){
      r.age+=dt
      if(r.age>=1.45)continue
      const u=r.age/1.45
      ring.position.set(r.x,-.233,r.z)
      ring.rotation.set(-PI/2,0,heading,'YXZ')
      ring.scale.set(.045+.43*u,.085+.53*u,1).multiplyScalar(1-u**5)
      ring.updateMatrix()
      trail.setMatrixAt(n++,ring.matrix)
    }
    trail.count=n
    if(n)trail.instanceMatrix.needsUpdate=true
    trail.visible=n>0
  }
  function near(eye:T.Vector3){
    return eye.x>=-18.85&&eye.x<=-12.8&&abs(eye.z-6)<1.12
  }
  return {boat,drive,tick,near,moveTo,active:()=>aboard,save:()=>({x:p.x,z:p.z,heading})}
}
