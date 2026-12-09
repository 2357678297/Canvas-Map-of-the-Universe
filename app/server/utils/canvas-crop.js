export const CANVAS_CROP_MAX_DIMENSION = 8192
export const CANVAS_CROP_MAX_AREA = 64 * 1024 * 1024

export function normalizeCanvasCropRect(input = {}) {
  const values = ['x', 'y', 'width', 'height'].map((key) => Number(input?.[key]))
  if (!values.every(Number.isFinite)) {
    return { ok: false, code: 'invalid', message: '缺少合法的裁剪区域参数' }
  }

  const [x, y, width, height] = values.map((value) => Math.round(value))
  if (x < 0 || y < 0 || width <= 0 || height <= 0) {
    return { ok: false, code: 'invalid', message: '裁剪区域必须为正数且不能超出原点' }
  }
  if (width > CANVAS_CROP_MAX_DIMENSION || height > CANVAS_CROP_MAX_DIMENSION) {
    return { ok: false, code: 'limit', message: `单次裁剪边长不能超过 ${CANVAS_CROP_MAX_DIMENSION} 像素` }
  }
  if (width * height > CANVAS_CROP_MAX_AREA) {
    return { ok: false, code: 'limit', message: '单次裁剪面积过大，请缩小裁剪范围后重试' }
  }

  return { ok: true, rect: { x, y, width, height } }
}
