import * as T from 'three'
import { seedRandom, shore, type Wall } from './world'

function texture(data: Uint8Array, w: number, h: number) {
  const map = new T.DataTexture(data, w, h)
  map.colorSpace = T.SRGBColorSpace
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

const clamp = (v: number) => Math.min(1, Math.max(0, v))

// Bake in metres. A separate stream keeps the forest layout independent of detail.
export function meadow(paths: number[][], walls: Wall[]) {
  const random = seedRandom()
  const scale = 32, w = 44 * scale, h = 38 * scale
  const pixels = new Uint8ClampedArray(w * h * 4)
  const wear = new Uint8Array(w * h)
  const shade = new Uint8Array(w * h)
  function stamp(field: Uint8Array, x: number, z: number, radius: number,
    strength: number, dx = 0, dz = 0) {
    const a = (x + 14) * scale, b = (z + 11) * scale
    const r = radius * scale
    dx *= scale
    dz *= scale
    for (let j = Math.max(0, Math.floor(b-dz-r)); j < Math.min(h,b+dz+r); j++) {
      const v = Math.max(0, Math.abs(j-b)-dz)
      for (let i = Math.max(0, Math.floor(a-dx-r)); i < Math.min(w,a+dx+r); i++) {
        const u = Math.max(0, Math.abs(i-a)-dx)
        const t = 1 - (u*u + v*v)/(r*r)
        const k = j*w+i
        if (t > 0) field[k] = Math.max(field[k], strength*t)
      }
    }
  }
  for (const [x,z,width] of paths) stamp(wear,x,z,width+0.27,255)
  for (const {minX,maxX,minZ,maxZ} of walls) {
    const x = (minX+maxX)/2, z = (minZ+maxZ)/2
    const dx = (maxX-minX)/2, dz = (maxZ-minZ)/2
    stamp(shade,x,z,0.75,46,dx,dz)
    stamp(shade,x,z,0.28,98,dx,dz)
    if (dx < 0.3 && dz < 0.3) stamp(shade,x,z,1.65,36)
  }
  stamp(shade,-5,0.75,0.45,96,1.55,0.74)
  for (const z of [4.04,6.36]) stamp(shade,11.5,z,0.32,90,0.24,0.19)

  // Several lengths of variation, from patches of dry turf down to grit.
  const grid = Float32Array.from({length: 65536}, () => random()-0.5)
  function noise(x: number, y: number) {
    const i = Math.floor(x), j = Math.floor(y)
    const a = x-i, b = y-j, k = i+j*257
    return (1-b)*((1-a)*grid[k&65535]+a*grid[(k+1)&65535]) +
      b*((1-a)*grid[(k+257)&65535]+a*grid[(k+258)&65535])
  }
  for (let j=0; j<h; j++) {
    const bank = shore(j/scale-11)
    for (let i=0; i<w; i++) {
      const k = j*w+i
      const patch = noise(i/63,j/63), tuft = noise(i/9,j/9)
      const grain = random()-0.5
      const edge = tuft*0.28 + grain*0.15 + patch*0.3
      const sand = clamp(1.25-(i/scale-14-bank)*0.87+edge)
      const track = wear[k]/255
      const soil = Math.max(sand,clamp((track-0.15+edge)*2.6))
      const light = patch*35 + tuft*20 + grain*24 + (grain>0.46 ? 14 : 0)
      const sun = (1-shade[k]/255) * (1-0.08*(1-track)*soil)
      const dust = track*20 + sand*10
      pixels[k*4] = ((137+patch*31)*(1-soil)+(183+dust)*soil+light)*sun
      pixels[k*4+1] = ((163+tuft*9)*(1-soil)+(139+dust)*soil+light)*sun
      pixels[k*4+2] = ((78-patch*12)*(1-soil)+(89+dust)*soil+light*0.78)*sun
      pixels[k*4+3] = 255
    }
  }
  const map = texture(new Uint8Array(pixels.buffer),w,h)
  map.repeat.set(1/44,-1/38)
  map.offset.set(14/44,11/38)
  return map
}

// Grain follows the longest local axis and keeps its scale across instanced boards.
export function timber() {
  const random = seedRandom()
  const w = 512, h = 256
  const pixels = new Uint8ClampedArray(w*h*4)
  const fibres = Array.from({length:h}, () => random()*22)
  for (let j=0;j<h;j++) for (let i=0;i<w;i++) {
    const x = i*Math.PI*2/w, y = j*Math.PI*2/h
    const bend = Math.sin(x*2+y*3)+0.45*Math.sin(x*5-y*7)
    const ring = Math.sin(y*19+bend*1.7+2*Math.sin(y*4))
    const value = 244 - fibres[(j+256+Math.round(bend))%256] -
      22*Math.max(0,ring)**5 + random()*10
    pixels.set([value,value,value,255],4*(j*w+i))
  }
  const map = texture(new Uint8Array(pixels.buffer),w,h)
  map.wrapS = map.wrapT = T.RepeatWrapping
  const material = new T.MeshLambertMaterial({map})
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec3 sizeM = vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
      vec3 pM = position * sizeM;
      vec2 board = sizeM.y > max(sizeM.x,sizeM.z) ? vec2(pM.y,pM.x+pM.z)
        : sizeM.z > sizeM.x ? vec2(pM.z,pM.x+pM.y) : vec2(pM.x,pM.y+pM.z);
      vMapUv = board / vec2(3.6,0.75) + instanceMatrix[3].xy * vec2(0.39,0.73) + instanceMatrix[3].z * 0.53;
    `)
  }
  return material
}
