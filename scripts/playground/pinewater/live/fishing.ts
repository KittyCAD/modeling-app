import * as T from 'three'

const species = [
  ['Emberfin', '#ff8054', '#ffcf65'],
  ['Glacier trout', '#45c4ed', '#b7ffef'],
  ['Plum perch', '#bb88ff', '#ffabc6'],
  ['Mint skipper', '#45d499', '#d8ff89'],
  ['King of Pinewater', '#ffbe32', '#fff294']
]
const cream = '#fff6da', mint = '#82f5be', gold = '#ffcf65', ink = '#092938'

export function mount({root,hud,camera,canvas,signal,state}: {
  root:T.Group, hud:HTMLElement, camera:T.Camera, canvas:HTMLCanvasElement,
  signal:AbortSignal, state:{ caught?:number, best?:number, book?:number, previous?:number, owned?:boolean, placed?:{x:number,y:number,z:number}, inBoat?:boolean }
}) {
  root.name = 'Pinewater fishing line'
  state.caught ??= 0
  state.best ??= 0
  state.book ??= 0
  const panel = document.createElement('canvas')
  panel.style.cssText = 'position:absolute;left:50%;transform:translateX(-50%);bottom:max(22px,5vh);max-width:94vw;height:auto;pointer-events:none;filter:drop-shadow(0 4px 5px #00182455)'
  panel.hidden = true
  panel.setAttribute('data-play-prompt', '')
  hud.append(panel)
  const c = panel.getContext('2d')!
  function resize(w:number,h:number){
    panel.width=w*2
    panel.height=h*2
    panel.style.width=w+'px'
    c.scale(2,2)
    c.textAlign='center'
    c.textBaseline='middle'
  }
  function box(x:number,y:number,w:number,h:number,r:number,color:string){
    c.fillStyle=color
    c.beginPath()
    c.roundRect(x,y,w,h,r)
    c.fill()
  }
  function label(s:string,x:number,y:number,size=15,color=cream){
    c.font='bold '+size+'px system-ui,sans-serif'
    c.fillStyle=color
    c.fillText(s,x,y)
  }
  function dot(x:number,y:number,r:number,color:string){
    c.beginPath()
    c.arc(x,y,r,0,Math.PI*2)
    c.fillStyle=color
    c.fill()
  }
  function fish(x:number,y:number,k:number,dir:number,id:number,t:number){
    const [,body,fin]=species[id]
    c.save()
    c.translate(x,y)
    c.scale(k*dir,k)
    c.rotate(.055*Math.sin(6*t))
    function shape(color:string,...points:number[]){
      c.beginPath()
      for(let i=0;i<points.length;i+=2)c.lineTo(points[i],points[i+1])
      c.closePath()
      c.fillStyle=color
      c.fill()
    }
    const tail=-31+3*Math.sin(t*14)
    shape(fin,-12,0,tail,-13,-27,0,tail,13)
    shape(fin,-15,-6,-10,-18,4,-11)
    c.scale(1,.63)
    dot(0,0,21,body)
    c.scale(1,1/.63)
    shape(fin,-2,2,-13,4,-9,10)
    for(let j=0;j<3;j++)dot(-12+j*6,-4-(j%2)*3,1.7,cream)
    dot(11,-2,5,cream)
    dot(12,-2,3,ink)
    dot(13,-3,1,'white')
    if(id===4)shape(gold,1,-14,-3,-25,4,-21,7,-29,11,-21,18,-25,15,-14)
    c.restore()
  }
  const bob = new T.Group()
  root.add(bob)
  function part(geometry:T.BufferGeometry,color:number,y:number){
    const mesh=new T.Mesh(geometry,new T.MeshBasicMaterial({color}))
    mesh.position.y=y
    bob.add(mesh)
  }
  part(new T.SphereGeometry(.13,18,12),0xfff5dc,0)
  part(new T.SphereGeometry(.132,18,6,0,Math.PI*2,0,Math.PI/2),0xff4422,0)
  part(new T.CylinderGeometry(.018,.022,.25),0xffc344,.2)
  const rings=Array.from({length:3},()=>{
    const ring=new T.Mesh(new T.RingGeometry(.96,1,48),new T.MeshBasicMaterial({
      color:0xe9fffc,transparent:true,depthWrite:false,side:T.DoubleSide}))
    ring.rotation.x=-Math.PI/2
    root.add(ring)
    return ring
  })
  const points=new T.BufferAttribute(new Float32Array(3*17),3)
  const line=new T.Line(new T.BufferGeometry().setAttribute('position',points),
    new T.LineBasicMaterial({color:0xfff5d6,transparent:true,opacity:.74}))
  line.frustumCulled=false
  root.add(line)
  const eye=camera.position
  const rack=new T.Vector3(-15.25,.11,5.04)
  if(state.placed)rack.copy(state.placed)
  const nearRod=()=> (!camera.userData.aboard || state.inBoat) && Math.hypot(eye.x-rack.x,eye.z-rack.z)<2.65
  const rod=new T.Group()
  rod.name='Fishing rod'
  root.add(rod)
  function piece(g:T.BufferGeometry,color:number,y:number,z=0){
    const m=new T.Mesh(g,new T.MeshStandardMaterial({color,roughness:.46}))
    m.position.set(0,y,z)
    rod.add(m)
    return m
  }
  const brass=0xf3b745, graphite=0x14353c
  // The portable stand travels with the rod.
  const socket=new T.Group()
  socket.position.copy(rack)
  socket.position.y=.104
  root.add(socket)
  for(const [radius,height,y,color] of [
    [.108,.022,.011,graphite],[.061,.19,.11,0x197572],
    [.066,.024,.205,brass],[.048,.003,.218,0x09151c]
  ]){
    const collar=new T.Mesh(new T.CylinderGeometry(radius,radius,height,20),
      new T.MeshStandardMaterial({color,roughness:.52}))
    collar.position.y=y
    socket.add(collar)
  }
  piece(new T.CylinderGeometry(.009,.026,1.8,12),0x197572,1.27)
  piece(new T.CylinderGeometry(.038,.034,.43,16),0xd59954,.215)
  for(const y of [.03,.38,.44,.68,1.18,1.68,2.14]){
    const r=y<.45?.04:.032-.009*y
    piece(new T.CylinderGeometry(r,r,.03,12),brass,y)
    if(y>.45)piece(new T.TorusGeometry(.027,.005,6,14),graphite,y,.044).rotation.x=Math.PI/2
  }
  piece(new T.BoxGeometry(.023,.036,.1),graphite,.32,.06)
  for(const [r,h,color] of [[.094,.07,graphite],[.075,.077,brass],[.05,.085,graphite]]){
    piece(new T.CylinderGeometry(r,r,h,24),color,.32,.133).rotation.z=Math.PI/2
  }
  const tip=new T.Vector3(), launch=new T.Vector3(), landing=new T.Vector3()
  const ray=new T.Raycaster()
  let wet=false,aboard=false
  function aim(){
    const forward=camera.getWorldDirection(new T.Vector3())
    const distance=T.MathUtils.clamp(9+forward.y*8,3.6,14)
    forward.y=0
    landing.copy(eye).addScaledVector(forward.normalize(),distance)
    landing.y=100
    ray.set(landing,new T.Vector3(0,-1,0))
    let world:T.Object3D=root
    while(world.parent)world=world.parent
    const surfaces:T.Object3D[]=[]
    world.traverse(o=>{if(o.userData.castSurface)surfaces.push(o)})
    const hit=ray.intersectObjects(surfaces,true)[0]
    wet=hit?.object.userData.castSurface==='water'
    landing.y=(hit?.point.y??0)+(wet ? .06:.13)
    aboard=!!camera.userData.aboard
  }
  function pose(t:number){
    socket.visible=!state.owned
    if(!state.owned){
      if(state.inBoat){
        const boat=camera.userData.canoeMount()
        rack.set(-.28,.125,-.48).applyQuaternion(boat.quaternion).add(boat.position)
      }
      socket.position.copy(rack)
      socket.position.y-=.001
      rod.position.copy(rack)
      rod.rotation.set(-.035,.25,.012)
      return
    }
    const swing=mode==='cast'?Math.sin(Math.PI*Math.min(1,age/.5)):0
    const lift=good ? .14*Math.sin(Math.PI*flash/.36):0
    const aspect=(camera as T.PerspectiveCamera).aspect
    rod.position.set(Math.min(.32,.25*aspect),-.47+.008*Math.sin(t*3),-.46)
      .applyQuaternion(camera.quaternion).add(eye)
    rod.quaternion.copy(camera.quaternion)
    rod.rotateY(.055)
    rod.rotateX(-1.22+swing*.34+lift)
    tip.set(0,2.14,.044).applyQuaternion(rod.quaternion).add(rod.position)
  }
  const facing=new T.Vector3()
  let focus='', hintTime=0, pickupTime=0
  function actions(dt:number){
    let hint=''
    if(camera.userData.aboard){
      hint=state.inBoat&&!state.owned?'F Pick up rod':'E Return to dock'
    }else if(nearRod()||camera.userData.canBoard){
      camera.getWorldDirection(facing)
      const alignment=(x:number,z:number)=>{
        const dx=x-eye.x,dz=z-eye.z
        return (dx*facing.x+dz*facing.z)/Math.max(.01,Math.hypot(dx,dz))
      }
      if(nearRod()&&!state.owned&&alignment(rack.x,rack.z)>.82)hint='F Pick up rod'
      else if(camera.userData.canBoard&&alignment(-16,8.35)>.76)hint='E Board canoe'
    }
    if(pickupTime>0)hint='F Put down rod   ·   Left click to cast'
    if(hint!==focus){
      focus=hint
      hintTime=hint?3:0
      if(hint){
        const w=52+hint.slice(2).length*8
        resize(w,34)
        box(0,0,w,34,15,'#10232bcc')
        key(hint[0],19,17,true)
        label(hint.slice(2),w/2+14,17,13)
      }
    }
    hintTime=Math.max(0,hintTime-dt)
    panel.hidden=hintTime===0
    panel.style.opacity=String(Math.min(1,hintTime*3))
  }
  let mode:'idle'|'cast'|'play'|'won'|'lost'|'dry'='idle'
  let age=0, hits=0, misses=0, id=0, length=0, record=false
  let lastTime=0
  let x=0,dir=1,zone=0,flash=0,good=false
  const radius=()=>56-hits*7
  const aligned=()=>Math.abs(x-zone)<=radius()
  function change(next:typeof mode){
    mode=next
    age=0
    pickupTime=hintTime=0
    panel.hidden=next==='idle'
    panel.style.opacity='1'
    if(next!=='idle')resize(410,next==='won'?70:next==='cast'||next==='play'?76:42)
    line.visible=bob.visible=next==='cast'||next==='play'
    rings.forEach(r=>r.visible=line.visible)
  }
  change('idle')
  function cast(){
    hits=misses=flash=0
    aim()
    x=38
    dir=1
    zone=207
    id=Math.random()<.12?4:Math.floor(Math.random()*4)
    if(id===state.previous) id=(id+1)%4
    change('cast')
    pose(lastTime)
    launch.copy(tip)
    tackle(lastTime)
  }
  canvas.addEventListener('keydown',e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey)return
    if(e.code!=='KeyF'||(!state.owned&&!nearRod()))return
    e.preventDefault()
    e.stopPropagation()
    if(!state.owned){
      state.owned=true
      pickupTime=3
      return
    }
    change('idle')
    flash=0
    state.owned=false
    state.inBoat=!!camera.userData.aboard
    if(!state.inBoat){
      camera.getWorldDirection(facing)
      facing.y=0
      facing.normalize()
      // Back away from the water's edge or a wall until the stand fits.
      for(const d of [1.15,.85,.55,.3,-.6,0]){
        const x=eye.x+d*facing.x,z=eye.z+d*facing.z
        const y=camera.userData.dropHeight(x,z)
        if(y===undefined && d>0)continue
        state.placed={x,y:y??0,z}
        rack.copy(state.placed)
        break
      }
    }
    pose(lastTime)
  },{signal})
  canvas.addEventListener('contextmenu',e=>{
    if(state.owned)e.preventDefault()
  },{signal})
  canvas.addEventListener('mousedown',e=>{
    if(state.owned && e.button===2){
      e.preventDefault()
      change('idle')
      flash=0
    }
  },{signal})
  canvas.addEventListener('use-held-item',e=>{
    if(!state.owned)return
    e.preventDefault()
    if(mode==='idle'||mode==='won'||mode==='lost'||mode==='dry'){cast();return}
    if(mode!=='play'||flash>0)return
    good=aligned()
    flash=.36
    if(!good){
      if(++misses===3)change('lost')
      return
    }
    if(++hits===3){
      length=Math.round(18+Math.random()*32+id*7+(misses===0?10:0))
      record=length>state.best!
      state.best=Math.max(length,state.best!)
      state.caught=state.caught!+1
      state.book=state.book!|(1<<id)
      state.previous=id
      change('won')
    }else{
      zone=x<205?297:113
      dir=Math.sign(zone-x)
    }
  },{signal})
  const soft='#c6d6d6', coral='#ff987f'
  function key(s:string,x:number,y:number,lit=false){
    box(x-11,y-11,22,22,6,lit?mint:'#ffffff26')
    label(s,x,y,13,lit?ink:cream)
  }
  function draw(t:number){
    const w=panel.width/2,h=panel.height/2
    c.clearRect(0,0,w,h)
    box(0,0,w,h,16,'#ebfff844')
    box(1,1,w-2,h-2,15,'#10232bea')
    if(mode==='cast'||mode==='play'){
      const active=mode==='play'
      const ready=active&&aligned()&&flash<=0
      const cue=!active?'Casting…':flash>0?(good?'Good pull':'Missed'):ready?'Click now':'Click in green'

      c.textAlign='left'
      label(cue,18,22,15,ready?mint:flash>0?(good?mint:coral):cream)
      c.textAlign='center'
      for(let i=0;i<3;i++){
        dot(184+i*18,22,6,i<hits?mint:'#ffffff66')
        if(i>=hits)dot(184+i*18,22,4,'#182d34')
      }
      label((3-misses)+(misses===2?' try':' tries'),252,22,13,misses?coral:soft)
      label('Right click cancels',341,22,12,soft)
      box(18,49,374,10,5,'#ffffff33')
      const r=radius()
      box(zone-r,46,2*r,16,6,ready?mint:'#51b893')
      for(const edge of [zone-r,zone+r])box(edge-1,45,2,18,1,cream)
      if(active){
        const tint=flash>0?(good?mint:coral):cream
        dot(x,54,11,ink)
        dot(x,54,8.5,tint)
        c.beginPath()
        c.arc(x,54,8.5,Math.PI,2*Math.PI)
        c.fillStyle='#f66341'
        c.fill()
        box(x-1.5,40,3,7,1.5,gold)
      }
      return
    }
    if(mode==='won'){
      fish(50,34,1.04,1,id,t)
      c.textAlign='left'
      label(species[id][0],90,22,16)
      label(state.caught+' caught   ·   Best '+state.best+' cm',90,45,13,soft)
      c.textAlign='right'
      label(length+' cm',390,22,17,gold)
      label(record?'New best':misses===0?'Perfect catch':'Landed',390,45,13,mint)
      c.textAlign='center'
      for(let j=0;j<5;j++)dot(25+j*12,60,3,state.book!&(1<<j)?species[j][1]:'#496069')
    }else{
      label(mode==='dry'?'No bite · Aim for open water':'It got away',205,21,17)
    }
  }
  function tackle(t:number){
    const p=Math.min(1,age/.78)
    const tug=good ? .36*Math.sin(Math.PI*flash/.36) : 0
    bob.position.lerpVectors(launch,landing,p)
    bob.position.y+=1.45*Math.sin(Math.PI*p)+(wet ? .035*Math.sin(t*7)-tug*.45:0)
    bob.rotation.z=.15*Math.sin(t*6)+tug
    rings.forEach((ring,i)=>{
      const f=((age+i*.5)%1.5)/1.5
      ring.position.set(bob.position.x,-.205,bob.position.z)
      ring.material.opacity=p<1||!wet?0:(1-f)*.75
      ring.scale.setScalar(.15+f*(1+tug*2))
    })
    for(let i=0;i<=16;i++){
      const a=i/16
      points.setXYZ(i,tip.x+(bob.position.x-tip.x)*a,
        tip.y+(bob.position.y+.3-tip.y)*a-.16*Math.sin(Math.PI*a),
        tip.z+(bob.position.z-tip.z)*a)
    }
    points.needsUpdate=true
  }
  return {
    tick(dt:number,t:number){
      lastTime=t
      age+=dt
      flash=Math.max(0,flash-dt)
      if(mode!=='idle' && (aboard!==!!camera.userData.aboard || eye.distanceTo(landing)>17))change('idle')
      if(mode==='cast'&&age>=.85){
        if(wet)mode='play'
        else change('dry')
      }
      if(mode==='play'&&flash<=0){
        x+=dir*Math.min(dt,.06)*(135+hits*30)
        if(x>=372||x<=38){dir=x>=372?-1:1;x=Math.max(38,Math.min(372,x))}
      }
      pose(t)
      if(line.visible)tackle(t)
      if(mode==='won'&&age>=3.5 || (mode==='lost'||mode==='dry')&&age>=2)change('idle')
      if(mode==='idle'){
        actions(dt)
        pickupTime=Math.max(0,pickupTime-dt)
      }
      else draw(t)
    },
    dispose(){panel.remove()}
  }
}
