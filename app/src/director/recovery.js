import {saveCanvasProjectDraft,loadCanvasProjectDraft,deleteCanvasProjectDraft} from '../utils/canvasProjectPersistence.js'
import {openDirectorDocument} from './projectSchema.js'
import {getLocal,putLocal,removeDraft,listHistory,DRAFT_LIMIT} from './localHistory.js'

// The v1 store is also the fallback when IndexedDB is unavailable. Old copies are
// removed only after a completed write and a verified read from the new store.
export function recoveryFor(project,id) {
  const legacy=`${project}:${id}`,node=JSON.stringify([project,id])
  async function old() {
    // The shared canvas adapter also returns true for a successful empty IDB request.
    const row=await loadCanvasProjectDraft('director-stage',legacy)
    return row && typeof row==='object' ? row : null
  }
  const clearOld=()=>deleteCanvasProjectDraft('director-stage',legacy)
  let unreadable=false
  async function recover() {
    const previous=await old()
    let current
    try { current=globalThis.indexedDB && await getLocal('drafts',node) }
    catch(error) {
      unreadable=true
      if(!previous) throw error
    }
    if(!previous || current && current.savedAt>=previous.savedAt) return current
    const {savedAt,revision}=previous
    let document
    try { document=openDirectorDocument(previous.document?.nodes?.[0]?.director) }
    catch(error) { unreadable=true;throw error }
    if(!unreadable && globalThis.indexedDB) {
      try {
        await putLocal('drafts',node,document,revision,savedAt)
        const checked=await getLocal('drafts',node)
        if(checked?.savedAt===savedAt && JSON.stringify(document)===checked.text && (await old())?.savedAt===savedAt) await clearOld()
      } catch { /* A validated legacy copy is still recoverable. */ }
    }
    return {savedAt,revision,document}
  }
  async function write(document,revision) {
    if(unreadable) return false
    const savedAt=Date.now()
    try {
      await putLocal('drafts',node,document,revision,savedAt)
      return true
    } catch {
      if(new TextEncoder().encode(JSON.stringify(document)).length+512>DRAFT_LIMIT.bytes) return false
      return saveCanvasProjectDraft('director-stage',legacy,{savedAt,revision,document:{nodes:[{kind:'directorStage',id,director:document}]}})
    }
  }
  async function clear() {
    if(unreadable) return
    if(globalThis.indexedDB) await removeDraft(node)
    await clearOld()
  }
  return {recover,write,clear,
    list:()=>listHistory(node),
    async version(key) {
      const row=await getLocal('versions',node,key)
      if(!row) throw Error('本机已没有这条历史记录。')
      return row.document
    },
    async record(doc,revision){
      if(globalThis.indexedDB) await putLocal('versions',node,doc,revision)
    },
  }
}
