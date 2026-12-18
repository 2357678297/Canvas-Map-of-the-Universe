// Persistent scene/clip references only. Local binaries live in the content-addressed library.
export function requiredAssets(scene) {
  const ids=new Set()
  function poseRefs(pose) {
    const rig=pose?.rig
    if(rig?.motionId) ids.add(rig.motionId)
    if(rig?.previous) { poseRefs(rig.previous); poseRefs(rig.next) }
  }
  for(const obj of scene.objects) {
    if(obj.modelId) ids.add(obj.modelId)
    poseRefs(obj.pose)
    for(const c of scene.timeline?.clips || []) if(c.objectId===obj.id) {
      if(c.motion?.id) ids.add(c.motion.id)
      poseRefs(c.customPose)
    }
  }
  return [...ids]
}
