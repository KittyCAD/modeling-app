fn march(rows: texture_2d<f32>, back: vec3f, world: mat4x4f, view: mat4x4f, proj: mat4x4f) -> vec4f {
    let eye = world[3].xyz;
    let perspective = proj[3].w == 0.0;
    let ray = select(-world[2].xyz, normalize(back-eye), perspective);
    let dir = vec3f(ray.x,-ray.z,ray.y);
    let exitPoint = vec3f(back.x,-back.z,back.y)*1000.0;
    // Start at the front of the proxy, clamped to the camera for inside views.
    let lo = textureLoad(rows,vec2i(26,0),0).xyz - 0.1;
    let hi = textureLoad(rows,vec2i(27,0),0).xyz + 0.1;
    let span = (exitPoint-select(hi,lo,dir>=vec3f(0.0)))/select(dir,vec3f(1e-12),abs(dir)<vec3f(1e-12));
    var t = min(min(span.x,span.y),span.z);
    if perspective { t = min(t,distance(eye,back)*1000.0); }
    for(var step=0; step<512; step++){
        if t < -0.001 { discard; }
        let p = exitPoint-dir*t;
        let d = field(rows,p,dir);
        if abs(d)<0.0005 {
            let e=vec2f(0.001,0.0);
            let n=vec3f(field(rows,p+e.xyy,vec3f(0.0))-field(rows,p-e.xyy,vec3f(0.0)),
                        field(rows,p+e.yxy,vec3f(0.0))-field(rows,p-e.yxy,vec3f(0.0)),
                        field(rows,p+e.yyx,vec3f(0.0))-field(rows,p-e.yyx,vec3f(0.0)));
            let clip=proj*view*vec4f(back-ray*(t*0.001),1.0);
            if clip.z<0.0 || clip.z>clip.w {discard;}
            return vec4f(normalize((view*vec4f(n.x,n.z,-n.y,0.0)).xyz),clip.z/clip.w);
        }
        t -= abs(d);
    }
    if t < -0.001 { discard; }
    // An exhausted ray is a diagnostic pixel, never an invisible miss.
    return vec4f(0.0,0.0,1.0,-1.0);
}

fn field(rows:texture_2d<f32>, p:vec3f, ray:vec3f)->f32 {
    var result=1e10;
    for(var i=0; i<i32(textureDimensions(rows).y);i++){
        let base=textureLoad(rows,vec2i(0,i),0);
        let x=textureLoad(rows,vec2i(1,i),0);
        let y=textureLoad(rows,vec2i(2,i),0);
        let z=textureLoad(rows,vec2i(3,i),0);
        let v=p-base.xyz;
        let q=vec2f(dot(v,x.xyz),dot(v,y.xyz));
        var profile=1e10;
        if z.w==1.0 {
            for(var j=0;j<i32(x.w);j++){
                let c=textureLoad(rows,vec2i(4+j,i),0);
                profile=min(profile,length(q-c.xy)-c.z);
            }
        } else {
            var inside=false;
            for(var j=0;j<i32(x.w);j++){
                let edge=textureLoad(rows,vec2i(4+2*j,i),0);
                let arc=textureLoad(rows,vec2i(5+2*j,i),0);
                let a=edge.xy;
                let b=edge.zw;
                let ab=b-a;
                let crosses=(a.y>q.y)!=(b.y>q.y);
                if arc.z>0.0 {
                    let u=q-arc.xy;
                    let r=arc.z;
                    let nearest=arc.xy+r*u/max(length(u),1e-10);
                    var d=min(distance(q,a),distance(q,b));
                    if all(nearest>=min(a,b)-0.00001)&&all(nearest<=max(a,b)+0.00001)&&length(u)>0.0 {
                        d=abs(length(u)-r);
                    }
                    profile=min(profile,d);
                    if crosses && u.x<arc.w*sqrt(max(0.0,r*r-u.y*u.y)){inside=!inside;}
                } else {
                    profile=min(profile,length(q-a-ab*clamp(dot(q-a,ab)/dot(ab,ab),0.0,1.0)));
                    if crosses && q.x<a.x+(q.y-a.y)*ab.x/ab.y {inside=!inside;}
                }
            }
            if inside {profile=-profile;}
        }
        let h=abs(dot(v,z.xyz)-0.5*base.w)-0.5*abs(base.w);
        // The profile and slab constraints change at different rates along
        // a ray. Bound each separately so parallel rays can skip empty space
        // beside a wall. Both scaled constraints are 1-Lipschitz along the ray.
        // A zero ray requests the ordinary extrusion field for normal probes.
        var d=length(max(vec2f(profile,h),vec2f(0.0)))+min(max(profile,h),0.0);
        if any(ray!=vec3f(0.0)) {
            let transverse=length(vec2f(dot(ray,x.xyz),dot(ray,y.xyz)));
            d=max(profile/max(transverse,0.00001),h/max(abs(dot(ray,z.xyz)),0.00001));
        }
        result=select(min(result,d),max(result,-d),y.w<0.0);
    }
    return result;
}
