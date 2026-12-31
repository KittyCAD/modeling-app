import * as T from 'three'


const brass = 0xe8a346,
  iron = 0x303b42,
  cream = 0xffebba,
  cedar = 0x824126
const teal = 0x28746c
const turn = Math.PI / 2

// Bake the fittings into a single vertex-coloured mesh for each moving part.
function fittings() {
  const cube = new T.BoxGeometry().toNonIndexed()
  const cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 12).toNonIndexed()
  const ball = new T.IcosahedronGeometry(0.5, 0)
  const points: number[] = [],
    colours: number[] = []
  const v = new T.Vector3(),
    q = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0)
  const pos = new T.Vector3(),
    size = new T.Vector3(),
    tint = new T.Color()
  function put(shape: T.BufferGeometry, colour: number) {
    const p = shape.attributes.position
    tint.set(colour)
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).multiply(size).applyQuaternion(q).add(pos)
      points.push(v.x, v.y, v.z)
      colours.push(tint.r, tint.g, tint.b)
    }
  }
  function box(
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    roll = 0,
    shape: 'box' | 'round' | 'disc' | 'drum' = 'box'
  ) {
    q.setFromEuler(new T.Euler(shape === 'disc' ? turn : 0, 0, roll))
    pos.set(x, y, z)
    size.set(w, h, d)
    put(shape === 'box' ? cube : shape === 'round' ? ball : cylinder, c)
  }
  function rod(
    c: number,
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    w: number,
    diameter: number
  ) {
    const axis = new T.Vector3(u - x, v - y, w - z)
    pos.set(x, y, z).addScaledVector(axis, 0.5)
    size.set(diameter, axis.length(), diameter)
    q.setFromUnitVectors(up, axis.normalize())
    put(cylinder, c)
  }
  function panel(c: number, a: number[], b: number[], d: number[]) {
    tint.set(c)
    for (const p of [a, b, d, d, b, a]) {
      points.push(...p)
      colours.push(tint.r, tint.g, tint.b)
    }
  }
  function finish(scene: T.Scene, name: string, unlit = false) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(points, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colours, 3))
    geo.computeVertexNormals()
    const material = unlit
      ? new T.MeshBasicMaterial({ vertexColors: true })
      : new T.MeshLambertMaterial({ vertexColors: true })
    const mesh = new T.Mesh(geo, material)
    mesh.name = name
    scene.add(mesh)
    return mesh
  }
  return { box, rod, panel, finish }
}

// The flue, fire and small lamp halos share one transparent billboard pass.
function wisps(scene: T.Scene, lights: T.Vector3[]) {
  const centers: number[] = [],
    offsets: number[] = [],
    kinds: number[] = []
  function quad(x: number, y: number, z: number, type: number, phase: number) {
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      centers.push(x, y, z)
      offsets.push(u, v)
      kinds.push(type, phase)
    }
  }
  for (let i = 0; i < 19; i++) quad(-7.13, 5.89, -4.48, 0, i / 19)
  for (let i = 0; i < 23; i++)
    quad(-5 + 0.41 * Math.sin(i * 4), 0.49, -5.03, 1, i / 23)
  for (let i = 0; i < 11; i++)
    quad(-5 + 0.09 * (i - 5), 0.315, -5.27 + 0.06 * Math.cos(i * 4), 3, i / 11)
  for (const p of lights) quad(p.x, p.y, p.z, 2, 0)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(centers, 3))
  g.setAttribute('corner', new T.Float32BufferAttribute(offsets, 2))
  g.setAttribute('kind', new T.Float32BufferAttribute(kinds, 2))
  const time = { value: 0 }
  const m = new T.ShaderMaterial({
    uniforms: { time },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform float time;
      attribute vec2 kind,corner;
      varying vec2 uvw;
      varying vec4 shade;
      varying float fire;
      void main() {
        vec3 p=position;
        float r=.15;
        uvw=corner;
        fire=0.;
        float a=kind.y*44.;
        if(kind.x<.5) {
          float age=fract(kind.y+time*.147);
          float wind=sin(time*.67-2.8*age);
          p.y+=age*3.6;
          p.x+=age*(.19+2.9*age+.33*wind)+sin(6.*age+a)*age*.18;
          p.z+=age*(.31*cos(a)+wind*.36);
          r=.18+age*.77;
          shade=vec4(.94,.88,.79,.33*smoothstep(0.,.09,age)*(1.-smoothstep(.14,1.,age)));
        } else if(kind.x<1.5) {
          float age=fract(kind.y+time*(.74+.26*sin(a)));
          p.y+=age*.89;
          p.x+=.067*sin(age*6.+a);
          r=(.043+.021*cos(a))*(1.-age);
          shade=vec4(1.,.55,.08,1.-age);
        } else if(kind.x<2.5) {
          shade=vec4(1.,.53,.09,.36);
        } else {
          float h=.53+.16*cos(a+time*5.)+.095*sin(a*3.1-time*8.)+.145*cos(3.14*kind.y-1.57);
          uvw.y=.5+.5*corner.y;
          p.y+=uvw.y*h;
          p.x+=.075*uvw.y*sin(a+time*5.+4.*uvw.y)+.036*uvw.y*sin(7.*time+a*.57-10.*uvw.y);
          fire=1.;
          r=.177;
          shade=vec4(1.,.15,.01,1.);
        }
        vec4 view=modelViewMatrix*vec4(p,1.);
        view.xy+=corner*r*vec2(1.,1.-fire);
        gl_Position=projectionMatrix*view;
      }`,
    fragmentShader: `
      varying vec2 uvw;
      varying vec4 shade;
      varying float fire;
      void main(){
        float softness=max(0.,1.-dot(uvw,uvw));
        gl_FragColor=vec4(shade.rgb,shade.a*softness*softness);
        if(fire>.5){
          float t=uvw.y;
          float core=1.-abs(uvw.x)-t*.93;
          vec3 color=mix(vec3(1.,.093,.012),vec3(1.,.69,.095),smoothstep(0.,.67,core));
          gl_FragColor=vec4(color,smoothstep(-.17,.16,core)*(1.-smoothstep(.73,1.,t)));
        }
        #include <colorspace_fragment>
      }`,
  })
  const sprites = new T.Mesh(g, m)
  sprites.frustumCulled = false
  sprites.name = 'Chimney smoke, porch lights and rising embers'
  scene.add(sprites)
  return time
}

export function addHomestead(scene: T.Scene) {
  const trim = fittings(),
    bulbs = fittings(),
    vane = fittings()
  const { box, rod } = trim
  const lights: T.Vector3[] = []

  // A short catenary on either side of the porch keeps the doorway clear.
  for (const s of [-1, 1]) {
    const pin = (t: number) =>
      new T.Vector3(
        -5 + s * (1.55 + 2.22 * t),
        2.42 + 0.31 * t - 0.31 * 4 * t * (1 - t),
        1.49 - 0.94 * t
      )
    let last = pin(0)
    for (let i = 1; i <= 14; i++) {
      const p = pin(i / 14)
      rod(iron, last.x, last.y, last.z, p.x, p.y, p.z, 0.015)
      if (i % 2) {
        box(iron, p.x, p.y - 0.043, p.z, 0.036, 0.09, 0.036, 0, 'drum')
        bulbs.box(
          i % 4 === 1 ? 0xffde80 : 0xfff0b0,
          p.x,
          p.y - 0.119,
          p.z,
          0.099,
          0.125,
          0.099,
          0,
          'round'
        )
        lights.push(new T.Vector3(p.x, p.y - 0.119, p.z))
      }
      last = p
    }
    // Window baskets have a few longer trailing vines.
    for (let j = 0; j < 4; j++) {
      const x = -5 + s * (1.68 + 0.36 * j)
      const n = 3 + ((j * 3 + (s + 1)) % 4)
      for (let k = 0; k < n; k++) {
        const side = k % 2 ? 1 : -1
        box(
          k % 3 ? 0x528038 : 0x85a644,
          x + side * 0.032,
          0.914 - 0.067 * k,
          0.448,
          0.09,
          0.148,
          0.073,
          side * 0.66,
          'round'
        )
      }
    }
  }

  // Brass clock on the mantel. Both hands are fixed to the dial.
  box(cedar, -5, 1.68, -5.11, 0.68, 0.13, 0.25)
  box(cedar, -5, 1.94, -5.11, 0.58, 0.19, 0.58, 0, 'disc')
  box(brass, -5, 1.94, -5.006, 0.49, 0.037, 0.49, 0, 'disc')
  box(cream, -5, 1.94, -4.98, 0.433, 0.02, 0.433, 0, 'disc')
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    box(
      iron,
      -5 + 0.177 * Math.sin(a),
      1.94 + 0.177 * Math.cos(a),
      -4.965,
      0.016,
      0.039,
      0.014,
      -a
    )
  }
  rod(iron, -5, 1.94, -4.95, -4.91, 1.884, -4.95, 0.022)
  rod(iron, -5, 1.94, -4.95, -5.113, 2.052, -4.95, 0.014)
  box(brass, -5, 1.94, -4.943, 0.05, 0.04, 0.05, 0, 'disc')
  for (const s of [-1, 1]) {
    const x = -5 + s * 0.78
    box(brass, x, 1.642, -5.1, 0.21, 0.055, 0.21, 0, 'drum')
    box(brass, x, 1.75, -5.1, 0.058, 0.175, 0.058, 0, 'drum')
    box(brass, x, 1.85, -5.1, 0.14, 0.045, 0.14, 0, 'drum')
    box(cream, x, 1.96, -5.1, 0.088, 0.192, 0.088, 0, 'drum')
    bulbs.box(0xffcd5a, x, 2.09, -5.1, 0.05, 0.118, 0.05, 0, 'round')
    lights.push(new T.Vector3(x, 2.09, -5.1))
    rod(0x422d27, -5 - 0.44 * s, 0.39, -5.01, -5 - 0.44 * s, 0.39, -5.45, 0.135)
    rod(
      0x995636,
      -5 - 0.44 * s,
      0.39,
      -5.014,
      -5 - 0.44 * s,
      0.39,
      -4.998,
      0.103
    )
    rod(0x482822, -5 - 0.46 * s, 0.46, -5.09, -5 + 0.35 * s, 0.53, -5.27, 0.117)
  }

  rod(0x392428, -5.44, 0.391, -5.139, -4.56, 0.391, -5.139, 0.139)
  for (let i = 0; i < 19; i++) {
    bulbs.box(
      i % 2 ? 0xc84517 : 0xf7751c,
      -5.48 + 0.053 * i,
      0.346,
      -5.075 + 0.027 * Math.cos(i * 3),
      0.079,
      0.067,
      0.086,
      i * 0.72,
      'round'
    )
  }

  box(iron, 5.5, 2.056, -5.637, 1.63, 0.95, 0.102)

  // A hammered copper fish turns on the workshop roof ridge.
  box(iron, 5.5, 5.377, -0.38, 0.284, 0.134, 0.284, 0, 'drum')
  rod(iron, 5.5, 5.39, -0.38, 5.5, 6.39, -0.38, 0.052)
  for (const y of [5.6, 5.845, 6.33])
    box(brass, 5.5, y, -0.38, 0.14, 0.14, 0.14, 0, 'round')
  for (const a of [0.45, turn + 0.45]) {
    const x = 0.39 * Math.cos(a),
      z = 0.39 * Math.sin(a)
    rod(iron, 5.5 - x, 5.74, -0.38 - z, 5.5 + x, 5.74, -0.38 + z, 0.034)
  }
  vane.rod(iron, -0.84, 0, 0, 0.73, 0, 0, 0.038)
  vane.panel(brass, [-0.98, 0, 0], [-0.65, -0.13, 0], [-0.65, 0.13, 0])
  vane.box(0xce7131, 0, 0.226, 0, 0.99, 0.429, 0.16, 0, 'round')
  vane.panel(0xf4ad57, [0.29, 0.225, 0], [0.68, 0.427, 0], [0.68, 0.038, 0])
  vane.panel(0x9c5226, [-0.22, 0.36, 0], [0.14, 0.337, 0], [0.18, 0.55, 0])
  for (const s of [-1, 1])
    vane.box(iron, -0.28, 0.248, 0.061 * s, 0.066, 0.022, 0.066, 0, 'disc')
  for (let i = 0; i < 3; i++)
    vane.box(teal, 0.54 + i * 0.092, 0, 0, 0.074, 0.177, 0.037, -0.33)
  const fin = vane.finish(scene, 'Copper trout weathervane')
  fin.position.set(5.5, 5.935, -0.38)
  trim.finish(scene, 'Pinewater home and workshop fittings')
  bulbs.finish(scene, 'Warm porch bulbs', true)
  const clock = wisps(scene, lights)
  return (time: number, _camera: T.Camera) => {
    clock.value = time
    fin.rotation.y =
      -0.25 * Math.sin(0.67 * time) - 0.059 * Math.sin(1.47 * time)
  }
}
