import { describe, expect, it } from 'vitest'
import { version } from '../../../desktop/package.json'
import { desktopUpdateHistory } from '../../data/desktopUpdateHistory.js'
import { isNewerVersion, parseVersion } from '../updateNotice.js'

describe('桌面更新概览', () => {
  it('首条记录对应本批桌面版本', () => {
    expect(desktopUpdateHistory[0].version).toBe(version)
  })

  it('按版本从新到旧排列，每个版本都有标题和概览', () => {
    desktopUpdateHistory.forEach((row, i) => {
      expect(parseVersion(row.version)).not.toBeNull()
      expect(row.title.trim()).not.toBe('')
      expect(row.summary.trim()).not.toBe('')
      if (i) expect(isNewerVersion(desktopUpdateHistory[i - 1].version, row.version)).toBe(true)
    })
  })
})
