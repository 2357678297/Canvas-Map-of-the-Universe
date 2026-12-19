import {describe,it,expect} from 'vitest'
import {restoreChatAttachments as restore} from '../chatAttachments.js'
describe('chat edit attachment restore',()=>{it('preserves order and uploaded assets',()=>{const files=restore([{assetId:'a',url:'/a',name:'a.png',type:'image/png'},{assetId:'b',url:'/b',name:'b.mp4',kind:'video'}]);expect(files.map(f=>f.assetId)).toEqual(['a','b']);expect(files[1].type).toBe('video/mp4')});it('drops unavailable local-only files',()=>expect(restore([{name:'draft.png',url:'blob:x'},{assetId:'ok',url:'/ok'}]).map(f=>f.assetId)).toEqual(['ok']))})
