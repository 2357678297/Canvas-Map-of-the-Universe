import { addCanvasLink, CANVAS_MAX_LINKS } from '../utils/canvasLinks.js'
import { imageNodeSizeFromPixels } from '../utils/canvasNodeLayout.js'
import { videoNodeSizeFromPixels } from '../utils/canvasMedia.js'
import { recoveryFor } from './recovery.js'
import { copy, createDirectorDocument, uid } from './document.js'
import { checkDirectorDocument, openDirectorDocument } from './projectSchema.js'

export function createDirectorBridge(card, host) {
  const id = card.id, project = host.activeProjectId.value
  const recovery=recoveryFor(project,id)
  let version = card.directorRevision || 0, queue = Promise.resolve()
  const current = () => {
    const live = host.findCardById(id)
    if (host.activeProjectId.value !== project || live?.kind !== 'directorStage') throw Error('原画布或导演台已变更。草稿已保留，请重新打开原项目。')
    return live
  }
  async function store(file, duration = 0) {
    current()
    const video = file.type === 'video/mp4'
    if (file.size > (video ? 24 : 48)*1024*1024) throw Error('文件过大，请降低分辨率或缩短时长。')
    const preview = video ? null : await host.createCanvasImagePreview(file)
    const path = '/api/canvas/images/direct-upload/'
    const args = { name:file.name, mime:file.type, size:file.size }
    const {upload,error} = await host.api('POST',path+'init',args)
    if (!upload?.id || !upload.original?.signedUrl) throw Error(error || '素材保存初始化失败。')
    try {
      const options = {provider:upload.provider,mode:upload.uploadMode,mime:upload.mime}
      await host.uploadCanvasFileToSignedUrl(file, upload.original.signedUrl, options)
      const previewUploaded = !!(preview && upload.preview?.signedUrl)
      if (previewUploaded) await host.uploadCanvasFileToSignedUrl(preview,upload.preview.signedUrl,{...options,mime:upload.preview.mime})
      const result = await host.api('POST',path+'complete',{ ...args,id:upload.id,previewUploaded,
        ...(video ? { layout:{_duration:duration,_originalDuration:duration,_sourceStart:0,_sourceEnd:duration} } : {}) })
      if (!result.item?.id) throw Error(result.error || '素材保存失败，请重试。')
      return result.item.id
    } catch (err) {
      await host.api('POST',path+'cancel',{id:upload.id}).catch(()=>{})
      throw err
    }
  }
  function added(item) {
    return host.cards.value.find(c=>c.directorId===id && c.directorMediaId===item.id)
  }
  async function save(document, item) {
    const live = current()
    if ((live.directorRevision || 0) !== version) throw Error('导演台已更新，请保留草稿后重新打开。')
    checkDirectorDocument(document)
    const before=host.captureCanvasHistoryState()
    const changed = JSON.stringify(live.director) !== JSON.stringify(document)
    const previous = { director:live.director, revision:live.directorRevision }
    let insertedId
    const insert = item && !added(item)
    if (insert) {
      const video = item.mime === 'video/mp4'
      if (!host.canAdd(video) || host.canvasLinks.value.length >= CANVAS_MAX_LINKS) throw Error('画布媒体或连线已满，请先整理画布。镜头仍保留在素材中。')
      const {w,h} = (video ? videoNodeSizeFromPixels : imageNodeSizeFromPixels)(item.width,item.height)
      const center = host.findOpenCanvasNodeCenter(live.cx+live.cw+48+w/2,live.cy+h/2,w,h)
      const node = { id:uid(), kind:video?'video':'image', o:host.sequence(), cx:center.x-w/2, cy:center.y-h/2, cw:w, ch:h,
        _mime:item.mime, _filename:item.name, _pixelW:item.width, _pixelH:item.height, r:item.ratio, loading:false,error:'',
        assetId:item.assetId, _imageId:item.assetId, _userBound:true, directorId:id, directorMediaId:item.id,
        _source:video?'director_video':'director_capture', provenance:{sourceNodeIds:[id]},
        ...(video ? {_duration:item.duration,_sourceStart:0,_sourceEnd:item.duration,_originalDuration:item.duration} : {}),
        ...host.canvasStoredAssetFields({id:item.assetId,mime:item.mime,mediaType:video?'video':'image'}) }
      const result = addCanvasLink(host.canvasLinks.value,id,node.id,{kind:'result',role:'result_source'})
      if (!result.link) throw Error('创建来源连线失败，请重试。')
      insertedId=node.id
      host.cards.value.unshift(node); host.canvasLinks.value=result.links
      host.bumpLinkGeom()
    }
    if (changed) {
      live.director=copy(document); live.directorRevision=++version
    }
    host.scheduleCanvasProjectSave()
    try {
      if (!await host.flushCanvasProjectSave()) throw Error(host.projectError.value || '项目保存失败，草稿已保留，请重试。')
    } catch (error) {
      // Keep the editing session intact, and undo only this bridge's tentative writes.
      if (host.activeProjectId.value === project && host.findCardById(id) === live) {
        if (insertedId) {
          host.cards.value=host.cards.value.filter(c=>c.id!==insertedId)
          host.canvasLinks.value=host.canvasLinks.value.filter(link=>link.to!==insertedId)
          host.bumpLinkGeom()
        }
        if (changed && live.directorRevision === version) {
          live.director=previous.director
          live.directorRevision=previous.revision
          version=previous.revision || 0
        }
        host.scheduleCanvasProjectSave()
      }
      throw error
    }
    current()
    if (changed || insert) host.recordCanvasHistory(insert?'添加导演台镜头':'保存导演台',before,host.captureCanvasHistoryState(),{kind:'director',cardId:id})
    // The canvas is already committed. Cache errors must not roll back a successful save.
    await queue.catch(()=>{})
    let warning=''
    if(changed) {
      try {
        if(previous.revision && !(await recovery.list()).length) await recovery.record(previous.director,previous.revision)
        await recovery.record(document,version)
      } catch { warning='画布已保存，本机历史写入失败。' }
    }
    try { await recovery.clear() } catch { warning='画布已保存，清理旧草稿失败。' }
    return warning
  }
  let draftConflict=false
  return { id, save, added, images: host.images, initial:openDirectorDocument(card.director || createDirectorDocument()),
    listHistory:recovery.list, readHistory:recovery.version,
    get draftConflict(){return draftConflict},
    store: (file,duration)=>host.trackCanvasAssetUploads(store(file,duration)),
    async restore() {
      const cached=await recovery.recover()
      if(!cached) return null
      draftConflict=cached.revision!==undefined && cached.revision!==version
      return cached.document
    },
    draft(doc) {
      const snapshot=copy(doc),revision=version
      queue=queue.catch(()=>{}).then(()=>recovery.write(snapshot,revision))
      return queue
    },
    async discard() {await queue.catch(()=>{});await recovery.clear()},
  }
}
