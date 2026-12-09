import { describe, expect, it } from 'vitest'
import { createCanvasCommandHistory, createCanvasStateCommand } from '../../src/utils/canvasCommandHistory.js'

describe('canvas command history', () => {
  it('undoes and redoes state commands in order', () => {
    const history = createCanvasCommandHistory({ limit: 4 })
    let value = 0
    const command = createCanvasStateCommand({
      id: 'increment',
      label: '增加节点',
      before: 0,
      after: 1,
      apply: (next) => { value = next },
    })

    expect(history.push(command)).toBe(true)
    expect(history.snapshot()).toMatchObject({ canUndo: true, canRedo: false })
    expect(history.undo()?.id).toBe('increment')
    expect(value).toBe(0)
    expect(history.snapshot()).toMatchObject({ canUndo: false, canRedo: true })
    expect(history.redo()?.id).toBe('increment')
    expect(value).toBe(1)
  })

  it('clears redo history after a new command', () => {
    const history = createCanvasCommandHistory({ limit: 4 })
    const values = []
    const make = (id, before, after) => createCanvasStateCommand({
      id,
      label: id,
      before,
      after,
      apply: (next) => values.push(next),
    })

    history.push(make('a', 0, 1))
    history.undo()
    expect(history.snapshot().canRedo).toBe(true)
    history.push(make('b', 0, 2))
    expect(history.snapshot()).toMatchObject({ canUndo: true, canRedo: false })
    expect(values).toEqual([0])
  })

  it('keeps only the configured number of commands', () => {
    const history = createCanvasCommandHistory({ limit: 2 })
    for (let i = 0; i < 3; i += 1) {
      history.push(createCanvasStateCommand({
        id: `cmd-${i}`,
        label: `cmd-${i}`,
        before: i,
        after: i + 1,
        apply: () => {},
      }))
    }
    expect(history.snapshot().undo.map(item => item.id)).toEqual(['cmd-1', 'cmd-2'])
  })
})
