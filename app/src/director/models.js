import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

const rad = T.MathUtils.degToRad
const sphere = () => new T.SphereGeometry(.5, 20, 14)
const cylinder = (a=.5,b=.5) => new T.CylinderGeometry(a,b,1,32)
const cube = () => new T.BoxGeometry()
const round = () => new RoundedBoxGeometry(1,1,1,3,.12)
function part(parent, geometry, material, x,y,z,w,h,d) {
  const m = new T.Mesh(geometry, material)
  m.position.set(x,y,z); m.scale.set(w,h,d)
  m.castShadow = m.receiveShadow = true
  parent.add(m)
  return m
}
function pivot(parent, x, y, z) {
  const joint = new T.Group()
  joint.position.set(x,y,z); parent.add(joint)
  return joint
}
function mannequin(root, obj, mat) {
  const body = pivot(root,0,0,0), pelvis = pivot(body,0,.53,0), spine = pivot(pelvis,0,0,0)
  const b = obj.build, shoulders = b * (obj.female ? .10 : .119), hips = b*(obj.female ? .09 : .083)
  const skull = obj.youth ? .16 : .127
  body.scale.setScalar(obj.height)
  part(pelvis,sphere(),mat,0,.003,0,hips*2,.128,.13*b)
  part(spine,cylinder(.45,.36),mat,0,.086,0,hips*1.83,.17,.13*b)
  part(spine,sphere(),mat,0,.187,0,shoulders*1.95,.196,.141*b)
  part(spine,cylinder(),mat,0,.296,0,.062,.092,.068)
  const head = pivot(spine,0,.33,0)
  part(head,sphere(),mat,0,.077,.007,skull*.82,skull*1.11,skull*.95)
  part(head,sphere(),mat,0,.066,.062,.018,.031,.024)
  const joints = { spine,head }
  for (const sign of [-1,1]) {
    const side = sign === 1 ? 'left' : 'right'
    const arm = pivot(spine,sign*shoulders,.222,0)
    const elbow = pivot(arm,0,-.165,0)
    const leg = pivot(pelvis,sign*hips*.6,0,0), knee = pivot(leg,0,-.24,0)
    for (const [joint, radius, length, taper] of [[arm,.038,.165,.73],[elbow,.029,.144,.66],[leg,.052,.24,.72],[knee,.037,.241,.64]]) {
      const w = radius*2*b
      part(joint,sphere(),mat,0,0,0,w,w,w)
      part(joint,cylinder(.49,.5*taper),mat,0,-length*.5,0,w,length,w)
      part(joint,sphere(),mat,0,-length*.4,0,w*1.03,length*.88,w*1.05)
    }
    arm.rotation.z = sign*.115
    part(elbow,sphere(),mat,0,-.168,.005,.039,.087,.047)
    part(knee,round(),mat,0,-.256,.032,.062,.066,.14)
    joints[side+'Arm'] = arm; joints[side+'Elbow'] = elbow
    joints[side+'Leg'] = leg; joints[side+'Knee'] = knee
  }
  root.userData.pose = pose => {
    for (const [key, bone] of Object.entries(joints)) {
      const angle = rad(pose[key] || 0)
      if (key === 'head') { bone.rotation.y = angle; bone.rotation.x = rad(pose.nod || 0) }
      else bone.rotation.x = key.endsWith('Knee') || key === 'spine' ? angle : -angle
    }
    // The pelvis follows the lowest foot when sitting or bending the knees.
    const drop = side => .24*Math.cos(rad(pose[side+'Leg']||0)) + .241*Math.cos(rad((pose[side+'Leg']||0)-(pose[side+'Knee']||0)))
    pelvis.position.y = .049 + Math.max(drop('left'),drop('right'))
  }
}
function prop(root, type, mat) {
  const box = (...args) => part(root,cube(),mat,...args)
  switch (type) {
    case 'chair': case 'table': {
      const chair = type === 'chair', y = chair ? .47 : .95
      box(0,y,0,1,.09,1)
      for (const x of [-.42,.42]) for (const z of [-.42,.42]) box(x,y/2,z,.078,y,.078)
      if (chair) box(0,.74,-.45,1,.52,.1)
      break
    }
    case 'steps': for (let i=0;i<6;i++) box(0,(i+1)/12,.5-(i+.5)/6,1,(i+1)/6,1/6); break
    case 'tree':
      part(root,cylinder(.045,.072),mat,0,.22,0,1,.44,1)
      part(root,sphere(),mat,0,.68,0,1,.64,1); break
    case 'human':
      part(root,new T.CapsuleGeometry(.28,.35,8,20),mat,0,.402,0,1.58,.88,1.55)
      part(root,sphere(),mat,0,.9,0,.63,.2,.8); break
    case 'half': {
      const path = new T.Shape(); path.absarc(0,0,.5,0,Math.PI,false); path.closePath()
      const half = new T.ExtrudeGeometry(path,{depth:1,bevelEnabled:false}); half.center()
      part(root,half,mat,0,.5,0,1,2,1); break
    }
    default: {
      const geo = ({ sphere, cylinder, cone:()=>cylinder(0,.5), pyramid:()=>new T.ConeGeometry(Math.SQRT1_2,1,4).rotateY(Math.PI/4),
        torus:()=>new T.TorusGeometry(.58,.16,18,56), capsule:()=>new T.CapsuleGeometry(.4,1.2,8,28),
        arc:()=>new T.TorusGeometry(.44,.06,14,36,Math.PI), disc:cylinder })[type]?.() || cube()
      geo.center(); geo.computeBoundingBox()
      const s = geo.boundingBox.getSize(new T.Vector3())
      part(root,geo,mat,0,.5,0,1/s.x,1/s.y,1/s.z)
    }
  }
}
export function model(obj, simple = false) {
  const root = new T.Group(), mat = new T.MeshStandardMaterial({ roughness:.68, metalness:.04 })
  root.userData.material = mat
  if (obj.type === 'actor' && !simple) mannequin(root,obj,mat)
  else {
    const child = pivot(root,0,0,0)
    prop(child,simple ? 'human' : obj.type,mat)
    root.userData.dimensions = child
  }
  root.userData.id = obj.id
  updateModel(root,obj)
  return root
}
export function updateModel(root, obj) {
  const { material, dimensions, pose } = root.userData
  if(root.userData.imported) root.userData.syncModel(obj)
  else {
    material.color.set(obj.color); material.opacity = obj.opacity
    if (material.transparent !== (obj.opacity < 1)) { material.transparent = obj.opacity < 1; material.depthWrite = !material.transparent; material.needsUpdate = true }
  }
  if (dimensions) dimensions.scale.copy(obj.dimensions || {x:obj.height*.31,y:obj.height,z:obj.height*.21})
  pose?.(obj.pose)
  root.position.copy(obj.position); root.scale.copy(obj.scale)
  root.rotation.set(rad(obj.rotation.x),rad(obj.rotation.y),rad(obj.rotation.z))
  root.visible = obj.visible
}
export function disposeTree(root) {
  const materials = new Set()
  root.traverse(o => {
    if(!root.userData.imported) o.geometry?.dispose()
    if(o.isSkinnedMesh) o.skeleton?.dispose()
    if (o.material) for (const mat of [o.material].flat()) materials.add(mat)
  })
  for (const mat of materials) mat.dispose()
  root.removeFromParent()
}
