import * as T from 'three'
import { seedRandom } from '@src/lib/playground/world'

const skyVertex = `
  varying vec3 pos;
  void main() {
    pos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`
const skyFragment = `
  varying vec3 pos;
  void main() {
    vec3 dir = normalize(pos);
    float height = max(dir.y, 0.);
    vec3 sunDir = normalize(vec3(-0.64,0.22,-1.));
    float d = length(dir - sunDir);
    vec3 sky = mix(vec3(1.,0.74,0.42), vec3(0.23,0.66,0.83), smoothstep(-.04,.34,height));
    sky = mix(sky, vec3(0.038,0.27,0.56),smoothstep(.17,.8,height));
    sky = mix(sky,vec3(1.,.8,.41),exp(-3.8*d));
    sky += vec3(1.,.56,.23)*exp(-9.*d);
    sky += (1.-smoothstep(.044,.046,d))*vec3(1.,.96,.74);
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
  uniform float time;
  float hash(vec2 p) {
    vec3 u = fract(p.xyx * vec3(.1031, .1030, .0973));
    u += dot(u, u.yzx+33.33);
    return fract((u.x + u.y) * u.z);
  }
  float noise(vec2 v){
    vec2 i = floor(v);
    vec2 f = fract(v);
    f = f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);
  }
  void main(){
    vec3 dir = normalize(pos - cameraPosition);
    vec2 coord = pos.xz;
    float l = length(pos - cameraPosition);
    vec2 p = vec2(coord.x*.68+coord.y*.73,coord.y*.68-coord.x*.73);
    float wave = noise(p * vec2(1.1,4.1) + vec2(.26*time,-time*.45)) + noise(coord * vec2(3.9,2.1) + vec2(-.39*time,-.34*time))*.56;
    float ripples = smoothstep(.96,1.26,wave);
    vec3 color = mix(vec3(.015,.23,.24), vec3(.13,.62,.57), smoothstep(.24,.6,-dir.y));
    color += .065 * noise(coord*.52+time*.06);
    color = mix(color, vec3(.32,.65,.75), smoothstep(-.35,.05,dir.y)*(.54+wave*.19));
    color += vec3(.15,.25,.28) * ripples;
    float theta = abs(dot(dir.xz,vec2(.843,-.54)));
    float glare = (1.-smoothstep(.0,.26,theta))*max(0., -dir.z);
    color += (glare*.65 + .12) * vec3(1.,.84,.59)*smoothstep(1.03,1.3,wave);
    color += vec3(1.,.66,.29)*glare*glare*(.29+2.5*ripples);
    color = mix(color, vec3(.83,.81,.61),smoothstep(33.,105.,l)*.7);
    gl_FragColor = vec4(color,1.);
    #include <colorspace_fragment>
  }`

export function addLake(scene: T.Scene) {
  const rand = seedRandom()
  const sky = new T.Mesh(
    new T.SphereGeometry(200, 32, 16),
    new T.ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      side: T.BackSide,
      depthWrite: false,
    })
  )
  sky.renderOrder = -10
  scene.add(sky)
  const water = new T.Mesh(
    new T.PlaneGeometry(350, 350),
    new T.ShaderMaterial({
      vertexShader: waterVertex,
      fragmentShader: waterFragment,
      uniforms: { time: { value: 0 } },
    })
  )
  water.rotation.x = -Math.PI / 2
  water.position.y = -0.24
  scene.add(water)
  const birds = new T.BufferGeometry()
  const coords = new T.BufferAttribute(new Float32Array(6 * 12), 3)
  birds.setAttribute('position', coords)
  const flock = new T.LineSegments(
    birds,
    new T.LineBasicMaterial({ color: 0x254454 })
  )
  flock.frustumCulled = false
  scene.add(flock)
  const group = Array.from({ length: 6 }, (_, i) => [
    1.8 * i,
    0.5 * rand(),
    Math.abs(i - 3) * 1.2 + rand(),
  ])
  return (time: number, camera: T.Camera) => {
    sky.position.copy(camera.position)
    water.material.uniforms.time.value = time
    flock.position.set(
      -27 + 13 * Math.sin(0.065 * time),
      8 + Math.sin(time * 0.25),
      -29 + 12 * Math.cos(0.065 * time)
    )
    flock.rotation.y = -0.065 * time
    group.forEach(([x, y, z], i) => {
      const flap = 0.18 * Math.sin(time * 4 + i * 1.8)
      coords.setXYZ(4 * i, x, y + flap, z - 0.34)
      coords.setXYZ(4 * i + 1, x + 0.12, y, z)
      coords.setXYZ(4 * i + 2, x + 0.12, y, z)
      coords.setXYZ(4 * i + 3, x, y + flap, z + 0.34)
    })
    coords.needsUpdate = true
  }
}
