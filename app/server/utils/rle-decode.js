/**
 * COCO RLE (Run-Length Encoding) Mask 解码工具
 *
 * 将 moark.com 图像分割接口返回的 RLE counts 解码为二维 0/1 mask 矩阵。
 * 用于 SAM3 等模型返回的像素级分割结果。
 *
 * COCO RLE 使用列优先（Fortran）顺序存储。常见 counts 有三种形态：
 * 1. pycocotools compressed RLE 字符串（ASCII，本身不是 base64）
 * 2. base64 包了一层的 compressed RLE 字符串
 * 3. 未压缩 counts 数组
 * 参考: https://cocodataset.org/#format-data
 */

function decodeCompressedCounts(encoded) {
  const counts = [];
  let p = 0;

  while (p < encoded.length) {
    let x = 0;
    let k = 0;
    let more = true;

    while (more) {
      if (p >= encoded.length) {
        throw new Error("Invalid RLE counts: truncated compressed run");
      }

      const c = encoded.charCodeAt(p) - 48;
      if (c < 0) {
        throw new Error("Invalid RLE counts: unexpected character");
      }

      x |= (c & 0x1f) << (5 * k);
      more = (c & 0x20) !== 0;
      p++;
      k++;

      if (!more && (c & 0x10) !== 0) {
        x |= -1 << (5 * k);
      }
    }

    if (counts.length > 2) {
      x += counts[counts.length - 2];
    }
    counts.push(x);
  }

  return counts;
}

function maybeBase64Decode(value) {
  if (!/^[A-Za-z0-9+/=_-]+$/.test(value) || value.length % 4 === 1) {
    return null;
  }

  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    return Buffer.from(normalized, "base64").toString("latin1");
  } catch {
    return null;
  }
}

function scoreCounts(counts, total) {
  if (!counts.length) return Number.POSITIVE_INFINITY;

  let sum = 0;
  let penalty = 0;
  for (const count of counts) {
    if (!Number.isFinite(count) || count < 0) {
      penalty += total;
      continue;
    }
    sum += count;
  }

  return Math.abs(total - sum) + penalty;
}

function normalizeCounts(rleCounts, total) {
  if (Array.isArray(rleCounts)) {
    return rleCounts.map((count) => Number(count));
  }

  if (typeof rleCounts !== "string" || !rleCounts.length) {
    throw new Error("Invalid RLE counts: expected string or array");
  }

  const candidates = [];
  const addCandidate = (value) => {
    try {
      candidates.push(decodeCompressedCounts(value));
    } catch {
      // Keep trying the other representation; validation below reports a useful error.
    }
  };

  addCandidate(rleCounts);

  const base64Decoded = maybeBase64Decode(rleCounts);
  if (base64Decoded && base64Decoded !== rleCounts) {
    addCandidate(base64Decoded);
  }

  if (!candidates.length) {
    throw new Error("Invalid RLE counts: unable to decode compressed runs");
  }

  candidates.sort((a, b) => scoreCounts(a, total) - scoreCounts(b, total));
  return candidates[0];
}

/**
 * 解码 COCO RLE 格式的 counts
 * @param {string|number[]} rleCounts - RLE counts
 * @param {number} height - mask 高度
 * @param {number} width - mask 宽度
 * @returns {number[][]} 二维数组 [height][width]，1 表示前景，0 表示背景
 */
function rleDecode(rleCounts, height, width) {
  if (!Number.isInteger(height) || !Number.isInteger(width) || height <= 0 || width <= 0) {
    throw new Error(`Invalid RLE size: ${width}x${height}`);
  }

  // 从 RLE counts 创建扁平数组（列优先顺序）
  const total = height * width;
  const counts = normalizeCounts(rleCounts, total);
  const mask = new Uint8Array(total);
  let pos = 0;
  let val = 0;
  for (const count of counts) {
    if (!Number.isFinite(count) || count < 0) {
      throw new Error("Invalid RLE counts: negative or non-finite run length");
    }
    for (let i = 0; i < count && pos < total; i++) {
      mask[pos] = val;
      pos++;
    }
    val = 1 - val; // 切换 0 和 1
  }

  // 将扁平数组转换为二维数组（列优先 → 行优先）
  const result = Array.from({ length: height }, () =>
    new Array(width).fill(0),
  );

  // COCO RLE 使用列优先（Fortran）顺序存储
  let idx = 0;
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (idx < total) {
        result[y][x] = mask[idx];
        idx++;
      }
    }
  }

  return result;
}

/**
 * 从 bbox 区域提取对应的 mask 子区域
 * @param {number[][]} fullMask - 完整 mask 二维数组 [height][width]
 * @param {number[]} bbox - [x1, y1, x2, y2]
 * @returns {Uint8Array} 扁平化的 mask 值 (行优先), 长度为 cropW * cropH
 */
function cropMask(fullMask, bbox) {
  const [x1, y1, x2, y2] = bbox.map(Math.round);
  const cropH = y2 - y1;
  const cropW = x2 - x1;
  const cropped = new Uint8Array(cropW * cropH);

  let idx = 0;
  for (let y = y1; y < y2; y++) {
    for (let x = x1; x < x2; x++) {
      cropped[idx] = (y >= 0 && y < fullMask.length && x >= 0 && x < fullMask[0].length)
        ? fullMask[y][x]
        : 0;
      idx++;
    }
  }

  return cropped;
}

export { rleDecode, cropMask };
