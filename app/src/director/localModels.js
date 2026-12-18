import * as T from 'three'
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js'
import { disposeTree } from './models.js'
import { clamp, xyz } from './document.js'
import { inspectRig, rigPlayer, packAnimation, validateMotion, compileMotion } from './rig.js'

const supported = new Set(['glb','gltf','fbx'])
const maxSize=100*1024*1024
const formats={glb:'GLB',gltf:'glTF',fbx:'FBX'}
export function modelFormat(file) {
  const fmt=file.name.split('.').at(-1).toLowerCase()
  if(!supported.has(fmt)) throw Error('请选择 GLB、glTF 或 FBX 文件。')
  if(!file.size || file.size>maxSize) throw Error('模型需小于等于 100 MB，且文件内容不能为空。')
  return fmt
}

// Content-addressed local bytes stay out of project JSON, undo snapshots and cloud sync.
async function storeModel(id,value) {
  if(!/^[a-f0-9]{64}$/.test(id)) throw Error('模型引用无效。')
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('walangx-director-models',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('files')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('files',value?'readwrite':'readonly')
      const store=tx.objectStore('files'), request=value?store.put(value,id):store.get(id)
      tx.oncomplete=()=>resolve(request.result)
      tx.onabort=()=>reject(tx.error || Error('本机模型储存失败，请检查剩余空间。'))
    })
  } finally {db.close()}
}

// Embedded buffers are decoded in memory. Desktop import does not issue network requests.
function configureLocalParser(parser) {
  const loadBuffer=parser.loadBuffer.bind(parser)
  parser.loadBuffer=async index=>{
    const def=parser.json.buffers[index]
    if(!def.uri) return loadBuffer(index)
    const raw=atob(def.uri.slice(def.uri.indexOf(',')+1))
    if(raw.length!==def.byteLength) throw Error('几何数据长度不符，请检查源文件。')
    const data=new Uint8Array(raw.length)
    for(let i=0;i<raw.length;i++) data[i]=raw.charCodeAt(i)
    return data.buffer
  }
  parser.textureLoader=new T.TextureLoader(parser.options.manager)
  return {name:'WalangxLocalBuffers'}
}
export function prepareGltf(bytes,format) {
  let jsonBytes=bytes
  if(format==='glb') {
    const view=new DataView(bytes)
    if(bytes.byteLength<20 || view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 || view.getUint32(16,true)!==0x4e4f534a) throw Error('请选择有效的 GLB 2.0 模型。')
    jsonBytes=new Uint8Array(bytes,20,view.getUint32(12,true))
  }
  const json=JSON.parse(new TextDecoder().decode(jsonBytes))
  for(const entry of [...(json.buffers||[]),...(json.images||[])]) {
    if(entry.uri && !/^data:(application\/(octet-stream|gltf-buffer)|image\/(png|jpeg|webp));base64,/i.test(entry.uri)) throw Error('模型引用了外部资源，请先打包为内嵌贴图和几何数据的 GLB。')
  }
  if(json.extensionsRequired?.some(n=>['KHR_draco_mesh_compression','KHR_texture_basisu','EXT_meshopt_compression'].includes(n))) throw Error('请导出未使用 Draco、Meshopt 或 KTX2 压缩的模型。')
}
export async function parseModel(bytes,format) {
  if(!supported.has(format) || !bytes.byteLength || bytes.byteLength>maxSize) throw Error('模型格式或大小不受支持。')
  const manager=new T.LoadingManager(), temporary=new Set()
  let done, hadError=false, pending=false, root
  const ready=new Promise(resolve=>{done=resolve})
  manager.onStart=()=>{pending=true};manager.onLoad=done;manager.onError=()=>{hadError=true}
  manager.setURLModifier(url=>{
    if(url.startsWith('blob:')) {temporary.add(url);return url}
    if(url.startsWith('data:')) return url
    throw Error('模型包含外部纹理，请先将贴图嵌入模型。')
  })
  try {
    if(format==='fbx') {
      if(!new TextDecoder().decode(new Uint8Array(bytes,0,Math.min(20,bytes.byteLength))).startsWith('Kaydara FBX Binary')) throw Error('请使用二进制 FBX 模型。')
      const {FBXLoader}=await import('three/addons/loaders/FBXLoader.js')
      root=new FBXLoader(manager).parse(bytes,'')
    } else {
      prepareGltf(bytes,format)
      const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js')
      root=(await new GLTFLoader(manager).register(configureLocalParser).parseAsync(bytes,'')).scene
    }
    if(pending) await ready
    if(hadError) throw Error('贴图读取失败，请检查模型的内嵌资源。')
    const stats=measureModel(root)
    return {root,...stats}
  } catch(e) {
    if(root) releaseTemplate(root)
    const detail=String(e.message||'').slice(0,180).replace(/data:.*$/i,'内嵌数据').replace(/blob:.*$/i,'内嵌资源')
    throw Error(`${formats[format]} 导入失败。${detail}`)
  } finally { for(const uri of temporary) URL.revokeObjectURL(uri) }
}
export function measureModel(root) {
  const remove=[]
  let vertices=0
  root.traverse(child=>{
    if(child.isLight || child.isCamera) remove.push(child)
    if(child.isMesh) {
      const geo=child.geometry
      vertices+=(geo.getAttribute('position')?.count || 0)*(child.isInstancedMesh?child.count:1)
      if(geo.getAttribute('position') && !geo.getAttribute('normal')) geo.computeVertexNormals()
    }
  })
  remove.forEach(child=>child.removeFromParent())
  if(!vertices) throw Error('模型中没有可显示的网格。')
  if(vertices>3_000_000) throw Error('模型超过 300 万顶点，请先简化网格。')
  root.updateMatrixWorld(true)
  const box=new T.Box3().setFromObject(root,true),size=box.getSize(new T.Vector3()),center=box.getCenter(new T.Vector3())
  const length=Math.max(size.x,size.y,size.z)
  if(!Number.isFinite(length) || length<1e-6) throw Error('模型尺寸无效。')
  // Respect meter-sized objects, with a usable initial framing for CAD files in cm/mm.
  const factor=length<.05 || length>8 ? 1.6/length : 1
  const dims=size.toArray().map(n=>Math.max(.001,+((n*factor).toFixed(4))))
  return {vertices,dimensions:xyz(...dims),bottom:xyz(center.x,box.min.y,center.z),factor}
}
function releaseTemplate(root) {
  const textures=new Set()
  root.traverse(o=>{
    if(o.material) for(const mat of [o.material].flat()) for(const v of Object.values(mat)) if(v?.isTexture) textures.add(v)
  })
  for(const texture of textures) {texture.dispose(); texture.image?.close?.()}
  disposeTree(root)
}

// Each instance has its own materials. Geometry and texture data belong to the template.
export function instantiateModel(asset,obj,resolveMotion=()=>null) {
  const instance=cloneRig(asset.root),root=new T.Group(), fit=new T.Group(), offset=new T.Group()
  root.userData.id=obj.id; root.userData.imported=true
  if(obj.type==='actor') root.userData.pose=rigPlayer(instance,resolveMotion)
  const originals=new Map()
  const duplicate=source=>{
    const mat=source.clone()
    originals.set(mat,{color:mat.color?.clone(),opacity:mat.opacity,transparent:mat.transparent,depthWrite:mat.depthWrite})
    return mat
  }
  instance.traverse(node=>{
    delete node.userData.id
    if(!node.isMesh) return
    node.castShadow=node.receiveShadow=true
    node.material=Array.isArray(node.material)?node.material.map(duplicate):duplicate(node.material)
  })
  offset.position.copy(asset.bottom).negate()
  offset.add(instance);fit.add(offset);root.add(fit)
  root.userData.syncModel=data=>{
    for(const k of ['x','y','z']) fit.scale[k]=asset.factor*(data.dimensions[k]/asset.dimensions[k])
    for(const [mat,initial] of originals) {
      if(initial.color) mat.color.copy(initial.color).multiply(new T.Color(data.color))
      mat.opacity=clamp(initial.opacity*data.opacity,0,1)
      const blend=initial.transparent || mat.opacity<1
      if(mat.transparent!==blend) { mat.transparent=blend; mat.needsUpdate=true }
      mat.depthWrite=initial.depthWrite && data.opacity>=1
    }
  }
  return root
}
export function createModelLibrary() {
  const assets=new Map(),loading=new Map()
  let closed=false
  async function load(file,expectedId,asCharacter=false) {
    const format=modelFormat(file), bytes=await file.arrayBuffer()
    if(asCharacter && format!=='fbx') throw Error('角色需要带蒙皮的二进制 FBX。')
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    const id=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
    if(expectedId && expectedId!==id) throw Error('原始模型不匹配，请选择原文件。')
    if(!assets.has(id)) {
      const parsed=await parseModel(bytes,format)
      try {
        if(closed) throw Error('工作区已关闭。')
        if(asCharacter) inspectRig(parsed.root)
        await storeModel(id,{format,bytes})
        if(closed) throw Error('工作区已关闭。')
        assets.set(id,parsed)
      } catch(err) { releaseTemplate(parsed.root); throw err }
    }
    const entry=assets.get(id)
    const asset={label:file.name.replace(/\.[^.]+$/,'').slice(0,60)||'导入模型',type:'local-model',modelId:id,format,dimensions:entry.dimensions,vertices:entry.vertices}
    if(asCharacter) Object.assign(asset,{type:'actor',rig:inspectRig(entry.root),height:entry.dimensions.y})
    return asset
  }
  async function saveMotion(data,expectedId) {
    const raw=validateMotion(data)
    const bytes=new TextEncoder().encode(JSON.stringify(raw))
    if(bytes.length>maxSize) throw Error('动作备份超过 100 MB，请缩短片段。')
    const digest=await crypto.subtle.digest('SHA-256',bytes)
    const id=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
    if(expectedId && expectedId!==id) throw Error('请重新选择原来的动作或对应备份。')
    await storeModel(id,{format:'motion',raw})
    if(closed) throw Error('工作区已关闭。')
    assets.set(id,{raw,compiled:compileMotion(raw)})
    return {id,duration:raw.duration,name:raw.name,bones:raw.tracks.length,hasRoot:raw.tracks.some(t=>t.field==='position')}
  }
  async function readMotions(file) {
    if(!file?.size || file.size>maxSize) throw Error('请选择小于等于 100 MB 的动作文件。')
    if(/\.json$/i.test(file.name)) return [validateMotion(JSON.parse(await file.text()))]
    const bytes=await file.arrayBuffer()
    if(!/\.fbx$/i.test(file.name) || !new TextDecoder().decode(bytes.slice(0,20)).startsWith('Kaydara FBX Binary')) throw Error('请选择二进制 FBX 动作或动作备份。')
    const {FBXLoader}=await import('three/addons/loaders/FBXLoader.js')
    const manager=new T.LoadingManager()
    manager.setURLModifier(()=>{throw Error('请使用不带外部贴图的 FBX 动作。')})
    const loader=new FBXLoader(manager)
    const root=loader.parse(bytes,'')
    try {
      if(!root.animations.length) throw Error('没有动画轨道，请检查 FBX 文件。')
      return root.animations.map(packAnimation)
    } finally {releaseTemplate(root)}
  }
  async function restore(id) {
    if(assets.has(id) || closed) return
    if(!loading.has(id)) loading.set(id,(async()=>{
      const data=await storeModel(id)
      if(!data) throw Error('本机缺少素材文件。')
      if(data.format==='motion') {
        const raw=validateMotion(data.raw)
        if(!closed) assets.set(id,{raw,compiled:compileMotion(raw)})
        return
      }
      const parsed=await parseModel(data.bytes,data.format)
      if(closed) releaseTemplate(parsed.root)
      else assets.set(id,parsed)
    })().finally(()=>loading.delete(id)))
    return loading.get(id)
  }
  return {load,restore,saveMotion,readMotions,has:id=>assets.has(id),get:id=>assets.get(id),
    dispose(){closed=true;for(const {root} of assets.values()) if(root) releaseTemplate(root);assets.clear()}}
}
