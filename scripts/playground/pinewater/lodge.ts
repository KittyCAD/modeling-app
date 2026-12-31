import * as THREE from 'three'
import { timber } from './surfaces'

// Board ends, edges and soil splash are measured in metres so one material
// works for both the heavy trusses and the narrow window trim.
export function cedar() {
  const wood = timber()
  const grain = wood.onBeforeCompile
  wood.onBeforeCompile = (shader, renderer) => {
    grain.call(wood, shader, renderer)
    const vary = 'varying vec4 vPlank; varying float vAboveGround;\n'
    shader.vertexShader =
      vary +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      vec3 n = abs(normal);
      vec2 faceSize = n.z > .5 ? sizeM.xy : n.x > .5 ? sizeM.yz : sizeM.xz;
      vec2 facePosition = n.z > .5 ? pM.xy : n.x > .5 ? pM.yz : pM.xz;
      vPlank = vec4(facePosition, faceSize*.5);
      vAboveGround = (instanceMatrix * vec4(position, 1.)).y;
    `
      )
    shader.fragmentShader =
      vary +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      #include <map_fragment>
      vec2 d = vPlank.zw - abs(vPlank.xy);
      float edge = min(d.x, d.y);
      float wide = max(fwidth(edge), .001);
      float seam = 1. - smoothstep(.001,.005+wide,edge);
      float pale = 1. - smoothstep(.001,.004+wide,abs(edge-.006));
      float stain = texture2D(map, vMapUv*vec2(3.,.35)).r;
      float damp = 1. - smoothstep(.05,.65,vAboveGround+.24*stain);
      diffuseColor.rgb *= (.83 + .23*stain) * (1. - .45*damp);
      diffuseColor.rgb *= 1. + (.17*pale - .44*seam)*min(1.,.014/wide);
    `
      )
  }
  return wood
}

// Thin reflective panes. Predominantly transparent straight on, picking up
// more sky at grazing angles. Keep the interior readable at dusk.
export function glazing() {
  const panes = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  panes.forceSinglePass = true
  panes.onBeforeCompile = (shader) => {
    const vary = 'varying vec3 vRay; varying vec3 vPaneNormal;\n'
    shader.vertexShader =
      vary +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      #include <project_vertex>
      vRay = (modelMatrix * instanceMatrix * vec4(position,1.)).xyz - cameraPosition;
      vPaneNormal = normalize(mat3(modelMatrix*instanceMatrix) * normal);
    `
      )
    shader.fragmentShader =
      vary +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      vec3 ray = normalize(vRay);
      vec3 reflected = reflect(ray,vPaneNormal);
      float f = pow(1.-clamp(abs(dot(ray,vPaneNormal)),0.,1.),3.);
      float sky = smoothstep(-.07,.16,reflected.y);
      vec3 cool = mix(vec3(.04,.075,.084),vec3(.55,.74,.83),sky);
      diffuseColor = vec4(cool,.17+.22*sky+.38*f);
    `
      )
  }
  return panes
}

export function workshopSign() {
  const canvas = document.createElement('canvas')
  canvas.width = 1536
  canvas.height = 300
  const c = canvas.getContext('2d')!
  const stain = c.createLinearGradient(0, 0, 0, 300)
  stain.addColorStop(0, '#321b12')
  stain.addColorStop(0.24, '#73412a')
  stain.addColorStop(0.7, '#562c1b')
  stain.addColorStop(1, '#3e2117')
  c.fillStyle = stain
  c.fillRect(0, 0, 1536, 300)

  // Bend the growth rings around knots in the same board on every load.
  let seed = 781
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (let i = 0; i < 800; i++) {
    const start = random() * 1900 - 370
    const end = start + 28 + random() * 360
    const row = random() * 300
    c.strokeStyle = random() < 0.47 ? 'rgba(255,185,105,.13)' : 'rgba(28,10,4,.22)'
    c.lineWidth = 0.5 + random() * 2
    c.beginPath()
    for (let x = start; x < end; x += 6) {
      let y = row + 3 * Math.sin(x / 74 + row / 26) + random()
      for (const [kx, ky] of [[252, 219], [1240, 72]]) {
        const dy = row - ky
        y += 1.7 * dy * Math.exp(-(((x - kx) / 58) ** 2 + (dy / 21) ** 2))
      }
      c.lineTo(x, y)
    }
    c.stroke()
  }

  // Gilt rules and a pair of tapered flourishes around each diamond.
  c.fillStyle = '#e6b16a'
  for (const y of [37, 263]) {
    c.fillRect(105, y - 2, 560, 4)
    c.fillRect(871, y - 2, 560, 4)
    c.save()
    c.translate(768, y)
    for (const side of [-1, 1]) {
      c.save()
      c.scale(side, 1)
      c.fill(new Path2D('M 21 0 Q 45 -10 104 0 Q 45 10 21 0'))
      c.restore()
    }
    c.fill(new Path2D('M -16 0 L 0 -11 L 16 0 L 0 11 Z'))
    c.restore()
  }
  c.textAlign = 'center'
  function carve(label: string, x: number, size: number, width: number) {
    c.font = 'bold ' + size + 'px Georgia, "Times New Roman", serif'
    const m = c.measureText(label)
    const baseline = 150 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2
    c.fillStyle = '#27140d'
    c.fillText(label, x + 3, baseline + 7, width)
    c.fillStyle = '#bd8146'
    c.fillText(label, x, baseline + 3, width)
    c.fillStyle = '#ffebba'
    c.fillText(label, x, baseline, width)
  }
  // Leave clear space on both sides of the divider at trail distance.
  carve('KCL', 298, 200, 350)
  carve('WORKSHOP', 1006, 175, 830)
  c.fillStyle = '#e6b16a'
  c.fill(new Path2D('M 532 118 L 550 150 L 532 182 L 514 150 Z'))
  for (let i = 0; i < 2600; i++) {
    c.fillStyle = 'rgba(74,36,16,.26)'
    c.fillRect(random() * 1536, random() * 300, random() * 7, random() * 2)
  }
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(4.1, 0.8),
    new THREE.MeshBasicMaterial({ map, toneMapped: false })
  )
  sign.name = 'KCL Workshop'
  return sign
}

export function concrete() {
  const slab = new THREE.MeshLambertMaterial()
  slab.onBeforeCompile = (shader) => {
    const vary = 'varying vec3 vSlab;\n'
    shader.vertexShader =
      vary +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      vSlab=(instanceMatrix * vec4(position,1.)).xyz;
    `
      )
    shader.fragmentShader =
      vary +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec2 p=vSlab.xz-vec2(5.5,-3.);
      vec2 cell=abs(fract(p/vec2(1.75,1.5)+.5)-.5);
      float fade=1.-smoothstep(.46,.5,max(cell.x,cell.y));
      float grain=fract(sin(dot(floor(p*230.),vec2(12.9898,78.233)))*43758.54);
      float cloud=sin(1.6*p.x+p.y+sin(4.*p.y))*cos(4.*p.y+7.*p.x);
      float dirt=1.-smoothstep(2.0,3.2,max(abs(p.x),-p.y));
      diffuseColor.rgb*=(.685 + .135*fade + .13*grain + .048*cloud)*(.58+.42*dirt);
    `
      )
  }
  return slab
}
