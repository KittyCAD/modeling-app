import * as T from 'three'
import {atelier,tau} from './rangerShape'

export function crown(head:T.Group,h:any){
  // Bind the tops of the plaits to the skull, and let the chest carry
  // their lower length so a head turn can't drag them through her shirt.
  const braids=atelier(head,true)
  const leather=0x69391f, wheat=0xf9d592
  {
  const {loft,lock,oval,finish}=atelier(head,true)
  const gold=[0xbc8449,0xe9b16a,0xa36333,0xe7bd88,0xd19457]
  function curl(path:number[][],tone:number){
    lock(gold[tone%5],path,.74,12)
    for(const k of [-1,1])lock(k<0?0x9b5b31:wheat,path.map(([x,y,z,r],i)=>[x+r*k*.42,y,z+r*.655,i&&i<path.length-1?r*.048:.08]),1,5)
  }
  loft(0x97552c,[[1493,0,-6,38,26],[1530,0,6,72,61],[1588,0,14,84,76],[1640,0,40,83,88],[1688,0,44,63,70]])
  for(let i=-8;i<=8;i++){
    const a=i*.188, x=Math.sin(a),z=-Math.cos(a)
    lock(gold[(i+10)%5],[[72*x,1660,40+92*z,16],[86*x,1590,33+93*z,19],[87*x+6,1535,20+82*z,17],[78*x,1495,13+58*z,14],[68*x-7,1460+13*Math.sin(i*7),11+53*z,1]],.8)
  }
  for(const s of [-1,1]){
    for(let i=0;i<4;i++)curl([[58*s,1650,81-i*13,14],[(70+i*4)*s,1611,98-i*17,17],[s*(76+i*5),1562,88-i*16,16],[s*(66+i*6),1515,90-i*12,15],[s*75,1474,99-i*7,6]],i)
    curl([[s*58,1640,107,12],[s*68,1600,111,10],[s*62,1560,109,7],[s*72,1531,105,4],[s*55,1502,120,.2]],3)
    curl([[s*65,1600,111,2],[s*60,1570,117,2],[s*62,1542,120,1],[s*46,1522,133,.05]],1)
    // Loose temple strands and fine loops escaping the plaits.
    for(let i=0;i<3;i++){
      const dy=8*s-6*i
      lock([0xf5cf90,0xb9743b,0xeab96a][i],[
        [s*(68+i*6),1610,98-i*8,1.5],
        [s*(75+i*10),1571+dy,110-i*9,1.2],
        [s*(86+i*9),1538+dy,113-i*10,1.05],
        [s*(77+i*11),1510+dy,119-i*9,.68],
        [s*(60+i*10),1497+dy,126-i*9,.04]],.68,5,16)
    }
    lock(wheat,[[s*67,1594,115,1],[s*57,1553,124,.9],[s*50,1534+s*5,135,.62],[s*32,1528+s*7,143,.03]],.7,5,14)
    lock(0xd99954,[[s*89,1545,52,2],[s*107,1514,68,1.8],[s*111,1480+s*6,84,1],[s*103,1463,94,.56],[s*94,1466,100,.05]],.65,5,17)
    for(let i=0;i<3;i++){
      const y=1484-i*51+s*5,z=96+i*21,x=88+i*3
      braids.lock(i===1?0xc38443:wheat,[[s*x,y,z,1],[s*(x+17),y-16,z+6,.82],[s*(x+18),y-32,z+15,.6],[s*x,y-49,z+22,.06]],1,4,12)
    }
    // Plaited rope over each collar, staggered overlaps
    for(let j=0;j<3;j++){
      const path=[]
      for(let i=0;i<=36;i++){
        const f=i/36,a=f*tau*3.25+j*tau/3
        path.push([s*(75+19*f+10*Math.sin(a)+6*Math.sin(f*5)),1507-f*(195+s*8),77+79*f+12*Math.sin(Math.PI*f)+7*Math.cos(a*2),11-4*f])
      }
      braids.lock(gold[[0,3,1][j]],path,1,9,74)
      braids.lock(wheat,path.map(([x,y,z,r])=>[x+2,y,z+r*.95,.65]),1,5,74)
    }
    const y=1312-s*8
    braids.oval(leather,s*89,y,156,16,9,15)
    braids.oval(0xd6953d,s*89,y,170,7,7,3)
    for(let i=-1;i<=1;i++)braids.lock(gold[i+1],[[s*89,y-3,157,6],[s*(91+i*7),y-23,176,9],[s*(83+i*9),y-49,188,6],[s*(72+i*11),y-65+i*6,189,.1]],.75,9)
  }
  // Side part with shorter wisps across the forehead
  for(let i=0;i<4;i++)curl([[-24,1661,113-i*4,12],[9+i*6,1643+i*4,147-i*5,13],[36+i*6,1623+i*4,148-i*6,10],[59+i*4,1610+i*4,128-i*6,6],[72+i*4,1618,106-i*7,.1]],i)
  curl([[-15,1655,130,12],[-42,1633,142,17],[-58,1608,128,12],[-72,1582,105,1]],1)
  curl([[-10,1650,143,7],[-18,1621,155,6],[-11,1600,154,3],[5,1597,155,.1]],3)
  curl([[-30,1642,150,2],[-33,1614,151,2],[-24,1599,149,.1]],0)
  lock(wheat,[[-12,1651,146,1.3],[-4,1627,158,1.1],[14,1609,161,.88],[37,1604,150,.54],[52,1610,137,.02]],.6,5,19)
  lock(0xe3a958,[[-46,1637,151,1.7],[-53,1612,145,1.3],[-49,1592,142,.8],[-44,1591,145,.03]],.62,5,14)

  finish()
  }
  const {loft,lock,grid,finish}=atelier(head)
  const brim=(a:number,r:number)=>{
    const w=86+127*r,d=99+110*r
    const fall=22*Math.cos(a)-28+17*Math.sin(3*a+.38)-11*Math.sin(a)+6*Math.sin(5*a-.3)
    const curl=10*Math.sin(2*a+.9)*r**5
    return [w*Math.sin(a),1643+11*Math.cos(a)+r*r*fall+curl,42+d*Math.cos(a)]
  }
  grid(0xbe8a50,72,10,(u,v)=>[...brim(tau*u,v),.86+.14*v])
  for(const r of [.84,.92,1])lock(r===1?0x815333:0xe4b978,Array.from({length:73},(_,i)=>[...brim(tau*i/72,r),r===1?3.2:.65]),1,6,144)
  // The crown is two panels joined along the sides. The missing section
  // of each side seam is a bound, oval opening matching the ear root.
  const profile=new T.CatmullRomCurve3([
    [99,1643,42],[102,1664,42],[98,1671,42],[96,1680,41],
    [93.5,1691,40],[91,1702,39],[88,1712,39],[83,1719,39],
    [76,1722,39],[63,1724,39],[42,1724,39],[.001,1717,39]
  ].map(p=>new T.Vector3(...p)) ,false,'catmullrom')
  function panel(k:number,depth:number,u:number,front:number){
    const p=profile.getPoint(k/11)
    const a=(2*u-1)*Math.acos(depth/(p.x+11))
    return [p.x*Math.sin(a),p.y,p.z+front*(p.x+Math.min(11,p.x*.35))*Math.cos(a)]
  }
  const seam=(a:number,s:number)=>panel(6.5+3.5*Math.cos(a),28*Math.abs(Math.sin(a)),s>0?1:0,Math.sign(Math.sin(a)))
  for(const front of [-1,1]){
    grid(0xc99759,32,6,(u,v)=>panel(3*v,0,u,front))
    grid(0xc99759,32,24,(u,v)=>panel(6.5-3.5*Math.cos(Math.PI*v),28*Math.sin(Math.PI*v),u,front))
    grid(0xc99759,32,4,(u,v)=>panel(10+v,0,u,front))
  }
  loft(leather,[[1654,0,42,103,116],[1664,0,42,104,117],[1673,0,42,100,113]],48)
  // Sewn patch. Conform every vertex, including the paw, to the crown
  // and its raised leather band so the edge stays flush in profile.
  const badge=atelier(head)
  badge.oval(0x61472c,0,1687,0,29,30,3)
  badge.oval(0xe8c17d,0,1687,1.8,26,27,2.3)
  badge.oval(0x264f3d,0,1687,3.2,23,24,2.2)
  badge.oval(wheat,0,1682,5.6,10,7,1.65)
  for(const i of [-1.5,-.5,.5,1.5])badge.oval(wheat,i*7,1697-i*i*3,5,3,4,1.5,-i*.35)
  const patch=badge.finish(true).geometry
  const coords=patch.attributes.position
  for(let i=0;i<coords.count;i++){
    const x=coords.getX(i),y=coords.getY(i)
    let lo=0,hi=7
    for(let j=0;j<12;j++){
      const k=(lo+hi)/2
      if(profile.getPoint(k/11).y<y)lo=k
      else hi=k
    }
    const p=profile.getPoint(hi/11)
    const cap=p.z+(p.x+11)*Math.sqrt(1-(x/p.x)**2)
    const r=y<1664?104+(y-1664)*.1:104-4*(y-1664)/9
    const band=42+(r+13)*Math.sqrt(1-(x/r)**2)
    coords.setZ(i,coords.getZ(i)+T.MathUtils.lerp(band,cap,T.MathUtils.smoothstep(y,1670,1694))+.18)
  }
  patch.computeVertexNormals()
  for(const s of [-1,1]){
    const lip=(a:number)=>seam(a,s)
    lock(0x87512c,Array.from({length:49},(_,i)=>[...lip(tau*i/48),3]),1,7,96)
    lock(0xdeb072,Array.from({length:49},(_,i)=>{
      const [x,y,z]=lip(tau*i/48)
      return [x+2*s,y+2,z,1]
    }),1,5,80)
    // The pinna continues under the hat to the scalp. The curled edges
    // have more volume than the rose-coloured hollow on the front.
    const ear=atelier(head)
    const tip=[s*(107+s*4),1794-4*s,24+s*7]
    function shell(a:number,v:number){
      const [x,y,z]=lip(a)
      const spread=Math.sin(Math.PI*v),out=Math.cos(a),f=Math.sin(a)
      const bowl=Math.max(f,0)**4.5
      return [
        T.MathUtils.lerp(x,tip[0],v)+s*spread*(2.2-9*out-1.3*spread*out),
        T.MathUtils.lerp(y,tip[1],v)+spread*(5-4*out),
        T.MathUtils.lerp(z,tip[2],v)+spread*(4*f-23*bowl+13*out)
      ]
    }
    ear.grid(0xc98b4a,48,3,(u,v)=>{
      const [x,y,z]=lip(tau*u)
      return [T.MathUtils.lerp(46*s+(x-74*s)*.76,x,v),T.MathUtils.lerp(1655,y,v),T.MathUtils.lerp(42+(z-40)*.75,z,v),.62+.38*v]
    })
    ear.grid(0xd79656,48,26,(u,v)=>shell(tau*u,v))
    const mesh=ear.finish()
    const colors=mesh.geometry.attributes.color
    const pink=new T.Color(0xe48c72),tipColor=new T.Color(0x452b22),rim=new T.Color(0xffdfb1)
    const c=new T.Color()
    for(let j=0;j<=26;j++)for(let i=0;i<=48;i++){
      const at=(4+j)*49+i,a=tau*i/48,v=j/26
      const f=Math.sin(a),shade=Math.sin(17*a+v*4)
      const top=T.MathUtils.smoothstep(v+.063*shade+.09*Math.cos(a*2),.54,.83)
      const cavity=T.MathUtils.smoothstep(f,.48,.9)
      c.setHex(0xa86737).lerp(rim,T.MathUtils.smoothstep(f,-.2,.3)).lerp(pink,cavity)
      c.lerp(tipColor,top*(1-cavity*.3))
      c.multiplyScalar((.84+.16*Math.sin(Math.PI*v)+.05*shade+.036*Math.sin(i*11+v))*(1-.5*cavity*(1-v)))
      colors.setXYZ(at,c.r,c.g,c.b)
    }
    // Fine tapered guard hairs sweep across the inner ear.
    for(let i=0;i<52;i++){
      const outside=i%2===1
      const a=.38+.22*Math.sin(i*19.1),v=.04+.52*(i/51)**2
      const t=.15+.18*(.5+.5*Math.cos(i*37))
      const tuft=[0,.32,.68,1].map((w,j)=>{
        const angle=a+w*(.55+.38*Math.sin(i*16.2))
        const [x,y,z]=shell(outside?Math.PI-angle:angle,v+w*t)
        return [x,y,z-1.5+1.7*w+Math.sin(w*Math.PI)*6,[.08,2.1,1.2,.03][j]*(1.2-v+.47*Math.cos(i*9.3))]
      })
      lock(i%3?0xffebcb:0xf0c180,tuft,.52,4,6)
    }
    for(let i=0;i<24;i++){
      const a=Math.PI+((i+.5)/24)*Math.PI
      const v=.05+.42*(.5+.5*Math.sin(i*25.6))
      const tuft=[0,.23,.54,1].map((w,j)=>{
        const [x,y,z]=shell(a+.1*Math.cos(a)*w,v+w*.34)
        return [x+s*w*Math.cos(a),y,z+.5-2*Math.sin(w*Math.PI),[.08,1,.73,.02][j]]
      })
      lock(i%3?0xb57642:0x995f36,tuft,.45,4,6)
    }
    for(let i=0;i<9;i++){
      const a=tau*i/9
      const [x,y,z]=tip
      lock(i%2?0x573623:0x392219,[[...shell(a,.85),1.4],[...shell(a,.95),1.2],[x+s*(1.5+3*Math.sin(a)),y+3+5*Math.sin(i*18),z+3*Math.cos(a),.1]],.7,4,5)
    }
  }
  finish(true)
  const fixed=braids.finish()
  fixed.removeFromParent()
  const geo=fixed.geometry
  const p=geo.attributes.position
  const chest=h.skeleton.bones.indexOf(h.bones.spine_03)
  const skull=h.skeleton.bones.indexOf(h.bones.head)
  const idx=[],w=[]
  for(let i=0;i<p.count;i++){
    const y=p.getY(i)
    const f=T.MathUtils.smoothstep(y,1360,1509)
    const lift=17*Math.sin(Math.PI*f)+5*(1-f)
    p.setXYZ(i,p.getX(i)*.001,y*.001,(p.getZ(i)+lift)*.001)
    idx.push(chest,skull,0,0)
    w.push(1-f,f,0,0)
  }
  geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(idx,4))
  geo.setAttribute('skinWeight',new T.Float32BufferAttribute(w,4))
  const braid=new T.SkinnedMesh(geo,fixed.material)
  braid.bind(h.skeleton,new T.Matrix4())
  braid.frustumCulled=false
  braid.castShadow=true
  h.root.add(braid)
}
