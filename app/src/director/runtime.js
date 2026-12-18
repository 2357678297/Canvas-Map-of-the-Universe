import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { cameraFor, createObject, evaluateObject, outputSize, xyz, axes, clamp } from './document.js'
import { model, updateModel, disposeTree } from './models.js'
import { createPathOverlay } from './pathOverlay.js'
import { createModelLibrary, instantiateModel } from './localModels.js'
import { requiredAssets } from './resources.js'

const { degToRad, radToDeg } = T.MathUtils
const vector = v => xyz(...v.toArray().slice(0,3).map(n => +n.toFixed(4)))
const point = v => new T.Vector3().copy(v)
const fieldByTool = { translate: 'position', rotate: 'rotation', scale: 'scale' }

// One GL context per open session. Monitor and encoder share the same clean pass.
export function createRuntime(canvas, monitor, callbacks) {
  const renderer = new T.WebGLRenderer({ canvas, antialias:true, alpha:false })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  const scene = new T.Scene(), helpers = new T.Group(), roots = new Map()
  const library = createModelLibrary()
  const free = new T.PerspectiveCamera(38,1,.025,1000), shot = free.clone()
  const orbit = new OrbitControls(free, canvas)
  orbit.minDistance = .1; orbit.maxDistance = 250
  orbit.mouseButtons.MIDDLE = T.MOUSE.ROTATE
  const overlay = createPathOverlay(canvas,free,helpers,callbacks)
  const gizmo = new TransformControls(free,canvas)
  gizmo.setSize(.76)
  const box = new T.Box3Helper(new T.Box3(),0x98dcff)
  const grid = new T.GridHelper(100,100,0xbed2de,0xabbcca)
  grid.material.transparent = true; grid.material.opacity = .21; grid.material.depthWrite = false
  grid.position.y = .004
  const ground = new T.Mesh(new T.PlaneGeometry(180,180),new T.MeshStandardMaterial({roughness:1}))
  ground.rotation.x = -Math.PI/2; ground.receiveShadow = true
  const sun = new T.DirectionalLight(), fill = new T.DirectionalLight(), rim = new T.DirectionalLight()
  Object.assign(sun.shadow.camera,{ near:.1,far:65,left:-9,right:9,top:9,bottom:-9 })
  sun.shadow.camera.updateProjectionMatrix(); sun.shadow.mapSize.set(1024,1024); sun.shadow.normalBias=.018
  fill.position.set(6,3,4); rim.position.set(2,5,-5)
  const trackLine = new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({color:0xf9cd73}))
  const camMark = new T.Group()
  const marker = new T.LineSegments(new T.EdgesGeometry(new T.ConeGeometry(.24,.35,4).rotateX(Math.PI/2).rotateZ(Math.PI/4)),new T.LineBasicMaterial({color:0x81c9ff}))
  marker.position.z=-.18; camMark.add(marker)
  helpers.add(grid,gizmo.getHelper(),box,camMark,trackLine)
  scene.add(helpers,ground,sun,fill,rim,new T.HemisphereLight(0xffffff,0x777785,.45))
  let request = 0, destroyed = false, interrupted = false, state, pointer, backgroundId = '', texture = null, loading = false, loadError = false
  let exportMode = false, cleanOnly = false, pathSignature = ''
  const invalidate = () => {
    if (request || destroyed || exportMode || interrupted) return
    request = requestAnimationFrame(() => { request = 0; if (state && !exportMode) render() })
  }
  function resetView() {
    free.position.set(3.4,2.7,5.1); free.fov = 38; orbit.target.set(0,.88,0); orbit.update(); invalidate()
  }
  resetView()
  orbit.addEventListener('change',invalidate)
  gizmo.addEventListener('change',invalidate)
  gizmo.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; if(e.value) pointer = null })
  gizmo.addEventListener('mouseUp',() => {
    if (!gizmo.object) return
    const field = fieldByTool[gizmo.mode], value = vector(gizmo.object[field])
    for (const axis of axes) {
      if (field === 'rotation') value[axis] = +radToDeg(value[axis]).toFixed(2)
      if (field === 'scale') value[axis] = clamp(value[axis],.01,100)
    }
    callbacks.transform(gizmo.object.userData.id,field,value)
    invalidate()
  })
  const down = e => { if (e.button===0 && !gizmo.dragging && !cleanOnly) pointer = [e.clientX,e.clientY] }
  const up = e => {
    const origin = pointer; pointer = null
    if (!origin || e.button!==0 || Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>4 || cleanOnly) return
    const r=canvas.getBoundingClientRect(), ray = new T.Raycaster()
    ray.setFromCamera({x:(e.clientX-r.left)/r.width*2-1,y:1-(e.clientY-r.top)/r.height*2},free)
    const hits=ray.intersectObjects([...roots.values()].filter(o=>o.visible),true)
    let item = hits[0]?.object
    while(item && !item.userData.id) item = item.parent
    callbacks.pick(item?.userData.id || '')
  }
  function onLost(e) { e.preventDefault(); interrupted = true; callbacks.error('3D 视口连接中断，正在等待恢复。') }
  function onRestored() { interrupted = false; callbacks.error(''); invalidate() }
  canvas.addEventListener('pointerdown',down); canvas.addEventListener('pointerup',up)
  canvas.addEventListener('webglcontextlost',onLost); canvas.addEventListener('webglcontextrestored',onRestored)
  const resize = new ResizeObserver(invalidate); resize.observe(canvas)
  function environment(env) {
    const id = env.backgroundId || ''
    if (backgroundId !== id) {
      backgroundId = id; texture?.dispose(); texture = null; loading = !!id; loadError = false
      if (id) new T.TextureLoader().load(`/api/canvas/images/${encodeURIComponent(id)}`, image => {
        if (destroyed || id !== backgroundId) { image.dispose(); return }
        texture = image; texture.colorSpace = T.SRGBColorSpace; loading = false; invalidate()
        callbacks.backgroundReady?.()
      },undefined,() => {
        if (destroyed || id !== backgroundId) return
        loading = false; loadError = true; callbacks.error('背景素材读取失败，请重新选择背景。'); invalidate()
      })
    }
    if (texture) {
      const mapping=env.panorama ? T.EquirectangularReflectionMapping : T.UVMapping
      if (texture.mapping!==mapping) { texture.mapping = mapping; texture.needsUpdate = true }
      scene.background = texture
      scene.backgroundRotation.y = degToRad(env.angle || 0)
    } else scene.background = new T.Color(env.background)
    renderer.toneMappingExposure = env.exposure
    ground.visible = env.groundVisible && env.groundOpacity>0
    ground.material.color.set(env.ground); ground.material.opacity = env.groundOpacity
    ground.material.transparent = env.groundOpacity<1; ground.material.depthWrite = !ground.material.transparent
    grid.visible = env.gridVisible
    const az = degToRad(env.azimuth), el = degToRad(env.elevation)
    sun.position.set(Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el)).multiplyScalar(18)
    sun.castShadow = env.shadows
    for (const [light,key] of [[sun,'key'],[fill,'fill'],[rim,'rim']]) {
      light.color.set(env[key+'Color']); light.intensity=env[key]
    }
  }
  function prepare(data, frame, source, simple=false) {
    environment(data.environment)
    const ids = new Map(data.objects.map(o=>[o.id,o]))
    for (const [id,root] of roots) if (!ids.has(id) || ids.get(id).modelId!==root.userData.modelId || !!root.userData.simple !== (simple && root.userData.actor)) {
      if (gizmo.object === root) gizmo.detach()
      disposeTree(root); roots.delete(id)
    }
    for (const item of data.objects) {
      const obj = evaluateObject(data,item,frame)
      let root = roots.get(obj.id)
      if (!root) {
        const simplified = simple && obj.type === 'actor'
        if(obj.modelId && !simplified) {
          if(!library.get(obj.modelId)?.root) continue
          root=instantiateModel(library.get(obj.modelId),obj,library.get)
          updateModel(root,obj)
        } else root=model(obj,simplified)
        root.userData.modelId=obj.modelId
        root.userData.simple=simplified; root.userData.actor = obj.type === 'actor'
        roots.set(obj.id,root); scene.add(root)
      } else if (!gizmo.dragging || gizmo.object!==root) updateModel(root,obj)
    }
    const current = evaluateObject(data,cameraFor(data,frame,source),frame)
    shot.position.copy(current.position); shot.lookAt(point(current.target)); shot.rotateZ(degToRad(current.roll)); shot.fov=current.fov
    camMark.position.copy(shot.position); camMark.quaternion.copy(shot.quaternion)
    return current
  }
  function size(w,h) {
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w,h,false)
  }
  function draw(camera,w,h) {
    camera.aspect=w/h; camera.updateProjectionMatrix()
    renderer.setViewport(0,0,w,h); renderer.render(scene,camera)
  }
  function render() {
    const {data,frame,id,tool,source,view,playing,path,previewing} = state
    overlay.render(path,previewing)
    const current = prepare(data,frame,source)
    const dpr = Math.min(devicePixelRatio,1.6)
    const w=Math.max(1,Math.round(canvas.clientWidth*dpr)), h=Math.max(1,Math.round(canvas.clientHeight*dpr))
    size(w,h)
    cleanOnly = view === 'shot'; orbit.enabled = !cleanOnly && !gizmo.dragging
    const root = roots.get(id), obj = data.objects.find(o=>o.id===id)
    box.visible = !!root?.visible && !playing
    if (box.visible) box.box.setFromObject(root)
    if (!cleanOnly && root?.visible && !obj.locked && !playing && fieldByTool[tool]) {
      if (gizmo.object !== root) gizmo.attach(root)
      if (gizmo.mode !== tool) gizmo.setMode(tool)
    } else if (gizmo.object) gizmo.detach()
    const trace = obj && data.timeline?.tracks[id]?.['position.x'] ? obj : data.cameras.find(c=>c.id===current.id)
    const keys = data.timeline?.tracks[trace.id]?.['position.x'] || []
    const signature = JSON.stringify([trace.id, data.timeline?.tracks[trace.id]])
    if (pathSignature!==signature) {
      pathSignature=signature
      trackLine.geometry.dispose()
      // Show the same curved path as the renderer, without the actor's pose or gait.
      const samples=[], base={...trace,type:'path',pathFacingEnabled:false}
      for(let i=0;i<keys.length;i++) {
        const a=keys[i], b=keys[i+1]
        const steps=b?Math.min(16,b.frame-a.frame):1
        for(let j=0;j<steps;j++) {
          const f=a.frame+(b?j*(b.frame-a.frame)/steps:0)
          samples.push(point(evaluateObject(data,base,f).position))
        }
      }
      trackLine.geometry=new T.BufferGeometry().setFromPoints(samples)
    }
    trackLine.visible=!path && keys.length>1
    const ratio = outputSize(data.aspectRatio)
    const maxW = cleanOnly ? w : Math.min(480,w), maxH = cleanOnly ? h : Math.min(360,h)
    const scale = Math.min(maxW/ratio.width,maxH/ratio.height)
    const sw=Math.max(1,Math.round(ratio.width*scale)), sh=Math.max(1,Math.round(ratio.height*scale))
    helpers.visible=false
    if (cleanOnly) {
      renderer.setViewport(0,0,w,h); renderer.setClearColor(0x090a0c); renderer.clear()
      renderer.setScissor((w-sw)>>1,(h-sh)>>1,sw,sh); renderer.setScissorTest(true)
      renderer.setViewport((w-sw)>>1,(h-sh)>>1,sw,sh)
      shot.aspect=sw/sh; shot.updateProjectionMatrix(); renderer.render(scene,shot); renderer.setScissorTest(false)
    } else {
      draw(shot,sw,sh)
      if (monitor.width !== sw || monitor.height !== sh) { monitor.width=sw; monitor.height=sh }
      monitor.getContext('2d').drawImage(canvas,0,h-sh,sw,sh,0,0,sw,sh)
      helpers.visible=true; draw(free,w,h)
    }
  }
  function renderFrame(data,frame,target,source='cuts',simple=false) {
    if (destroyed || interrupted || renderer.getContext().isContextLost()) throw Error('3D 视口暂不可用，请稍后重试。')
    if(requiredAssets({...data,objects:data.objects.filter(o=>o.visible)}).some(id=>!library.has(id))) throw Error('请等待素材加载完成，或重新关联缺少的模型和动作。')
    prepare(data,frame,source,simple)
    if (loading || loadError) throw Error(loading ? '背景正在加载，请稍后重试。' : '请先替换缺失的背景。')
    helpers.visible=false
    const {width,height}=target
    size(width,height); draw(shot,width,height)
    target.getContext('2d',{alpha:false}).drawImage(canvas,0,0)
    invalidate()
  }
  function thumbnail(asset) {
    const item = createObject(asset), mesh = model(item), stage = new T.Scene()
    const light = new T.DirectionalLight(0xfff7ed,3.4), camera = new T.PerspectiveCamera(30,1,.02,100)
    light.position.set(-3,5,4); stage.add(light,new T.HemisphereLight(0xe0efff,0x75818d,1.55),mesh)
    stage.background = new T.Color('#30353e')
    const bounds = new T.Box3().setFromObject(mesh), center = bounds.getCenter(new T.Vector3()), extent=bounds.getSize(new T.Vector3())
    camera.position.copy(center).add(new T.Vector3(.45,item.type==='actor'?.14:.55,1).normalize().multiplyScalar(Math.max(...extent.toArray())*(item.type==='actor'?2.2:3)))
    camera.lookAt(center); size(144,144)
    renderer.setViewport(0,0,144,144)
    const exposure = renderer.toneMappingExposure
    renderer.toneMappingExposure = 1
    renderer.render(stage,camera)
    renderer.toneMappingExposure = exposure
    const result = canvas.toDataURL('image/webp',.88)
    disposeTree(stage); invalidate(); return result
  }
  return {
    library, update(next) { state=next; invalidate() }, renderFrame, thumbnail, resetView,
    cutPreview(data,frame,target) {
      // Restore the director viewport synchronously; a low-res thumbnail must not flash on screen.
      if(exportMode || destroyed || gizmo.dragging) return false
      try {renderFrame(data,frame,target,'cuts');return true}
      finally {if(state && !interrupted) render()}
    },
    overhead(target) {
      free.fov=42; orbit.target.set(target.x,0,target.z)
      free.position.copy(orbit.target).add(new T.Vector3(0,15,.01)); orbit.update(); invalidate()
    },
    restoreView(pose) {
      free.position.copy(pose.position); free.fov=pose.fov; orbit.target.copy(pose.target); orbit.update(); invalidate()
    },
    exporting(value) { exportMode=value; canvas.style.visibility = value ? 'hidden' : ''; if (!value) invalidate() },
    view: () => ({position:vector(free.position),target:vector(orbit.target),fov:free.fov,roll:0}),
    focus(id) {
      const obj=roots.get(id); if(!obj) return
      const b=new T.Box3().setFromObject(obj), direction=free.position.clone().sub(orbit.target).normalize()
      b.getCenter(orbit.target); free.position.copy(orbit.target).addScaledVector(direction,Math.max(.3,b.getSize(new T.Vector3()).length()*1.7)); orbit.update()
    },
    move(key,fast) {
      const d=free.getWorldDirection(new T.Vector3()), right=d.clone().cross(free.up).normalize()
      if ('ijkl'.includes(key)) {
        const axis='jl'.includes(key) ? free.up : right
        const delta=orbit.target.clone().sub(free.position).applyAxisAngle(axis,('ij'.includes(key)?1:-1)*.06)
        orbit.target.copy(free.position).add(delta)
      } else if ('-+='.includes(key)) free.fov=clamp(free.fov+(key==='-'?2:-2),10,110)
      else {
        const delta=('ad'.includes(key)?right:'qe'.includes(key)?free.up.clone():d).multiplyScalar(('asq'.includes(key)?-1:1)*(fast?.5:.1))
        free.position.add(delta); orbit.target.add(delta)
      }
      orbit.update(); invalidate()
    },
    dispose() {
      destroyed=true; cancelAnimationFrame(request); resize.disconnect(); orbit.dispose(); gizmo.detach(); gizmo.dispose(); overlay.dispose()
      canvas.removeEventListener('pointerdown',down); canvas.removeEventListener('pointerup',up)
      canvas.removeEventListener('webglcontextlost',onLost); canvas.removeEventListener('webglcontextrestored',onRestored)
      for(const root of roots.values()) disposeTree(root)
      roots.clear(); library.dispose()
      texture?.dispose(); sun.shadow.dispose(); disposeTree(scene); renderer.dispose(); renderer.forceContextLoss()
    },
  }
}
