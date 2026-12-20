fn march(rows: texture_2d<f32>, back: vec3f, proxy: vec3f, model: mat4x4f, inverseModel: mat4x4f, world: mat4x4f, view: mat4x4f, proj: mat4x4f) -> vec4f {
    let eye = world[3].xyz;
    let perspective = proj[3].w == 0.0;
    let ray = select(-world[2].xyz, normalize(back-eye), perspective);
    let localRay = (inverseModel * vec4f(ray, 0.0)).xyz;
    let dir = vec3f(localRay.x,-localRay.z,localRay.y);
    let exitPoint = vec3f(proxy.x,-proxy.z,proxy.y)*1000.0;
    // Start at the front of the proxy, clamped to the camera for inside views.
    let width = i32(textureDimensions(rows).x);
    let lo = textureLoad(rows,vec2i(width-2,0),0).xyz - 0.1;
    let hi = textureLoad(rows,vec2i(width-1,0),0).xyz + 0.1;
    // The proxy exit lies inside each parallel slab. Such an axis does not bound entry.
    let parallel = abs(dir)<vec3f(1e-12);
    let face = select(hi,lo,dir>=vec3f(0.0));
    let span = select((exitPoint-face)/select(dir,vec3f(1.0),parallel),vec3f(1e20),parallel);
    var t = min(min(span.x,span.y),span.z);
    if perspective { t = min(t,distance(eye,back)*1000.0); }
    // Grazing a curved silhouette can take longer than a planar sweep.
    let budget=select(512,1024,textureLoad(rows,vec2i(3,0),0).w>=2.0);
    for(var step=0; step<budget; step++){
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
            return vec4f(normalize((view*model*vec4f(n.x,n.z,-n.y,0.0)).xyz),clip.z/clip.w);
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
        if z.w==4.0 {
            // Clip the inner, cap-facing quadrant. The rim constraint is
            // 1-Lipschitz along a unit ray and composes with the target via max.
            let q=vec2f(x.w-length(cross(v,x.xyz)),dot(v,x.xyz));
            let trim=length(max(q,vec2f(0.0)))-base.w;
            result=max(result,trim);
            continue;
        }
        let turn=z.w>=2.0;
        var q=vec2f(dot(v,x.xyz),dot(v,y.xyz));
        if turn { q.x=length(cross(v,y.xyz)); }
        var profile=1e10;
        // On a turn, radial and axial travel are separately bounded. A
        // parallel ray can skip a long shaft without tiny near-wall steps.
        let speed=max(vec2f(length(cross(ray,y.xyz)),abs(dot(ray,y.xyz))),vec2f(1e-6));
        let advancing=turn && any(ray!=vec3f(0.0));
        if z.w==1.0 || z.w==3.0 {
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
                if arc.z<0.0 {
                    let d=distance(q,arc.xy)+arc.z;
                    profile=min(profile,abs(d));
                    if d<0.0 {inside=!inside;}
                } else if arc.z>0.0 {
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
                    var d=length(q-a-ab*clamp(dot(q-a,ab)/dot(ab,ab),0.0,1.0));
                    if advancing {
                        let gap=max(min(a,b)-q,q-max(a,b))/speed;
                        d=max(d,max(gap.x,gap.y));
                    }
                    profile=min(profile,d);
                    if crosses && q.x<a.x+(q.y-a.y)*ab.x/ab.y {inside=!inside;}
                }
            }
            if inside {profile=-profile;}
        }
        if turn { return profile; }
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
