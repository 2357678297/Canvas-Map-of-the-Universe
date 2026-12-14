import { describe, it, expect } from 'vitest'
import { createGalleryBudget, galleryWindow, pageFor, CACHE_LIMIT } from '../galleryBudget.js'

describe('本地图库负载控制',()=>{
  it('硬件额度封顶，卡顿时减半，稳定之后逐步恢复',()=>{
    expect(createGalleryBudget(2,2).ceiling).toBe(2)
    const budget=createGalleryBudget(32,16)
    expect(budget.policy().parallel).toBe(3)
    for(let i=0;i<30;i++) budget.sample(38,12)
    expect(budget.policy()).toEqual({parallel:6,buffer:2})
    budget.sample(60,60)
    expect(budget.policy().parallel).toBe(3)
    budget.sample(0,0,true)
    expect(budget.policy().parallel).toBe(1)
    for(let i=0;i<4;i++) budget.sample(35,12)
    expect(budget.policy().parallel).toBe(1)
    for(let i=0;i<30;i++) budget.sample(35,12)
    expect(budget.policy().parallel).toBe(6)
  })
  it('慢磁盘和快滚降低峰值，暂停时不预取',()=>{
    const budget=createGalleryBudget(16,8)
    expect(budget.policy(4)).toEqual({parallel:0,buffer:0})
    expect(budget.policy(1.2)).toEqual({parallel:1,buffer:0})
    expect(budget.policy(.3)).toEqual({parallel:2,buffer:1})
    for(let i=0;i<8;i++) budget.sample(370)
    expect(budget.policy().parallel).toBe(1)
  })
  it('十万项与千项只渲染相同大小的可见窗口',()=>{
    for(const density of [116,158]) for(const width of [354,668,897,1000,1053]) {
      for(const y of [0,128,1600,3400,9101]) {
        const a=galleryWindow(1000,width,548,y,density,2)
        const b=galleryWindow(100000,width,548,y,density,2)
        expect(b.end-b.start).toBe(a.end-a.start)
        expect(b.end-b.start).toBeLessThanOrEqual(CACHE_LIMIT)
        expect(b.start).toBeLessThanOrEqual(b.visibleStart)
        expect(b.end).toBeGreaterThanOrEqual(b.visibleEnd)
      }
    }
  })
  it('跨页和末行没有越界或漏图',()=>{
    const view=galleryWindow(125,1053,548,0,158,2)
    const last=galleryWindow(125,1053,548,view.height-548,158,2)
    expect(last.end).toBe(125)
    expect(last.visibleEnd).toBe(125)
    expect(pageFor(59)).toBe(0);expect(pageFor(60)).toBe(1);expect(pageFor(124)).toBe(2)
    expect(galleryWindow(0,500,300,0).end).toBe(0)
  })
})
