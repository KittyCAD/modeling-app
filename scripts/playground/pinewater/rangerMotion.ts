import {poseArm} from './rangerPoses'
import * as T from 'three'
import {mount,tau} from './rangerShape'

function tail(h:any){
  const group=mount(h,'pelvis')
  const n=64,m=12
  const geo=new T.BufferGeometry()
  const base=(n+1)*m,tufts=84
  const positions=new T.BufferAttribute(new Float32Array((base+3*tufts)*3),3)
  const colors=[],index=[]
  for(let i=0;i<=n;i++)for(let j=0;j<m;j++){
    const a=i*m+j,b=i*m+(j+1)%m
    if(i<n)index.push(a,b,a+m,b,b+m,a+m)
    const stripe=Math.sin(i*.66+.48*Math.sin(tau*j/m)+.24*Math.cos(j*17+i))
    const c=new T.Color(i>56||stripe>.52&&i>9?0x563323:stripe>.15?0xaf6a32:0xd79851)
    c.multiplyScalar(1+.16*Math.sin(j*13+i*.47))
    colors.push(c.r,c.g,c.b)
  }
  for(let k=0;k<tufts;k++){
    const a=base+k*3
    index.push(a,a+1,a+2)
    const c=new T.Color(k%5===0?0x805139:k%2?0x69432e:0x563323)
    for(const l of [.75,.83,1.3])colors.push(c.r*l,c.g*l,c.b*l)
  }
  geo.setAttribute('position',positions)
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geo.setIndex(index)
  const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide}))
  mesh.frustumCulled=false;mesh.castShadow=true;group.add(mesh)
  const path=new T.CatmullRomCurve3(Array.from({length:8},()=>new T.Vector3()))
  const u=new T.Vector3(),v=new T.Vector3(),p=new T.Vector3(),dir=new T.Vector3()

  // Yaw and elevation along the tail. Blend angles, keeping each link its
  // anatomical length even when the tip sweeps entirely across the body.
  const resting=[15,-13,27,-52,50,-76,65,-64,91,-39,122,12,154,57]
  const greeting=[21,-17,55,-26,75,1,91,39,92,86,82,133,64,177]
  const invitation=[9,-8,-15,-35,-53,-38,-81,-7,-87,42,-73,82,-60,124]
  const watching=[19,-10,30,-29,43,-23,56,2,52,22,65,14,87,-35]
  const running=[0,-8,2,-24,2,-29,2,-18,2,8,0,22,0,7]
  const working=[22,-12,31,-48,42,-60,53,-29,64,17,89,77,92,148]
  const length=[137,158,158,147,140,128,126]
  return (t:number,gait:number,work:number,hello:number,offer:number,scout:number)=>{
    const a=path.points
    a[0].set(0,924,-59)
    for(let i=0;i<7;i++){
      const f=i/6
      const angle=(k:number)=>T.MathUtils.degToRad(resting[k]*(1-gait-work-hello-offer-scout)+
        greeting[k]*hello+invitation[k]*offer+watching[k]*scout+running[k]*gait+working[k]*work)
      const yaw=angle(2*i)+(.07+.27*f)*Math.sin(1.42*t-2*f)
      const pitch=angle(2*i+1)+.16*f*Math.sin(2*t-3*f)+(.18+hello*.32)*f**5*Math.sin(4*t-6*f)
      const r=Math.cos(pitch)*length[i]
      a[i+1].set(r*Math.sin(yaw),length[i]*Math.sin(pitch),-r*Math.cos(yaw)).add(a[i])
    }
    u.set(1,0,0)
    for(let i=0;i<=n;i++){
      const angle=Math.max(0,i-60)*Math.PI/8
      const f=i<60?i/62:(60+2*Math.sin(angle))/62
      path.getPoint(f,p);path.getTangent(f,dir)
      v.crossVectors(dir,u).normalize();u.crossVectors(v,dir).normalize()
      const r=(30-10*f+6*Math.exp(-(((f-.96)/.11)**2)))*Math.cos(angle)
      if(i>=56&&i<=62)for(let j=0;j<12;j++){
        const k=(i-56)*12+j,a=tau*j/12+i*2.34
        for(let q=0;q<3;q++){
          const theta=a+(q===2?.07*Math.sin(k):q===0?-.17:.17)
          const w=q===2?r+1.7+1.2*Math.sin(7*k):r-1.5
          const x=w*Math.cos(theta),y=w*Math.sin(theta),d=q===2?8+2*Math.cos(13*k):-2
          positions.setXYZ(base+3*k+q,p.x+x*u.x+y*v.x+d*dir.x,p.y+x*u.y+y*v.y+d*dir.y,p.z+x*u.z+y*v.z+d*dir.z)
        }
      }
      for(let j=0;j<m;j++){
        const x=r*Math.cos(tau*j/m),y=r*Math.sin(tau*j/m)
        positions.setXYZ(i*m+j,p.x+x*u.x+y*v.x,p.y+x*u.y+y*v.y,p.z+x*u.z+y*v.z)
      }
    }
    positions.needsUpdate=true;geo.computeVertexNormals()
  }
}

export function motion(h:any){
  const b=h.bones, swayTail=tail(h)
  let hello=0,offer=0,scout=0
  let gait=0,work=0,cycle=0,run=0
  const frame=new T.Euler(0,0,0,'YXZ'),fore=new T.Quaternion()
  const hands=[-1,1].map(s=>{
    const side=s>0?'_l':'_r'
    // Across the knuckles, from little finger to index in bind space.
    const axis=h.pivots['index_01'+side].clone().sub(h.pivots['pinky_01'+side]).normalize()
    const digits=['index','middle','ring','pinky'].map(f=>
      [1,2,3].map(j=>b[f+'_0'+j+side]))
    return {s,side,axis,digits,reachTo:poseArm(h,side,s,axis)}
  })
  for(const s of [-1,1])b[s>0?'clavicle_l':'clavicle_r'].position.x-=s*.009
  const pelvis=b.pelvis.position.clone()
  const inv=new T.Quaternion()
  return (t:number,dt:number,distance:number,busy:boolean,pitch:number,gesture="idle")=>{
    gait=T.MathUtils.damp(gait,distance>.0001?1:0,14,dt)
    run=T.MathUtils.damp(run,T.MathUtils.smoothstep(distance/Math.max(.001,dt),1.6,4.5),14,dt)
    work=T.MathUtils.damp(work,busy?1:0,7,dt)
    cycle=(cycle+distance/2.47)%1
    const wave=Math.sin(cycle*tau),breath=Math.sin(2.25*t)
    const idle=(1-gait)*(1-work)
    const directed=gesture==='wave'||gesture==='present'||gesture==='scout'
    hello=T.MathUtils.damp(hello,directed&&gesture==='wave'?1:0,7,dt)
    offer=T.MathUtils.damp(offer,directed&&gesture==='present'?1:0,7,dt)
    scout=T.MathUtils.damp(scout,directed&&gesture==='scout'?1:0,7,dt)
    const hi=idle*hello,show=idle*offer,scan=idle*scout
    const bounce=hi*(.5+.5*Math.sin(t*6.4-.5))
    const search=Math.sin(1.16*t)*scan
    const settle=Math.sin(.83*t)
    const shift=(.036+.009*settle)*idle+.023*hi-.093*show-.055*scan+.023*wave*gait
    const pump=Math.cos(tau*cycle+.32)
    const lean=run*(.166+.012*Math.sin(2*tau*cycle))
    const cant=(shift-.023*wave*gait)*.69
    const drop=.012-.0065*idle+.006*scan+.001*hi+.001*show-.009*bounce+gait*(.050-.019*Math.cos(2*tau*(cycle-.12)))
    b.pelvis.position.copy(pelvis)
    b.pelvis.position.x+=shift;b.pelvis.position.y-=drop
    b.pelvis.rotation.z=cant
    b.spine_01.rotation.z=-cant
    b.spine_01.rotation.x=.035*gait+.14*work+.043*scan
    b.spine_02.rotation.set(lean,-.083*idle+.13*hi+.25*show+.16*scan,-shift*1.61)
    b.spine_03.rotation.set(.019*breath+.073*work,(.065*gait+.069*run)*pump+.05*show,.006+.033*idle-.045*show-.065*scan)
    b.neck_01.rotation.set(.12*work-.012*breath-lean,.079*idle-.09*run*pump-.075*hi-.12*show+.12*scan,0)
    b.head.rotation.set(pitch*(idle-.78*scan)+.13*work+.016*breath+.018*idle-.1*scan-.038*bounce,.044*Math.sin(t*1.52)-.08*hi-.077*show+.095*search,-.054+.045*Math.sin(1.3*t)+.189*hi+.034*bounce+.025*show+.062*scan)
    for(const {s,side,axis,digits,reachTo} of hands){
      const phase=(cycle+(s<0?.5:0))%1
      const swing=Math.max(0,(phase-.24)/.76)
      const step=phase<.24?.2964-phase*2.47:-.2964*Math.cos(Math.PI*swing)
      const lift=.19*Math.sin(Math.PI*swing)**2
      const thigh=b['thigh'+side],calf=b['calf'+side],foot=b['foot'+side]
      // Solve the two leg segments to a moving ankle. Cancel their
      // combined orientation at the sole throughout the contact interval.
      const ax=s*(.120-.012*gait)-shift,ay=.8091-drop-lift*gait
      const dx=ax*Math.cos(cant)-ay*Math.sin(cant)-s*.101
      const dy=ay*Math.cos(cant)+ax*Math.sin(cant)-.0118
      const dz=.0133+gait*step+s*.052*(1-gait)
      const angle=Math.atan2(dx,dy)-Math.asin(s*.0746/Math.hypot(dx,dy))
      const down=Math.sqrt(Math.max(.01,dx*dx+dy*dy-.0746**2))
      const a=.39533,c=.40375
      const knee=Math.acos(T.MathUtils.clamp((down*down+dz*dz-a*a-c*c)/(2*a*c),-1,1))
      const hip=Math.atan2(dz,down)+Math.atan2(c*Math.sin(knee),a+c*Math.cos(knee))
      thigh.rotation.set(.082-hip,0,angle,'ZXY')
      calf.rotation.x=knee-.129
      inv.copy(b.pelvis.quaternion).multiply(thigh.quaternion).multiply(calf.quaternion).invert()
      foot.quaternion.copy(inv)
      foot.rotateY(s*(.07+idle*(.078-s*.044)))
      foot.rotateX(.31*gait*Math.sin(tau*swing)*Math.sin(Math.PI*swing))
      const reach=Math.sin(6*t+s*1.4)
      const arm=b['upperarm'+side],lower=b['lowerarm'+side]
      const back=s*pump,front=(1-back)*.5
      const rest=idle*(s*.039+.027*Math.sin(1.17*t+s))
      const drive=.12+rest+.32*gait*back+run*(.28*back+.05)-work*(.72+.16*reach)
      const flex=.49+.17*s*idle+.14*gait+run*(.93+.23*front-.08*s*wave)+work*(.43-.17*reach)
      // Set both segments in chest space. The A-pose is 42 degrees
      // out from vertical and the forearm already bends forward by 40.
      const yaw=-s*(.04*run+.19*work)
      arm.rotation.set(drive,yaw,-s*(.50+.01*s*idle-.082*gait+.055*gait*front+.075*work),'YXZ')
      fore.setFromEuler(frame.set(drive+.695-flex,yaw-s*.17*run*front,-s*(.42+.062*idle+.045*run+.2*run*front+.22*work)))
      lower.quaternion.copy(arm.quaternion).invert().multiply(fore)
      b['hand'+side].rotation.set(.264+.035*s*idle-.10*run,s*.025,s*(.135-.06*run))

      if(s<0){
        const swing=Math.sin(6.4*t)
        if(hi>.0001)reachTo(hi,[-271+26*swing,91+11*breath,166],[-1,-1.6,-.19],[.4*Math.sin(6.4*t-.57),1,.18],[.06,-.16,1])
        if(scan>.0001)reachTo(scan,[-80,199,215],[-1,-.5,.06],[.89,.46,.35],[.37,-.65,-.67])
        if(show>.0001)reachTo(show,[-27,-111,144],[-.34,-1,.48],[.24,.95,.04],[.43,-.19,-1])
      }else{
        if(hi+scan>.0001)reachTo(hi+scan,[71,-299,65],[1,-.15,-.47],[-.59,-.41,.70],[-.69,.18,-.72])
        if(show>.0001)reachTo(show,[310,-155+18*breath,233],[.27,-1,-.44],[.8,.14+.1*breath,.48],[-.1,1,.18])
      }
      const grip=.56*run+.17*work+idle*(.041+.036*s+.018*breath)+(s<0?.26*show-.071*hi:-.065*show)
      digits.forEach(([base,mid,tip],i)=>{
        const curl=.075+.035*i+grip
        base.quaternion.setFromAxisAngle(axis,-s*curl*.65)
        mid.quaternion.setFromAxisAngle(axis,-s*curl)
        tip.quaternion.setFromAxisAngle(axis,-s*curl*.38)
      })
      b['thumb_01'+side].rotation.set(.24-.37*grip,s*(.46-.43*grip-(s<0?.45*hi+.22*scan:0)),0)
      b['thumb_02'+side].rotation.set(.11,s*.14,0)
      b['thumb_03'+side].rotation.set(.06,s*.09,0)
    }
    swayTail(t,gait,work*(1-gait),hi,show,scan)
    return work
  }
}
