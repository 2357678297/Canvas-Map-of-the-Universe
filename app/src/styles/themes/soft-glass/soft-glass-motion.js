import { watch } from 'vue'
import { paintedTheme } from '../../../utils/themeStore.js'
import { isSoftGlassTheme } from './soft-glass-palette.js'
import { trackGlassRim } from './soft-glass-track.js'
import { mountGlassOptics } from './soft-glass-optics.js'

export function installSoftGlassMotion() {
  if (typeof document === 'undefined') return () => {}
  const { dataset } = document.documentElement
  let dispose
  const stop = watch(() => isSoftGlassTheme(paintedTheme.value), on => {
    if (on) {
      dataset.sgTheme = 'soft-glass'
      const stopTracking = trackGlassRim()
      const stopOptics = mountGlassOptics()
      dispose = () => { stopTracking(); stopOptics() }
    } else {
      dispose?.()
      dispose = undefined
      delete dataset.sgTheme
    }
  }, { flush: 'sync', immediate: true })
  return () => {
    stop()
    dispose?.()
    delete dataset.sgTheme
  }
}
