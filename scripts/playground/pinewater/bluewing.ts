import * as T from 'three'

// Local axes +Z forward, +Y dorsal. Build in mm, hinge around the thorax.
type Point = [number,number]
const TAU=Math.PI*2
function membrane(fore:boolean) {
  const shape=new T.Shape()
  const fan:Point[]=fore ?
    [[73,-42],[81,-35],[77,-26],[72,-18],[67,-10],[60,-4],[54,2],[46,7],[37,11]] :
    [[62,-1],[64,9],[60,20],[54,29],[47,37],[39,43],[29,48],[19,46],[12,41],[7,33]]
  shape.moveTo(0,0)
  if(fore)shape.bezierCurveTo(13,-24,55,-49,73,-42)
  else shape.bezierCurveTo(24,-12,57,-17,62,-1)
  for(let i=1;i<fan.length;i++){
    const [x,y]=fan[i-1], [u,v]=fan[i]
    // Projecting wing tips separated by small scallops.
    shape.quadraticCurveTo((x+u)/2+(i===1?4.1:-.94),(y+v)/2-(i===1?3:.8),u,v)
  }
  if(fore)shape.bezierCurveTo(23,17,11,8,0,0)
  else shape.bezierCurveTo(1,22,-1,8,0,0)

  const canvas=document.createElement('canvas')
  canvas.width=880; canvas.height=1000
  const c=canvas.getContext('2d')!
  c.setTransform(10,0,0,10,26,500)
  c.fillStyle='#0c101e';c.fillRect(-3,-50,89,100)
  const area=shape.getPoints(10)
  function contour(s:number){
    c.beginPath()
    for(const {x,y} of area)c.lineTo(x*s,y*s)
    c.closePath()
  }
  function oval(x:number,y:number,a:number,b:number,r:number,col:string){
    c.beginPath();c.ellipse(x,y,a,b,r,0,TAU);c.fillStyle=col;c.fill()
  }
  const grad=c.createRadialGradient(9,0,3,9,0,fore?68:56)
  for(const [point,color] of [
    [0,'#0a2245'],[.24,'#145de2'],[.44,'#0ab9f4'],
    [.65,'#00eefa'],[.82,'#0392f8'],[1,'#2034a1']
  ] as const)grad.addColorStop(point,color)
  c.save()
  contour(fore?.865:.887)
  c.clip()
  c.fillStyle=grad;c.fillRect(-3,-50,89,100)
  let seed=fore?87:131
  const rand=()=> (seed=seed*16807%2147483647)/2147483647
  for(let i=0;i<5700;i++){
    const x=rand()*80,y=rand()*100-50
    oval(x,y,.12+.62*rand(),.035+rand()*.09,Math.atan2(y,x),i%2?'#dfffff55':'#230a8060')
  }
  c.restore()
  // The veins fan out from a closed discoidal cell.
  const hinge:Point=fore?[33,-15]:[23,12]
  for(let i=0;i<fan.length;i++){
    const [x,y]=fan[i], [u,v]=fan[Math.max(0,i-1)]
    const a=Math.atan2(y,x)
    const midX=(x+u)*.5,midY=(y+v)*.5
    let base:Point=fore?[15,-3]:[10,3]
    if(i<4)base=hinge
    if(i>6)base=[4,0]
    const vein=(weight:number,col:string)=>{
      c.strokeStyle=col;c.lineWidth=weight;c.beginPath()
      c.moveTo(...base);c.quadraticCurveTo(midX*.7,midY*.62+(fore?-3:2),midX,midY);c.stroke()
    }
    vein(1.8,'#06094930');vein(.68,'#0a2455b3')
    if(i>0){
      oval(x*.927,y*.927,2.6,1.12,a,fore&&i<=3?'#f1ebc8':'#347cdf')
      oval(x*.964,y*.964,.75,.5,a,'#c8e7ff')
      oval(x*.8,y*.8,3.5,1.33,a,'#a0f6ff64')
    }
  }
  c.beginPath();c.moveTo(0,0);c.lineTo(...hinge)
  c.quadraticCurveTo(hinge[0]*.8,hinge[1]*.35,3,0)
  c.lineWidth=.6;c.strokeStyle='#093258b0';c.stroke()
  if(fore){
    oval(62,-37.8,3.8,1.6,-.13,'#fff6df')
    oval(68.1,-36.9,1.3,1.1,-.1,'#fff6df')
    oval(73.6,-33.7,2.4,1.6,.12,'#fff6df')
    oval(62.5,-32.4,2.3,.9,-.3,'#cceeff')
    oval(43,-30,6.8,.8,-.45,'#95fff7')
  }
  contour(.99);c.lineWidth=.52;c.strokeStyle='#bde6ec91';c.stroke()

  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  const g=new T.ShapeGeometry(shape,12)
  const {position:p,uv}=g.attributes
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i)
    uv.setXY(i,(26+x*10)/880,.5-y/100)
    p.setXYZ(i,x,.0005*x*x-y*.012,-y)
  }
  g.computeVertexNormals()
  const mat=new T.MeshBasicMaterial({map,side:T.DoubleSide,toneMapped:false})
  return {g,mat}
}

export function createBluewing(parent:T.Object3D){
  const root=new T.Group()
  root.name='Bluewing'
  parent.add(root)
  const thorax=new T.Group()
  thorax.scale.setScalar(.001)
  thorax.position.y=.0096
  root.add(thorax)
  const fore=membrane(true),hind=membrane(false)
  const flaps:T.Mesh[]=[],tails:T.Mesh[]=[],legs:T.Group[]=[]
  // Batch the tiny eyes, antennae, abdomen and leg joints into three draws.
  const vertex:number[]=[],color:number[]=[]
  function part(g:T.BufferGeometry,c:number,x=0,y=0,z=0){
    const shade=new T.Color(c),p=g.attributes.position
    for(let i=0;i<(g.index?.count??p.count);i++){
      const j=g.index?.getX(i)??i
      vertex.push(x+p.getX(j),y+p.getY(j),z+p.getZ(j))
      color.push(shade.r,shade.g,shade.b)
    }
    g.dispose()
  }
  function bead(x:number,y:number,z:number,w:number,h:number,d:number,c:number){
    part(new T.SphereGeometry(1,11,8).scale(w,h,d),c,x,y,z)
  }
  function line(points:number[][],r:number,c:number){
    const path=new T.CatmullRomCurve3(points.map(a=>new T.Vector3(...a)))
    part(new T.TubeGeometry(path,points.length*3,r,5,false),c)
  }
  const mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.49,metalness:.21})
  function batch(obj:T.Object3D){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(vertex,3))
    g.setAttribute('color',new T.Float32BufferAttribute(color,3))
    g.computeVertexNormals()
    obj.add(new T.Mesh(g,mat))
    vertex.length=0;color.length=0
  }
  const ink=0x12101c
  for(const s of [1,-1]){
    const a=new T.Mesh(fore.g,fore.mat),b=new T.Mesh(hind.g,hind.mat)
    a.scale.x=b.scale.x=s
    a.position.set(s*1.5,1.3,2.5)
    b.position.set(s*1.32,.45,-1.8)
    flaps.push(a);tails.push(b);thorax.add(a,b)
    const leg=new T.Group()
    leg.position.x=s*1.3;thorax.add(leg);legs.push(leg)
    for(let k=-1;k<=1;k++){
      const end=k*10
      line([[0,-.9,k*3],[s*4.1,-4,k*6.5],[s*5,-8.9,end],[s*6,-9.35,end+k*2]],.23,ink)
    }
    batch(leg)
    bead(s*2.45,.8,7.6,1.45,1.65,1.68,0x092543)
    bead(s*2.9,1.79,8.3,.54,.54,.6,0x9ffffc)
    line([[s*1.1,2,8.3],[s*2.7,4.6,13],[s*6.5,7.2,21],[s*11,7.9,27.6]],.23,ink)
    line([[s*10,7.8,26.1],[s*11,7.9,27.6],[s*11.75,7.5,28.6]],.55,0x342523)
    bead(s*11.75,7.5,28.6,.43,.43,.48,0xffd96b)
  }
  bead(0,.5,7.5,3.1,2.7,3,ink)
  bead(0,0,1,3.5,3.24,5.65,0x0b1830)
  bead(0,2.48,1,1.8,1.03,4.14,0x078dd3)
  for(let i=0;i<9;i++){
    const w=2.24-i*.14
    bead(0,-i*.12,-4-2.1*i,w,w,1.96,ink)
    bead(0,w-.41-i*.12,-4-2.1*i,w*.59,.56,1.14,0x0269a1)
  }
  batch(thorax)
  function animate(timeSeconds:number,perched:number){
    const t=timeSeconds, p=T.MathUtils.clamp(perched,0,1)
    const phase=TAU*(4.52*t+.114*Math.sin(4.72*t)+.043*Math.cos(9*t))
    const resting=.38+.72*Math.pow(.5+.5*Math.cos(2.73*t-.8),2)+.042*Math.sin(9*t)
    const beat=(w:number)=>.403+.906*Math.sin(w)+.075*Math.sin(2*w-.32)
    const angle=T.MathUtils.lerp(beat(phase),resting,p)
    const follow=T.MathUtils.lerp(beat(phase-.156),resting-.026,p)
    for(let i=0;i<2;i++){
      const s=i===0?1:-1
      flaps[i].rotation.set(0,-s*.046*Math.sin(phase-.4)*(1-p),s*angle,'ZXY')
      tails[i].rotation.z=s*follow
      legs[i].rotation.x=(1-p)*.92
    }
    const glow=.88+.14*Math.cos(angle*2.2)
    fore.mat.color.setRGB(.81*glow,glow,1+.15*glow)
    hind.mat.color.setRGB(.75*glow,.93*glow,1.08)
    thorax.rotation.x=-.095*(1-p)*Math.cos(phase-.26)
    thorax.position.y=.0096+.00145*(1-p)*Math.sin(phase-.65)
  }
  animate(0,1)
  return {root,animate}
}
