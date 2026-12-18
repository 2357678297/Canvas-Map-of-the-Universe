import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {createDirectorDocument} from '../document.js'
import {recoveryFor} from '../recovery.js'
import {getLocal,putLocal,removeDraft} from '../localHistory.js'
import {loadCanvasProjectDraft,deleteCanvasProjectDraft,saveCanvasProjectDraft} from '../../utils/canvasProjectPersistence.js'
vi.mock('../../utils/canvasProjectPersistence.js',()=>({loadCanvasProjectDraft:vi.fn(),deleteCanvasProjectDraft:vi.fn(),saveCanvasProjectDraft:vi.fn()}))
vi.mock('../localHistory.js',()=>({getLocal:vi.fn(),putLocal:vi.fn(),removeDraft:vi.fn(),listHistory:vi.fn(),DRAFT_LIMIT:{bytes:67108864}}))
beforeEach(()=>{vi.resetAllMocks(); vi.stubGlobal('indexedDB',{})})
afterEach(()=>vi.unstubAllGlobals())
const legacy=doc=>({revision:1,savedAt:15,document:{nodes:[{director:doc}]}})
describe('导演台草稿迁移',()=>{
  it('兼容空读取的 true 回执，继续接受编辑',async()=>{
    loadCanvasProjectDraft.mockResolvedValue(true);getLocal.mockResolvedValue(null)
    const recovery=recoveryFor('home','card')
    expect(await recovery.recover()).toBeNull()
    expect(await recovery.write(createDirectorDocument(),1)).toBe(true)
    expect(putLocal).toHaveBeenCalledOnce();expect(deleteCanvasProjectDraft).not.toHaveBeenCalled()
  })
  it('较新草稿优先，旧副本未验证前不删除',async()=>{
    const doc=createDirectorDocument();loadCanvasProjectDraft.mockResolvedValue(legacy(doc))
    getLocal.mockResolvedValueOnce({savedAt:20,revision:2,document:doc})
    const r=recoveryFor('home','card');expect((await r.recover()).revision).toBe(2)
    expect(putLocal).not.toHaveBeenCalled()
    getLocal.mockResolvedValueOnce(null).mockResolvedValueOnce({savedAt:15,text:'different'})
    expect((await r.recover()).document).toEqual(doc)
    expect(deleteCanvasProjectDraft).not.toHaveBeenCalled()
  })
  it('旧版成功读回后只清除本节点备份',async()=>{
    const doc=createDirectorDocument();loadCanvasProjectDraft.mockResolvedValue(legacy({...doc,version:1}))
    getLocal.mockResolvedValueOnce(null).mockResolvedValueOnce({savedAt:15,text:JSON.stringify(doc)})
    expect((await recoveryFor('home','card').recover()).document).toEqual(doc)
    expect(deleteCanvasProjectDraft).toHaveBeenCalledWith('director-stage','home:card')
  })
  it('遇到无法解析的原始记录，保存和关闭均不覆盖原稿',async()=>{
    loadCanvasProjectDraft.mockResolvedValue(legacy({version:71}))
    const recovery=recoveryFor('home','card')
    await expect(recovery.recover()).rejects.toThrow(/版本/)
    expect(await recovery.write(createDirectorDocument(),1)).toBe(false)
    await recovery.clear();expect(removeDraft).not.toHaveBeenCalled();expect(deleteCanvasProjectDraft).not.toHaveBeenCalled()
  })
  it('新库写入失败时保留同修订号的画布草稿',async()=>{
    const doc=createDirectorDocument();putLocal.mockRejectedValue(Error('storage unavailable'));saveCanvasProjectDraft.mockResolvedValue(true)
    expect(await recoveryFor('home','card').write(doc,4)).toBe(true)
    expect(saveCanvasProjectDraft).toHaveBeenCalledWith('director-stage','home:card',expect.objectContaining({revision:4,document:{nodes:[{kind:'directorStage',id:'card',director:doc}]}}))
  })
})
