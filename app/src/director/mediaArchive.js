// Images and MP4s are already compressed. Stream one original at a time into ZIP entries.
export const mediaUrl=id=>`/api/canvas/images/${encodeURIComponent(id)}`
export async function mediaArchive(items,signal,progress=()=>{}) {
  if(!items.length) throw Error('请先选择镜头。')
  const {Zip,ZipPassThrough}=await import('three/addons/libs/fflate.module.js')
  const parts=[]
  const zip=new Zip((err,chunk)=>{if(err) throw err;parts.push(chunk)})
  const limit=256*1024*1024
  let size=0
  try {
    for(const [index,m] of items.entries()) {
      signal.throwIfAborted()
      const res=await fetch(mediaUrl(m.assetId),{signal})
      if(!res.ok||!res.body) throw Error(`第 ${index+1} 个镜头读取失败，请检查素材后重试。`)
      const ext=m.mime==='video/mp4'?'mp4':'png'
      const name=String(m.name||'镜头').replace(/\.[^.]+$/,'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,80)
      const entry=new ZipPassThrough(`${String(index+1).padStart(3,'0')}-${name}.${ext}`)
      zip.add(entry)
      const reader=res.body.getReader()
      while(true) {
        const {done,value}=await reader.read()
        if(done) break
        size+=value.byteLength
        if(size>limit){await reader.cancel();throw Error('所选原文件超过 256 MiB，请分批下载。')}
        entry.push(value,false)
      }
      if(!entry.size) throw Error(`第 ${index+1} 个镜头为空，请检查原文件。`)
      entry.push(new Uint8Array(),true)
      progress(index+1)
    }
    signal.throwIfAborted()
    zip.end()
    return new Blob(parts,{type:'application/zip'})
  } catch(e) {zip.terminate();throw e}
}
