import {afterEach,describe,expect,it,vi} from 'vitest'
import {unzipSync} from 'three/addons/libs/fflate.module.js'
import {mediaArchive} from '../mediaArchive.js'

afterEach(()=>vi.unstubAllGlobals())
const shots=[{name:'拍摄.png',mime:'image/png',assetId:'one'},{name:'剪辑.mp4',mime:'video/mp4',assetId:'two'}]
describe('镜头素材归档',()=>{
  it('按选择顺序保留原字节，不因同名或路径丢失条目',async()=>{
    const input=[...shots,{...shots[0],name:'../拍摄.png'}]
    const progress=[]
    const fetch=vi.fn(async path=>new Response(new Uint8Array(path.endsWith('two')?[0,1,2,3]:[100,22])))
    vi.stubGlobal('fetch',fetch)
    const blob=await mediaArchive(input,new AbortController().signal,n=>progress.push(n))
    const files=unzipSync(new Uint8Array(await blob.arrayBuffer()))
    expect(Object.keys(files)).toEqual(['001-拍摄.png','002-剪辑.mp4','003-.._拍摄.png'])
    expect([...files['002-剪辑.mp4']]).toEqual([0,1,2,3]);expect(progress).toEqual([1,2,3])
  })
  it('遇到损坏或已删除的素材不输出残缺文件',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(null,{status:404})))
    await expect(mediaArchive(shots,new AbortController().signal)).rejects.toThrow(/读取失败/)
  })
  it('中途取消停止读取后续镜头',async()=>{
    const c=new AbortController(),fetch=vi.fn(async()=>new Response('frame'))
    vi.stubGlobal('fetch',fetch)
    await expect(mediaArchive(shots,c.signal,()=>c.abort())).rejects.toMatchObject({name:'AbortError'})
    expect(fetch).toHaveBeenCalledOnce()
  })
})
