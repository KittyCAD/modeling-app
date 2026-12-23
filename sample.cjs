const fs=require('fs'),{randomUUID,createHash}=require('crypto'),zip=require('jszip'),THREE=require('three')
const title='Pump flange',id='76405080-b631-4961-a896-d6b0d52074ee'
const files={'project.toml':'title = "Pump flange"\ndefault_file = "main.kcl"\n','main.kcl':fs.readFileSync('public/kcl-samples/flange/main.kcl'),'washer.step':fs.readFileSync('rust/kcl-lib/e2e/executor/inputs/mcmaster-parts/98017a257-washer.step'),'thumbnail.png':fs.readFileSync('public/kcl-samples/screenshots/flange.png')}
const shape=new THREE.Shape()
shape.absarc(0,0,58.74,0,2*Math.PI,false)
function hole(x,y,r){let p=new THREE.Path();p.absarc(x,y,r,0,Math.PI*2,true);shape.holes.push(p)}
hole(0,0,15.88)
for(let i=0;i<4;i++)hole(44.45*Math.cos(Math.PI*i/2),44.45*Math.sin(Math.PI*i/2),7.94)
const ring=new THREE.Shape();ring.absarc(0,0,29.37,0,2*Math.PI,false)
ring.holes.push(shape.holes[0])
const geom=[new THREE.ExtrudeGeometry(shape,{depth:15.875,bevelEnabled:false,curveSegments:40}),new THREE.ExtrudeGeometry(ring,{depth:3.26,bevelEnabled:false,curveSegments:40}).translate(0,0,15.875)]
const runs=[]
for(let i=0;i<2;i++){
const job=randomUUID(),directory='analysis/run-'+(1798032140000-i*3600000)+'-'+randomUUID()+'/'+job
runs.push({job,directory,files:[]})
let obj='',n=0
for(let mesh of geom){
let points=mesh.attributes.position
for(let j=0;j<points.count;j++){
const x=points.getX(j),y=points.getY(j),z=points.getZ(j)
const q=Math.min(1,Math.max(0, (.5+.27*x/50+.15*Math.sin(.11*y)+.15*z/20)*(1-.32*i)))
let col=new THREE.Color().setHSL((1-q)*.68,.94,.52)
obj+=['v',x,y,z,col.r,col.g,col.b].map(v=>typeof v==='number'?v.toFixed(5):v).join(' ')+'\n'
if(++n%3===0)obj+='f '+(n-2)+' '+(n-1)+' '+n+'\n'
}}
files[directory+'/von_mises.obj']=obj
files[directory+'/report.md']='# Flange load · '+(i?350:500)+' N (sample)\n\nIllustrative data for the local Highlights demo. No simulation was run.'
}
const project={id,title,access:{scope:'personal',can_edit:true,can_manage_organization:true},revision:'1',description:'Local demo',category_ids:[],updated_at:'2026-12-23T12:00:00Z',publication_status:'private',publication:{},files:Object.entries(files).map(([relative_path,body])=>({relative_path,file_role:'project_file',id:randomUUID(),byte_size:Buffer.byteLength(body),sha256:createHash('sha256').update(body).digest('hex')}))}
const archive=new zip()
for(const [key,data] of Object.entries(files))archive.file(key,data)
archive.generateAsync({type:'nodebuffer',compression:'DEFLATE'}).then(data=>fs.writeFileSync('public/highlights-demo.zip',data))
fs.writeFileSync('src/lib/highlightDemo/sample.json',JSON.stringify({project,runs},null,2))
