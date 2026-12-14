import { describe, it, expect } from 'vitest'
import * as T from 'three'
import { instantiateModel, measureModel, modelFormat, parseModel } from '../localModels.js'
import { createObject } from '../document.js'
import { disposeTree, updateModel } from '../models.js'

const bytes=text=>new TextEncoder().encode(text).buffer
describe('本地模型',()=>{
  it('识别扩展名与文件大小限制',()=>{
    expect(modelFormat({name:'sample.GLB',size:400})).toBe('glb')
    expect(()=>modelFormat({name:'large.FBX',size:101*1024*1024})).toThrow(/100 MB/)
    expect(()=>modelFormat({name:'empty.gltf',size:0})).toThrow(/不能为空/)
  })
  it('缺失资源在读取模型前报告，不访问外部引用',async()=>{
    const source={asset:{version:'2.0'},buffers:[{uri:'external.bin'}]}
    await expect(parseModel(bytes(JSON.stringify(source)),'gltf')).rejects.toThrow(/外部资源/)
    await expect(parseModel(bytes('broken'),'glb')).rejects.toThrow(/GLB/)
    await expect(parseModel(bytes('not an fbx'),'fbx')).rejects.toThrow(/二进制/)
  })
  it('补全缺失法线，模型底部居中且副本不共享材质修改',()=>{
    const root=new T.Group(), geo=new T.BoxGeometry(2,3,1)
    geo.deleteAttribute('normal')
    const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({color:0xffffff}));mesh.position.set(-2,11,5);root.add(mesh)
    const asset={root,...measureModel(root)}
    expect(geo.getAttribute('normal')).toBeTruthy()
    const obj=createObject({type:'local-model',label:'模型',dimensions:asset.dimensions})
    const a=instantiateModel(asset,obj), b=instantiateModel(asset,obj)
    updateModel(a,{...obj,color:'#ff0000',opacity:.4});updateModel(b,obj)
    const box=new T.Box3().setFromObject(a)
    expect(box.min.y).toBe(0);expect(box.getCenter(new T.Vector3()).x).toBe(0)
    const materialOf=o=>o.getObjectByProperty('isMesh',true).material
    expect(materialOf(a).opacity).toBe(.4);expect(materialOf(b).opacity).toBe(1)
    expect(materialOf(b).color.getHex()).toBe(0xffffff)
    disposeTree(a);disposeTree(b);disposeTree(root)
  })
})
