import {openDirectorDocument} from './projectSchema.js'

// Different stores and limits: saving an old version can never evict a draft.
const DB='walangx-director-local'
export const DRAFT_LIMIT={count:50,bytes:64*1024*1024}
const HISTORY_LIMIT={count:200,perNode:20,bytes:64*1024*1024}
export function storagePlan(records, incoming, limit=DRAFT_LIMIT) {
  if(incoming.bytes>limit.bytes) throw Error('单个场景超过本机缓存上限，请先保存到画布。')
  const retained=records.filter(r=>r.key!==incoming.key).sort((a,b)=>b.touched-a.touched)
  const evict=[]
  let bytes=incoming.bytes,nodeCount=1
  const keep=[]
  for(const row of retained) {
    if(row.node===incoming.node && ++nodeCount>(limit.perNode??Infinity)) evict.push(row.key)
    else {keep.push(row);bytes+=row.bytes}
  }
  // Always evict the least-recently accessed item first, even when sizes differ.
  while(keep.length && (keep.length+1>limit.count || bytes>limit.bytes)) {
    const row=keep.pop();evict.push(row.key);bytes-=row.bytes
  }
  return evict
}
function openDatabase() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1)
    req.onupgradeneeded=()=>{
      for(const name of ['drafts','versions']) {
        req.result.createObjectStore(name)
        const meta=req.result.createObjectStore(name+'-index',{keyPath:'key'})
        meta.createIndex('by-node','node')
      }
    }
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
}
async function transact(name,write,run) {
  const db=await openDatabase()
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction([name,name+'-index'],write?'readwrite':'readonly')
      let result
      tx.oncomplete=()=>resolve(result)
      tx.onabort=()=>reject(tx.error||Error('本机记录未写入。'))
      run(tx.objectStore(name),tx.objectStore(name+'-index'),value=>{result=value})
    })
  } finally {db.close()}
}
export async function putLocal(name,node,document,revision,savedAt=Date.now()) {
  const version=name==='versions', limit=version?HISTORY_LIMIT:DRAFT_LIMIT
  const key=version?crypto.randomUUID():node, text=JSON.stringify(document)
  const meta={key,node,revision,savedAt,bytes:new TextEncoder().encode(text).length+512,touched:Date.now(),workspace:document.workspace}
  if(meta.bytes>limit.bytes) throw Error('单份导演台数据超过 64 MiB，请直接保存画布。')
  return transact(name,true,(items,index,done)=>{
    index.getAll().onsuccess=event=>{
      const rows=event.target.result
      meta.touched=Math.max(meta.touched,...rows.map(r=>r.touched+1))
      for(const k of storagePlan(rows,meta,limit)) {items.delete(k);index.delete(k)}
      items.put(text,key);index.put(meta);done(meta)
    }
  })
}
export async function getLocal(name,node,key=node) {
  const draft=name==='drafts'
  const row=await transact(name,draft,(items,index,done)=>{
    index.get(key).onsuccess=event=>{
      const meta=event.target.result
      if(!meta || meta.node!==node) return
      if(draft) index.put({...meta,touched:Date.now()})
      items.get(key).onsuccess=e=>done({...meta,text:e.target.result})
    }
  })
  if(!row) return null
  return {...row,document:openDirectorDocument(JSON.parse(row.text))}
}
export function removeDraft(node) {
  return transact('drafts',true,(items,index)=>{items.delete(node);index.delete(node)})
}
export async function listHistory(node) {
  const rows=await transact('versions',false,(_,index,done)=>{
    index.index('by-node').getAll(node).onsuccess=e=>done(e.target.result)
  })
  return rows.sort((a,b)=>b.touched-a.touched)
}
