import * as T from 'three'

// The sun sits over the saddle between the two peaks west of the pier.
// Share both the direction and the noise field across sky and water.
const light = `
  const vec3 sun = vec3(-1., .285, .565);
  uniform float time;
  float hash(vec2 p) {
    vec3 u = fract(p.xyx * vec3(.1031, .1030, .0973));
    u += dot(u, u.yzx+33.33);
    return fract((u.x + u.y) * u.z);
  }
  float noise(vec2 v){
    vec2 i = floor(v), f = fract(v);
    f = f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
  }`
const skyVertex = `
  varying vec3 pos;
  void main() {
    pos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`
const skyFragment = `
  varying vec3 pos;
  ${light}
  void main() {
    vec3 dir = normalize(pos);
    float h = max(dir.y, 0.);
    float d = length(dir-normalize(sun));
    vec3 honey = vec3(1.,.63,.29);
    vec3 sky = mix(vec3(1.,.79,.57), vec3(.16,.43,.71), smoothstep(.02,.41,h));
    sky = mix(sky,vec3(.043,.176,.39),smoothstep(.25,.86,h));
    sky = mix(sky, honey, exp(-2.85*d));
    vec2 p = dir.xz / (h+.12)*vec2(2.,3.)+vec2(.0035*time,.001*time);
    p+=noise(p*.63+2.)*.48;
    float streaks = noise(p)*.53+noise(p*2.3)*.26+noise(p*5.1)*.12+noise(p*11.7)*.054+noise(p*27.)*.036;
    float veil = smoothstep(.46,.75,streaks)*smoothstep(.045,.23,h);
    sky = mix(sky,mix(vec3(1.,.88,.7),honey,.4),.6*veil);
    sky += vec3(1.,.48,.14)*exp(-7.*d) + vec3(1.,.7,.22)*exp(-24.*d);
    sky += (1.-smoothstep(.022,.024,d))*vec3(1.,.96,.84);
    gl_FragColor = vec4(sky,1.);
    #include <colorspace_fragment>
  }`

const waterVertex = `
  varying vec3 pos;
  void main() {
    pos = (modelMatrix * vec4(position,1.)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(pos,1.);
  }`
const waterFragment = `
  varying vec3 pos;
  ${light}
  uniform vec4 hull;
  uniform float swimming;
  uniform mat4 reflection;
  uniform sampler2D lakeMap;
  float bank(float z) {
    return -11.+.75*sin(z*.42)+.4*cos(z*.85);
  }
  void main(){
    vec3 dir = normalize(pos-cameraPosition);
    float dist = length(pos-cameraPosition);
    vec2 p = pos.xz;
    float offshore = max(max(bank(p.y)-p.x,p.x-30.),max(-11.-p.y,p.y-27.));
    float falloff = 1.-smoothstep(7.,36.,dist);
    // Capillary waves moving across longer wind ripples. Screen derivatives
    // suppress wavelengths too short to resolve on the opposite bank.
    vec2 q = vec2(.68*p.x+.73*p.y, .68*p.y-.73*p.x);
    float swell = noise(q*vec2(.93,4.2)+vec2(.22,-.62)*time)-.5;
    float chop = noise(p*vec2(5.4,2.)+vec2(-.81,-.26)*time)-.5;
    float ripple = noise(p*vec2(11.,4.1)+vec2(.87,.3)*time)-.5;
    float fine = (noise(q*vec2(7.2,24.)+vec2(1.3,-.93)*time)-.5)*falloff;
    float amplitude = mix(.3,1.,falloff)*(1.-.68*smoothstep(.05,.45,length(fwidth(p))));
    float wave = (swell+.6*chop+.46*ripple+.39*fine)*amplitude;
    vec2 normal = vec2(.66*chop-.68*swell-.5*fine,wave)*.12;
    float radius = length(p-cameraPosition.xz);
    float rings = swimming*(1.-smoothstep(.24,1.6,radius))
                *sin(23.*radius-6.*time+1.8*wave);
    normal += .14*rings*(p-cameraPosition.xz)/max(.01,radius);
    vec3 N=normalize(vec3(normal.x,1.,normal.y));
    vec4 projected=reflection*vec4(pos,1.);
    vec2 uv=projected.xy/projected.w*.5+.5;
    vec2 bend=vec2(.026*normal.x+.009*ripple,.089*wave);
    float dock = length(max(abs(p-vec2(-15.,6.))-vec2(4.9,1.15),vec2(0.)));
    vec2 local=p-hull.xy;
    float fore=dot(local,hull.zw);
    float crosswise=dot(local,vec2(hull.w,-hull.z));
    float wake=abs(crosswise+.035*wave)+.13*fore*fore;
    uv+=bend*smoothstep(.01,.85,min(min(dock,wake),offshore));
    vec3 reflected=texture2D(lakeMap,clamp(uv,.003,.997)).rgb;
    float depth=smoothstep(.2,5.3,offshore+1.1*noise(.5*p));
    float angle=clamp(dot(-dir,N),0.,1.);
    float fresnel=.082+.88*pow(1.-angle,2.45);
    vec3 tint = mix(vec3(.012,.103,.115),vec3(.024,.247,.222),smoothstep(.12,.9,-dir.y));
    float gravel=noise(p*12.)+.6*noise(p*25.);
    tint=mix(vec3(.129,.192,.104)*(.6+.5*gravel),tint,depth);
    tint*=.77+.24*noise(p*.81+wave*.44)+.12*noise(.41*p);
    vec3 color=mix(tint,reflected,fresnel);
    vec3 R=reflect(dir,N);
    float sunray=max(dot(normalize(sun),R),0.);
    float sparks=pow(sunray,1370.);
    color+=vec3(1.,.71,.32)*(pow(sunray,25.)*.092+pow(sunray,165.)*.39+sparks*4.);
    color*=.61+.39*smoothstep(.01,1.16,dock+.09*wave);
    color*=.81+.19*smoothstep(.15,1.,offshore+wave*.3);
    color*=.45+.55*smoothstep(.42,.95,wake);
    color+=vec3(.23,.26,.19)*(1.-smoothstep(.012,.035,abs(wake-.49)))*smoothstep(.04,.31,wave);
    color+=vec3(.18,.32,.31)*smoothstep(.54,.98,rings);
    gl_FragColor = vec4(max(vec3(0.),color),1.);
    #include <colorspace_fragment>
  }`

// Reflect the current camera in the water plane. Reproject the last frame
// between refreshes so a quick mouse turn doesn't drag the shoreline.
function mirrorPass(scene: T.Scene, renderer: T.WebGLRenderer) {
  const target = new T.WebGLRenderTarget(768, 432, { type: T.HalfFloatType })
  const mirror = new T.PerspectiveCamera()
  const vp = new T.Matrix4(),
    front = new T.Vector3(),
    point = new T.Vector3()
  const frustum = new T.Frustum(),
    matrix = new T.Matrix4()
  const bounds = new T.Box3(
    new T.Vector3(-72, -0.245, -72),
    new T.Vector3(72, -0.23, 72)
  )
  const plane = new T.Plane(),
    clip = new T.Vector4(),
    q = new T.Vector4()
  const y = -0.24
  let last = -1
  function draw(camera: T.Camera, time: number, water: T.Mesh, sky: T.Mesh) {
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(
      matrix.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse
      )
    )
    water.visible = frustum.intersectsBox(bounds)
    if (!water.visible) return
    camera.getWorldDirection(point)
    point.y *= -1
    if (
      time >= last &&
      time - last < 1 / 25 &&
      front.dot(point) > 0.9985 &&
      Math.abs(mirror.position.x - camera.position.x) < 0.2 &&
      Math.abs(mirror.position.z - camera.position.z) < 0.2 &&
      Math.abs(2 * y - mirror.position.y - camera.position.y) < 0.1
    )
      return
    last = time
    front.copy(point)
    mirror.position.copy(camera.position)
    mirror.position.y = 2 * y - camera.position.y
    mirror.up.set(0, 1, 0).applyQuaternion(camera.quaternion)
    mirror.up.y *= -1
    mirror.lookAt(point.add(mirror.position))
    mirror.updateMatrixWorld()
    const proj = mirror.projectionMatrix.copy(camera.projectionMatrix)
    const p = proj.elements
    // Slight overscan gives the displaced sample some room around the edges.
    p[0] *= 0.91
    p[5] *= 0.88
    vp.multiplyMatrices(proj, mirror.matrixWorldInverse)
    // Oblique near plane clips a submerged hull and the underside of the bank.
    plane.normal.set(0, 1, 0)
    plane.constant = -y
    plane.applyMatrix4(mirror.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
    q.set(
      (Math.sign(clip.x) + p[8]) / p[0],
      (Math.sign(clip.y) + p[9]) / p[5],
      -1,
      (1 + p[10]) / p[14]
    )
    clip.multiplyScalar(2 / clip.dot(q))
    p[2] = clip.x
    p[6] = clip.y
    p[10] = clip.z + 1
    p[14] = clip.w
    mirror.projectionMatrixInverse.copy(proj).invert()
    const prev = renderer.getRenderTarget(),
      dirty = renderer.shadowMap.needsUpdate
    water.visible = false
    sky.position.copy(mirror.position)
    renderer.shadowMap.needsUpdate = false
    renderer.setRenderTarget(target)
    try {
      renderer.render(scene, mirror)
    } finally {
      renderer.setRenderTarget(prev)
      renderer.shadowMap.needsUpdate = dirty
      sky.position.copy(camera.position)
      water.visible = true
    }
  }
  return { draw, texture: target.texture, vp, dispose: () => target.dispose() }
}

export function addLake(scene: T.Scene, renderer: T.WebGLRenderer) {
  const mirror = mirrorPass(scene, renderer)
  const clock = { value: 0 }

  const sky = new T.Mesh(
    new T.SphereGeometry(200, 32, 16),
    new T.ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      uniforms: { time: clock },
      side: T.BackSide,
      depthWrite: false,
    })
  )
  sky.renderOrder = 5
  scene.add(sky)
  const hull = new T.Vector4(-16, 8.35, 1, 0)
  let boat: T.Object3D | undefined
  const water = new T.Mesh(
    new T.PlaneGeometry(350, 350),
    new T.ShaderMaterial({
      vertexShader: waterVertex,
      fragmentShader: waterFragment,
      uniforms: {
        time: clock,
        hull: { value: hull },
        swimming: { value: 0 },
        lakeMap: { value: mirror.texture },
        reflection: { value: mirror.vp },
      },
    })
  )
  water.material.addEventListener('dispose', mirror.dispose)
  water.rotation.x = -Math.PI / 2
  water.position.y = -0.24
  water.userData.castSurface = 'water'
  scene.add(water)
  return (time: number, camera: T.Camera) => {
    sky.position.copy(camera.position)
    boat ??= scene.getObjectByName('Dockside canoe')
    if (boat)
      hull.set(
        boat.position.x,
        boat.position.z,
        Math.cos(boat.rotation.y),
        -Math.sin(boat.rotation.y)
      )
    water.material.uniforms.swimming.value = camera.userData.swimming ? 1 : 0
    clock.value = time
    mirror.draw(camera, time, water, sky)
  }
}
