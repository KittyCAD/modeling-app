fn march(rows: texture_2d<f32>, back: vec3f, proxy: vec3f, model: mat4x4f, inverseModel: mat4x4f, world: mat4x4f, view: mat4x4f, proj: mat4x4f, section: vec4f) -> vec4f {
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
    var lower = -0.001;
    if any(section.xyz != vec3f(0.0)) {
        // Clamp entry to the camera's near plane before testing for a cap.
        let clipBack = proj * view * vec4f(back, 1.0);
        let clipRay = proj * view * vec4f(ray, 0.0);
        let near = 1000.0 * (clipBack.w - clipBack.z) / (clipRay.w - clipRay.z);
        t = min(t, near);
        lower = 0.0;
        let a = dot(section.xyz, back) - section.w;
        let b = dot(section.xyz, ray);
        if abs(b) < 1e-7 {
            if a > 0.0 { discard; }
        } else {
            let plane = 1000.0 * a / b;
            if b > 0.0 {
                lower = max(0.0, plane);
            } else {
                if plane <= t && plane >= 0.0 {
                    t = plane;
                    let p = exitPoint - dir * t;
                    if field(rows, p, vec3f(0.0)) < 0.0 {
                        let clip = clipBack - clipRay * (t * 0.001);
                        if clip.z < 0.0 || clip.z > clip.w { discard; }
                        return vec4f((view * vec4f(section.xyz, 0.0)).xyz, clip.z / clip.w);
                    }
                } else {
                    t = min(t, plane);
                }
            }
        }
    }
    // Grazing a curved silhouette can take longer than a planar sweep.
    // Long grazing paths near shallow tapers may outlast the ordinary sweep budget.
    let turnBase = textureLoad(rows, vec2i(3, 0), 0).w;
    let ordinary = select(1024, 16384, turnBase == 2.0 || turnBase == 3.0);
    let budget=select(ordinary,2048,usesRollingDistances(rows));
    for(var step=0; step<budget; step++){
        if t < lower { discard; }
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
    if t < lower { discard; }
    // An exhausted ray is a diagnostic pixel, never an invisible miss.
    return vec4f(0.0,0.0,1.0,-1.0);
}

fn field(rows:texture_2d<f32>, p:vec3f, ray:vec3f)->f32 {
    var result=1e10;
    // Rolling offsets use Euclidean distances, never ray-scaled slab bounds.
    let rolling=usesRollingDistances(rows);
    for(var i=0; i<i32(textureDimensions(rows).y);i++){
        let base=textureLoad(rows,vec2i(0,i),0);
        let x=textureLoad(rows,vec2i(1,i),0);
        let y=textureLoad(rows,vec2i(2,i),0);
        let z=textureLoad(rows,vec2i(3,i),0);
        let v=p-base.xyz;
        if z.w==14.0 {
            // Radial section of a finite screw. See helicalSweepDistance in Engine.
            let q=vec3f(dot(v,x.xyz),dot(v,y.xyz),dot(v,z.xyz));
            let radius=base.w;
            let wire=x.w;
            let angle=y.w;
            let rise=textureLoad(rows,vec2i(4,i),0).x;
            let c=cos(angle);
            let s=sin(angle);
            let start=length(vec2f(q.y,max(0.,length(vec2f(q.x-radius,q.z))-wire)));
            let end=length(vec2f(c*q.y-s*q.x,max(0.,length(vec2f(c*q.x+s*q.y-radius,q.z-rise*angle))-wire)));
            let caps=min(start,end);
            let tau=6.28318530718;
            let phase=atan2(q.y,select(q.x,1.,all(q.xy==vec2f(0.))));
            let lo=ceil((min(0.,angle)-phase)/tau);
            let hi=floor((max(0.,angle)-phase)/tau);
            if lo>hi { return caps; }
            let turn=clamp(round((q.z/rise-phase)/tau),lo,hi);
            let side=length(vec2f(length(q.xy)-radius,q.z-rise*(phase+turn*tau)))-wire;
            return sign(side)*min(caps,abs(side)/length(vec2f(1.,rise/(radius-wire))));
        }
        if z.w==12.0 {
            let u=textureLoad(rows,vec2i(4,i),0).xyz;
            let w=textureLoad(rows,vec2i(5,i),0).xyz;
            let d=z.xyz-base.xyz;
            let n0=normalize(cross(x.xyz,y.xyz));
            let sense=select(-1.0,1.0,dot(n0,d)>0.0);
            let before=-sense*dot(v,n0);
            let after=sense*dot(p-z.xyz,normalize(cross(u,w)));
            if max(before,after)>max(result,0.0) { continue; }
            // Native planning bounds normal advance, so points in the
            // solid cross exactly one interpolated section plane.
            var t=select(1.0,0.0,before>0.0);
            if before<=0.0 && after<=0.0 {
                var lo=0.0;
                var hi=1.0;
                for(var k=0;k<24;k++){
                    t=(lo+hi)*0.5;
                    let n=cross(mix(x.xyz,u,t),mix(y.xyz,w,t));
                    if sense*dot(n,v-t*d)>0.0 { lo=t; }
                    else { hi=t; }
                }
            }
            let a=mix(x.xyz,u,t);
            let b=mix(y.xyz,w,t);
            let n=cross(a,b);
            let q=v-t*d;
            let uv=vec2f(dot(q,cross(b,n)),dot(q,cross(n,a)))/dot(n,n);
            var gap=(length(uv)-1.0)*length(n)*base.w/sqrt(dot(a,a)+dot(b,b));
            if x.w>0.0 || before>0.0 { gap=max(gap,before); }
            if i+1==i32(textureDimensions(rows).y) || after>0.0 { gap=max(gap,after); }
            result=min(result,gap);
            continue;
        }
        if z.w==10.0 || z.w==13.0 {
            // Invert the monotone axial quadratic, then intersect the
            // interpolated polygon in that plane using a half-open ray.
            let axial=dot(v,z.xyz);
            // Each row ends at an absolute station. Only the first and
            // last stations are caps, even at a change in rail slope.
            let start=textureLoad(rows,vec2i(5,i),0).w;
            let height=textureLoad(rows,vec2i(7,i),0).w;
            if (axial>base.w && base.w<height) || (start>0.0 && axial<=start) { continue; }
            let h=clamp(axial,start,base.w)-start;
            let t=h/(y.w+sqrt(max(0.0,y.w*y.w+(base.w-start-2.0*y.w)*h)));
            let q=vec2f(dot(v,x.xyz),dot(v,y.xyz));
            var a=vec2f(0.0);
            var nearest=1e10;
            var inside=false;
            for(var j=-1;j<i32(x.w);j++){
                let index=4+2*select(j,i32(x.w)-1,j<0);
                let ab=textureLoad(rows,vec2i(index,i),0);
                let c=textureLoad(rows,vec2i(index+1,i),0).xy;
                let b=mix(mix(ab.xy,ab.zw,t),mix(ab.zw,c,t),t);
                if j>=0 {
                    let e=b-a;
                    let u=clamp(dot(q-a,e)/max(dot(e,e),1e-20),0.0,1.0);
                    nearest=min(nearest,length(q-a-u*e));
                    if (a.y>q.y)!=(b.y>q.y) && q.x<a.x+(q.y-a.y)*e.x/e.y {inside=!inside;}
                }
                a=b;
            }
            let scale=textureLoad(rows,vec2i(5,i),0).z;
            let gap=max(select(nearest,-nearest,inside)*scale,max(-axial,axial-height));
            if z.w==13.0 { result=max(result,-gap); }
            else { result=gap; }
            continue;
        }
        if z.w==8.0 {
            return rollingTrace(rows,i,v,base.w,x,y,result,any(ray!=vec3f(0.0)));
        }
        if z.w==7.0 || z.w==11.0 {
            let cap=dot(v,z.xyz)-textureLoad(rows,vec2i(4,i),0).x;
            result=cornerDistance(dot(v,x.xyz)-x.w,dot(v,y.xyz)-y.w,cap,dot(x.xyz,y.xyz),base.w,result,z.w==11.0);
            continue;
        }
        if z.w==6.0 {
            return rollingBore(v,base.w,x,y,z.xyz,result);
        }
        if z.w==5.0 {
            return rollingUnion(rows,i,v,base.w,x,result,any(ray!=vec3f(0.0)));
        }
        if z.w==4.0 {
            // Clip the inner, cap-facing quadrant. The rim constraint is
            // 1-Lipschitz along a unit ray and composes with the target via max.
            let q=vec2f(x.w-length(cross(v,x.xyz)),dot(v,x.xyz));
            let trim=length(max(q,vec2f(0.0)))-base.w;
            result=max(result,trim);
            continue;
        }
        let tube=z.w==9.0;
        let turn=z.w>=2.0 && !tube;
        let subtractTurn=turn && y.w<0.0;
        var q=vec2f(dot(v,x.xyz),dot(v,y.xyz));
        if turn { q.x=length(cross(v,y.xyz)); }
        var profile=1e10;
        // On a turn, radial and axial travel are separately bounded. A
        // parallel ray can skip a long shaft without tiny near-wall steps.
        let speed=max(vec2f(length(cross(ray,y.xyz)),abs(dot(ray,y.xyz))),vec2f(1e-6));
        let advancing=turn && !subtractTurn && !rolling && any(ray!=vec3f(0.0));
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
            // A tube's open centerline uses unsigned distance to the
            // bounded curves. Only the two exterior ends have cap planes.
            if tube {
                let height=dot(v,z.xyz);
                let radial=length(vec2f(profile,height));
                var d=radial-base.w;
                if y.w>0.0 {d=max(d,y.w-radial);}
                for(var j=0;j<2;j++){
                    let cap=textureLoad(rows,vec2i(4+2*i32(x.w)+j,i),0);
                    let h=dot(q-cap.xy,cap.zw);
                    let r=length(q-cap.xy);
                    let across=length(vec2f(dot(q-cap.xy,vec2f(cap.w,-cap.z)),height));
                    let gap=max(max(across-base.w,y.w-across),0.0);
                    let disk=length(vec2f(h,gap));
                    if h>0.0 && r<=profile+0.00001 { d=disk; }
                    else if d<0.0 { d=max(d,-disk); }
                }
                return d;
            }
            if inside {profile=-profile;}
        }
        if turn {
            // Sector caps are outward planes through the turn axis.
            if base.w == 1.0 {
                return max(profile, max(dot(v,x.xyz), dot(v,z.xyz)));
            }
            result=select(min(result,profile),max(result,-profile),subtractTurn);
            continue;
        }
        let h=abs(dot(v,z.xyz)-0.5*base.w)-0.5*abs(base.w);
        // The profile and slab constraints change at different rates along
        // a ray. Bound each separately so parallel rays can skip empty space
        // beside a wall. Both scaled constraints are 1-Lipschitz along the ray.
        // A zero ray requests the ordinary extrusion field for normal probes.
        var d=length(max(vec2f(profile,h),vec2f(0.0)))+min(max(profile,h),0.0);
        if !rolling && any(ray!=vec3f(0.0)) {
            let transverse=length(vec2f(dot(ray,x.xyz),dot(ray,y.xyz)));
            d=max(profile/max(transverse,0.00001),h/max(abs(dot(ray,z.xyz)),0.00001));
        }
        // The sweep following a full turn can restrict it to a silhouette.
        if y.w == 2.0 { result=max(result,d); }
        else { result=select(min(result,d),max(result,-d),y.w<0.0); }
    }
    return result;
}

fn usesRollingDistances(rows:texture_2d<f32>)->bool {
    let count=i32(textureDimensions(rows).y);
    let last=textureLoad(rows,vec2i(3,count-1),0).w;
    // A CSG corner can precede a union. Its operands still use Euclidean distances.
    return last>=5.0 || (count>2 && textureLoad(rows,vec2i(3,1),0).w==11.0);
}

// Projection onto one expanded cylinder is sufficient when the centre
// also clears the other. Only two active walls need the rolling path.
fn clearsOther(p:vec3f, a:vec4f, axis:vec3f, b:vec4f, other:vec3f)->bool {
    let local=p-a.xyz;
    let radial=local-axis*dot(local,axis);
    let r=length(radial);
    if r>=a.w || r==0.0 {return false;}
    let q=p+radial*(a.w/r-1.0)-b.xyz;
    return length(q-other*dot(q,other))>=b.w;
}

fn rollingUnion(rows:texture_2d<f32>, i:i32, p:vec3f, radius:f32, path:vec4f, sharp:f32, advancing:bool)->f32 {
    let along=dot(p,path.xyz);
    if sharp<=-radius {return sharp;}
    // Added material stays within one radius of the sharp union. Beyond
    // both expanded walls the point itself is a feasible ball centre.
    if sharp>=radius {return select(sharp,max(radius,sharp-radius),advancing);}
    let a=textureLoad(rows,vec2i(4,i),0);
    let u=textureLoad(rows,vec2i(5,i),0);
    let b=textureLoad(rows,vec2i(6,i),0);
    let v=textureLoad(rows,vec2i(7,i),0);
    if along<=0.0 || abs(dot(p,u.xyz))>=u.w || abs(dot(p,v.xyz))>=v.w ||
       clearsOther(p,a,u.xyz,b,v.xyz) || clearsOther(p,b,v.xyz,a,u.xyz) {return sharp;}

    let best=spineDistance(rows,i,p,path);
    // A sampled centre upper-bounds nearest distance. Discount the Engine's
    // interpolation allowance for exterior advances, keeping normal probes raw.
    var d=radius-best;
    if advancing && d>0.0 {d=max(0.0,d-0.00015);}
    return min(sharp,max(d,-along));
}

fn spineDistance(rows:texture_2d<f32>, i:i32, p:vec3f, path:vec4f)->f32 {
    let count=i32(path.w);
    var best=1e10;
    var start=textureLoad(rows,vec2i(8,i),0).xyz;
    for(var j=0;j<count;j++){
        let end=textureLoad(rows,vec2i(8+2*((j+1)%count),i),0).xyz;
        let bend=textureLoad(rows,vec2i(9+2*j,i),0);
        let delta=p-start;
        let chord=end-start;
        start=end;
        var t=clamp(dot(delta,chord)/max(dot(chord,chord),1e-15),0.0,1.0);
        // The curve departs from its chord by at most |bend|/4.
        let gap=delta-t*chord;
        if dot(gap,gap)>(best+bend.w)*(best+bend.w) {continue;}
        for(var k=0;k<3;k++){
            let residual=t*chord+t*(1.0-t)*bend.xyz-delta;
            let tangent=chord+(1.0-2.0*t)*bend.xyz;
            let curvature=dot(tangent,tangent)-2.0*dot(residual,bend.xyz);
            if curvature<=0.0 {break;}
            t=clamp(t-dot(residual,tangent)/curvature,0.0,1.0);
        }
        best=min(best,min(length(delta),length(t*chord+t*(1.0-t)*bend.xyz-delta)));
    }
    return best;
}

// Projection onto the three inward offset planes, matching Corner::apply.
fn cornerDistance(a:f32,b:f32,h:f32,c:f32,r:f32,sharp:f32,csg:bool)->f32 {
    if max(max(a,b),h)<=0.0 {return sharp;}
    var d=0.0;
    if a>0.0 && b<=c*a {d=a*a;}
    else if b>0.0 && a<=c*b {d=b*b;}
    else if max(a,b)>0.0 {d=(a*a+b*b-2.0*c*a*b)/(1.0-c*c);}
    let cap=max(h,0.0);
    if csg {
        // Intersect three rounded wedges instead of adding a spherical corner.
        let wall=max(max(a,b),0.0);
        return max(sharp,sqrt(max(d,wall*wall+cap*cap))-r);
    }
    return max(sharp,sqrt(d+cap*cap)-r);
}

// The admitted transverse loop clears the caps. Project onto each offset
// wall before searching the spine, as in TracedBlend::apply.
fn rollingTrace(rows:texture_2d<f32>,i:i32,p:vec3f,offset:f32,path:vec4f,cone:vec4f,sharp:f32,advancing:bool)->f32 {
    let r=abs(offset);
    let sense=-sign(offset);
    let along=dot(p,path.xyz);
    if along<=0.0 || abs(sharp)>=r {
        if advancing && offset>0.0 && sharp>=r {return max(r,sharp-r);}
        return sharp;
    }
    let tool=textureLoad(rows,vec2i(4,i),0);
    let slope=textureLoad(rows,vec2i(5,i),0).x;
    let scale=inverseSqrt(1.0+slope*slope);
    let axial=dot(p,cone.xyz);
    let radial=p-axial*cone.xyz;
    let delta=p-tool.xyz;
    let wall=delta-dot(delta,path.xyz)*path.xyz;
    let a=sense*(length(radial)-cone.w-slope*axial)*scale;
    let b=sense*(length(wall)-tool.w);
    if min(a,b)<=-3.0*r {return sharp;}
    if a > -r {
        let q=delta-sense*(a+r)*scale*(normalize(radial)-slope*cone.xyz);
        if sense*(length(cross(q,path.xyz))-tool.w)<=-r {return sharp;}
    }
    if b > -r {
        let q=p-sense*(b+r)*normalize(wall);
        if sense*(length(cross(q,cone.xyz))-cone.w-slope*dot(q,cone.xyz))*scale<=-r {return sharp;}
    }
    let best=spineDistance(rows,i,p,path);
    let d=sense*max(sense*sharp,min(min(best,2.0*r)-r,along));
    if advancing && d>0.0 {return max(0.0,d-0.00015);}
    return d;
}

// Match RollingBlend::apply. Keep the original plate (including the stop
// wall) as a constraint on the full envelope, never truncate its spine.
fn rollingBore(p:vec3f,radius:f32,major:vec4f,bore:vec4f,normal:vec3f,sharp:f32)->f32 {
    let height=dot(p,normal);
    let flat=p-height*normal;
    let a=major.w;
    let b=bore.w;
    if height>0.0 && length(cross(flat,bore.xyz))>=b {return sharp;}
    let radial=p-dot(p,bore.xyz)*bore.xyz;
    let rho=length(radial);
    if rho>=b {
        if height<=0.0 {return sharp;}
    } else if rho<1e-8 {
        if height<=0.0 {return sharp;}
    } else if dot(p+radial*(b/rho-1.0),normal)<=0.0 {return sharp;}

    // First-quadrant ellipse projection. Start below the Lagrange root
    // using the same monotone iteration as the Engine's ellipse evaluator.
    let x=abs(dot(flat,major.xyz));
    let y=abs(dot(flat,cross(normal,major.xyz)));
    let delta=(a-b)*(a+b);
    var uv=vec2f(1.0,0.0);
    if y<1e-7 {
        if delta>0.0 {
            let u=min(a*x/delta,1.0);
            uv=vec2f(u,sqrt(max(0.0,1.0-u*u)));
        }
    } else {
        var s=max(a*x-delta,b*y);
        for(var j=0;j<24;j++){
            let denom=vec2f(s+delta,s);
            uv=vec2f(a*x,b*y)/denom;
            let f=dot(uv,uv)-1.0;
            if abs(f)<2e-7 {break;}
            s+=0.5*f/dot(uv,uv/denom);
        }
    }
    return max(sharp,length(vec3f(vec2f(x,y)-vec2f(a,b)*uv,height))-radius);
}
