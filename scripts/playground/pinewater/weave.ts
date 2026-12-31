import * as THREE from 'three'

// Woven floor and bed coverings share a stepped mountain-star motif.
export function weave(quilt: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 768
  const c = canvas.getContext('2d')!
  const ivory = '#ffe3ae', pine = '#204649', gold = '#edaa51', rust = '#a63e2c'
  function rect(color: string, x: number, y: number, w: number, h: number) {
    c.fillStyle = color
    c.fillRect(x,y,w,h)
  }
  function star(x: number, y: number, size: number, color: string) {
    c.save()
    c.translate(x,y)
    c.scale(size/9,size/9)
    const rows = ['000010000','010111010','011111110','011101110','111000111']
    for(let j=0;j<9;j++) for(let i=0;i<9;i++)
      if(rows[Math.min(j,8-j)][i]==='1') rect(color,i-4.5,j-4.5,1.01,1.01)
    c.restore()
  }
  if(quilt) {
    for(let j=0;j<4;j++) for(let i=0;i<4;i++){
      const k=(i+j)%2 ? 0 : (i%2 ? 1 : 2)
      const x=i*192,y=j*192
      rect([rust,pine,ivory][k],x,y,192,192)
      star(x+96,y+96,145,[gold,ivory,rust][k])
      c.strokeStyle='#fff3cb99'
      c.setLineDash([6,4])
      c.strokeRect(x+5,y+5,182,182)
    }
  } else {
    ;[pine,gold,rust,ivory,pine,gold,pine,rust].forEach((color,i)=>{
      const d=[0,12,19,32,39,99,106,117][i]
      rect(color,d,d,768-2*d,768-2*d)
    })
    for(let s=0;s<4;s++){
      for(let i=0;i<12;i++) star(72+52*i,69,39,i%2?gold:ivory)
      c.translate(768,0)
      c.rotate(Math.PI/2)
    }
    for(let i=-1;i<=1;i++) {
      c.save()
      c.translate(384+i*171,384)
      c.scale(1,1.42)
      c.rotate(Math.PI/4)
      rect(gold,-89,-89,178,178)
      rect(pine,-81,-81,162,162)
      c.rotate(-Math.PI/4)
      star(0,0,130,ivory)
      c.restore()
    }
    for(const y of [187,581]) for(let i=0;i<6;i++) star(174+i*84,y,52,gold)
  }
  for(let j=0;j<768;j+=4) rect('#28160926',0,j,768,1)
  for(let i=0;i<768;i+=3) rect('#fff1cb20',i,0,1,768)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  return new THREE.MeshLambertMaterial({map})
}
