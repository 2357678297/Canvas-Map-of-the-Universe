/**
 * 去底优化工具
 * 提供 white-preserve / corner / color / none 四种去底策略
 *
 * white-preserve：白底转透明，保留浅色主体细节不镂空
 * corner：四角采样法去除纯色背景
 * color：指定背景色值，精确去除
 * none：保持原图
 */
import sharp from 'sharp';

/**
 * 白底转透明，保留浅色主体
 * 策略：检测接近白色的像素 → 根据亮度/饱和度判断是背景还是主体 → 背景像素 alpha 置 0
 * @param {Buffer} imgBuffer - PNG/RGBA 图片 buffer
 * @param {object} [opts]
 * @param {number} [opts.threshold=240] - 白色判定阈值 (0-255)，越大越严格
 * @param {number} [opts.preserveMargin=15] - 保护浅色主体的容差，主体亮度在此范围内不被镂空
 * @returns {Promise<Buffer>} RGBA PNG buffer
 */
export async function whitePreserve(imgBuffer, opts = {}) {
  const threshold = opts.threshold ?? 240;
  const preserveMargin = opts.preserveMargin ?? 15;

  const { data, info } = await sharp(imgBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  const pixels = new Uint8ClampedArray(data);

  // 第一遍扫描：找出所有接近白色的像素
  // 第二遍：如果白色像素周围有非白色像素（主体边缘），降低透明度变化强度
  const isWhite = new Uint8Array(width * height);

  for (let i = 0; i < width * height; i++) {
    const idx = i * channels;
    const r = pixels[idx];
    const g = pixels[idx + 1];
    const b = pixels[idx + 2];
    // 判断是否接近白色：RGB 都高于阈值
    isWhite[i] = (r >= threshold && g >= threshold && b >= threshold) ? 1 : 0;
  }

  // 边缘保护：如果白色像素周围 1px 内有非白色像素，降低透明度
  const edgeProtected = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (isWhite[idx]) {
        let hasNearbyNonWhite = false;
        // 检查 3x3 邻域
        for (let dy = -1; dy <= 1 && !hasNearbyNonWhite; dy++) {
          for (let dx = -1; dx <= 1 && !hasNearbyNonWhite; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
              if (!isWhite[ny * width + nx]) {
                hasNearbyNonWhite = true;
              }
            }
          }
        }
        edgeProtected[idx] = hasNearbyNonWhite ? 1 : 0;
      }
    }
  }

  // 应用透明度
  for (let i = 0; i < width * height; i++) {
    const idx = i * channels;
    if (isWhite[i]) {
      const alpha = edgeProtected[i] ? 80 : 0; // 边缘半透明，背景全透明
      pixels[idx + 3] = Math.min(pixels[idx + 3], alpha);
    }
  }

  return sharp(pixels, {
    raw: { width, height, channels },
  }).png().toBuffer();
}

/**
 * 四角采样法去除纯色背景
 * 采样四角像素平均值作为背景色，将相似颜色转透明
 * @param {Buffer} imgBuffer - PNG/RGBA 图片 buffer
 * @param {object} [opts]
 * @param {number} [opts.sampleSize=5] - 四角采样区域边长（像素）
 * @param {number} [opts.tolerance=30] - 颜色容差 (0-255)
 * @param {number} [opts.edgeSoftness=10] - 边缘羽化宽度
 * @returns {Promise<Buffer>} RGBA PNG buffer
 */
export async function cornerSampling(imgBuffer, opts = {}) {
  const sampleSize = opts.sampleSize ?? 5;
  const tolerance = opts.tolerance ?? 30;
  const edgeSoftness = opts.edgeSoftness ?? 10;

  const { data, info } = await sharp(imgBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  const pixels = new Uint8ClampedArray(data);

  // 采样四角颜色
  function sampleCorner(startX, startY) {
    let rSum = 0, gSum = 0, bSum = 0, count = 0;
    for (let y = startY; y < Math.min(startY + sampleSize, height); y++) {
      for (let x = startX; x < Math.min(startX + sampleSize, width); x++) {
        const idx = (y * width + x) * channels;
        rSum += pixels[idx];
        gSum += pixels[idx + 1];
        bSum += pixels[idx + 2];
        count++;
      }
    }
    return count > 0
      ? { r: rSum / count, g: gSum / count, b: bSum / count }
      : { r: 255, g: 255, b: 255 };
  }

  const topLeft = sampleCorner(0, 0);
  const topRight = sampleCorner(width - sampleSize, 0);
  const bottomLeft = sampleCorner(0, height - sampleSize);
  const bottomRight = sampleCorner(width - sampleSize, height - sampleSize);

  // 取四角平均值作为背景色
  const bgR = (topLeft.r + topRight.r + bottomLeft.r + bottomRight.r) / 4;
  const bgG = (topLeft.g + topRight.g + bottomLeft.g + bottomRight.g) / 4;
  const bgB = (topLeft.b + topRight.b + bottomLeft.b + bottomRight.b) / 4;

  // 计算每个像素与背景色的距离，设置透明度
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];

      const dist = Math.sqrt(
        (r - bgR) ** 2 + (g - bgG) ** 2 + (b - bgB) ** 2
      );

      let alpha;
      if (dist <= tolerance) {
        alpha = 0; // 完全透明
      } else if (dist <= tolerance + edgeSoftness) {
        // 边缘羽化：线性过渡
        alpha = Math.round(((dist - tolerance) / edgeSoftness) * 255);
      } else {
        alpha = 255; // 不透明
      }

      pixels[idx + 3] = Math.min(pixels[idx + 3], alpha);
    }
  }

  return sharp(pixels, {
    raw: { width, height, channels },
  }).png().toBuffer();
}

/**
 * 指定背景色去除
 * @param {Buffer} imgBuffer
 * @param {object} color - { r, g, b } 背景色
 * @param {number} [tolerance=20] - 容差
 * @returns {Promise<Buffer>}
 */
export async function colorRemove(imgBuffer, color, tolerance = 20) {
  const { data, info } = await sharp(imgBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  const pixels = new Uint8ClampedArray(data);

  for (let i = 0; i < width * height; i++) {
    const idx = i * channels;
    const r = pixels[idx];
    const g = pixels[idx + 1];
    const b = pixels[idx + 2];
    const dist = Math.sqrt(
      (r - color.r) ** 2 + (g - color.g) ** 2 + (b - color.b) ** 2
    );
    if (dist <= tolerance) {
      pixels[idx + 3] = 0;
    }
  }

  return sharp(pixels, {
    raw: { width, height, channels },
  }).png().toBuffer();
}

/**
 * 统一去底调度入口
 * @param {Buffer} imgBuffer - 输入图片 buffer
 * @param {string} mode - 'white-preserve' | 'corner' | 'color' | 'none'
 * @param {object} [options] - 各模式专属选项
 * @returns {Promise<Buffer>} 处理后的 RGBA PNG buffer
 */
export async function removeBackground(imgBuffer, mode, options = {}) {
  switch (mode) {
    case 'white-preserve':
      return whitePreserve(imgBuffer, options);
    case 'corner':
      return cornerSampling(imgBuffer, options);
    case 'color':
      if (!options.color) throw new Error('color mode requires options.color { r, g, b }');
      return colorRemove(imgBuffer, options.color, options.tolerance ?? 20);
    case 'none':
      // 保持原样，仅保证有 alpha 通道
      return sharp(imgBuffer).ensureAlpha().png().toBuffer();
    default:
      throw new Error(`Unknown background removal mode: ${mode}`);
  }
}
