import * as T from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { disposeTree } from './models.js'
import { clamp, xyz } from './document.js'

// Editor-only geometry: this group is hidden along with the grid in every clean pass.
export function createPathOverlay(canvas, camera, helpers, callbacks) {
  const group=new T.Group(), ray=new T.Raycaster(), floor=new T.Plane(new T.Vector3(0,1,0),0)
  helpers.add(group)
  let active=null, drag=null, signature=''
  function render(draft, previewing) {
    active=previewing ? null : draft
    const next=draft ? JSON.stringify([draft.position,draft.target,draft.field,draft.index,draft.mode,previewing]) : ''
    if(signature===next) return
    signature=next
    for (const child of [...group.children]) disposeTree(child)
    if(!draft) return
    for (const field of ['target','position']) {
      const points=draft[field]
      if(!points.length) continue
      const color=field==='target' ? 0x62d9fb : 0xffc260
      const coords=points.map(p=>new T.Vector3().copy(p))
      if(coords.length>1) {
        const positions=coords.flatMap(p=>p.toArray())
        for (const outline of [true,false]) {
          const geometry=new LineGeometry().setPositions(positions)
          const material=new LineMaterial({color:outline?0x172536:color,linewidth:(outline?5:2.5)*Math.min(devicePixelRatio,1.6),depthTest:false,transparent:true,depthWrite:false})
          const line=new Line2(geometry,material)
          line.renderOrder=outline?100:101; group.add(line)
        }
      }
      const legs=[]
      coords.forEach((p,i)=>{
        if (p.y>.01) legs.push(p,new T.Vector3(p.x,0,p.z))
        const selected=active && field===draft.field && i===draft.index
        const dot=new T.Mesh(new T.SphereGeometry(selected?.065:.043,16,12),new T.MeshBasicMaterial({color:selected?0xffffff:color,depthTest:false,depthWrite:false,transparent:true}))
        dot.position.copy(p); dot.renderOrder=102
        group.add(dot)
        if (selected) {
          const ring=new T.Mesh(new T.RingGeometry(.084,.108,28),new T.MeshBasicMaterial({color,depthTest:false,depthWrite:false,transparent:true,side:T.DoubleSide}))
          ring.rotation.x=-Math.PI/2;ring.position.copy(p);ring.renderOrder=101;group.add(ring)
        }
      })
      if(legs.length) {
        const guides=new T.LineSegments(new T.BufferGeometry().setFromPoints(legs),new T.LineDashedMaterial({color,dashSize:.055,gapSize:.042,opacity:.8,transparent:true,depthTest:false,depthWrite:false}))
        guides.computeLineDistances(); guides.renderOrder=99; group.add(guides)
      }
    }
  }
  function down(e) {
    if (!active || e.button!==0 || !e.isPrimary) return
    e.stopImmediatePropagation();e.preventDefault();canvas.focus({preventScroll:true})
    const r=canvas.getBoundingClientRect(), hit=new T.Vector3()
    ray.setFromCamera({x:(e.clientX-r.left)/r.width*2-1,y:1-(e.clientY-r.top)/r.height*2},camera)
    if (!ray.ray.intersectPlane(floor,hit) || hit.length()>120) {
      callbacks.error('请点选地面，或切换到俯视后再试。'); return
    }
    const initial=active[active.field].at(-1)?.y || 0
    drag={id:e.pointerId,y:e.clientY,point:xyz(+hit.x.toFixed(3),initial,+hit.z.toFixed(3)),initial}
    canvas.setPointerCapture(e.pointerId)
    callbacks.point(drag.point,'start')
  }
  function move(e) {
    if (!drag || e.pointerId!==drag.id) return
    e.stopImmediatePropagation()
    drag.point={...drag.point,y:+clamp(drag.initial+(drag.y-e.clientY)/90,-25,100).toFixed(3)}
    callbacks.point(drag.point,'drag')
  }
  function end(e) {
    if (!drag || e.pointerId!==drag.id) return
    e.stopImmediatePropagation()
    callbacks.point(drag.point,e.type==='pointerup'?'finish':'cancel')
    drag=null
  }
  const events={pointerdown:down,pointermove:move,pointerup:end,pointercancel:end,lostpointercapture:end}
  for (const [type,handler] of Object.entries(events)) canvas.addEventListener(type,handler,true)
  return { render, dispose() {
    for (const [type,handler] of Object.entries(events)) canvas.removeEventListener(type,handler,true)
    disposeTree(group)
  } }
}
