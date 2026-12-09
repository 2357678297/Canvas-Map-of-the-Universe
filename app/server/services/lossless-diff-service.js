import sharp from "sharp";

// 无损拆解（本地后端）：原图 + 修改图 → 自动对齐 → 校色 → 差异 mask → 三层输出。
// 算法为.clean-room 实现（对齐/校色/差异阈值/连通域清理/羽化），不依赖任何上游供应商。
// 移植自产品需求：taozui.name/tools/eraser 的「只换改动那块」语义。

export function isDiffSegmentModel(modelId, model = {}) {
  return String(modelId || "").trim() === "taozui-diff"
    || String(model?.segmentBackend || "").trim() === "local-diff";
}

async function decode(buffer, maxSide) {
  const { data, info } = await sharp(buffer)
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function toGray(img) {
  const { data, width, height } = img;
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  return gray;
}

function downsample(gray, width, height, targetW) {
  const scale = targetW / width;
  const w = Math.max(16, Math.round(width * scale));
  const h = Math.max(16, Math.round(height * scale));
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      out[y * w + x] = gray[sy * width + sx];
    }
  }
  return { gray: out, width: w, height: h };
}

// 粗-精两阶段搜索 scale + translation，最小化灰度 SAD
function searchAlign(origGray, editGray) {
  const coarse = downsample(origGray.gray, origGray.width, origGray.height, 96);
  const coarseEdit = downsample(editGray.gray, editGray.width, editGray.height, 96);
  const scales = [0.94, 0.96, 0.98, 1, 1.02, 1.04, 1.06];
  const offsets = [-8, -4, 0, 4, 8];
  let best = { s: 1, tx: 0, ty: 0, sad: Infinity };
  const margin = 6;
  const sadAt = (src, s, tx, ty, view) => {
    let sum = 0;
    let n = 0;
    for (let y = margin; y < view.height - margin; y += 2) {
      for (let x = margin; x < view.width - margin; x += 2) {
        const sx = (x - tx) / s;
        const sy = (y - ty) / s;
        if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue;
        const d = src.gray[Math.floor(sy) * src.width + Math.floor(sx)] - view.gray[y * view.width + x];
        sum += Math.abs(d);
        n += 1;
      }
    }
    return n ? sum / n : Infinity;
  };
  for (const s of scales) {
    for (const ty of offsets) {
      for (const tx of offsets) {
        const sad = sadAt(coarseEdit, s, tx, ty, coarse);
        if (sad < best.sad) best = { s, tx, ty, sad };
      }
    }
  }
  const fine = downsample(origGray.gray, origGray.width, origGray.height, 256);
  const fineEdit = downsample(editGray.gray, editGray.width, editGray.height, 256);
  const ratio = fine.width / coarse.width;
  let refined = { s: best.s, tx: best.tx * ratio, ty: best.ty * ratio, sad: best.sad };
  for (let s = best.s - 0.02; s <= best.s + 0.0201; s += 0.005) {
    for (let ty = Math.round(refined.ty) - 4; ty <= Math.round(refined.ty) + 4; ty += 1) {
      for (let tx = Math.round(refined.tx) - 4; tx <= Math.round(refined.tx) + 4; tx += 1) {
        const sad = sadAt(fineEdit, s, tx, ty, fine);
        if (sad < refined.sad) refined = { s, tx, ty, sad };
      }
    }
  }
  const fullRatio = origGray.width / fine.width;
  return { sx: refined.s, sy: refined.s, tx: refined.tx * fullRatio, ty: refined.ty * fullRatio, sad: refined.sad };
}

async function warpFromRaw(editData, editW, editH, width, height, align) {
  const targetW = Math.max(1, Math.round(width * align.sx));
  const targetH = Math.max(1, Math.round(height * align.sy));
  const resized = await sharp(Buffer.from(editData), { raw: { width: editW, height: editH, channels: 4 } })
    .resize({ width: targetW, height: targetH, fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  // 手动落位：先裁重叠区再逐像素贴回，缩放后比画布大/负偏移都不会越界报错
  const left = Math.round(align.tx);
  const top = Math.round(align.ty);
  const srcLeft = Math.max(0, -left);
  const srcTop = Math.max(0, -top);
  const dstLeft = Math.max(0, left);
  const dstTop = Math.max(0, top);
  const copyW = Math.min(targetW - srcLeft, width - dstLeft);
  const copyH = Math.min(targetH - srcTop, height - dstTop);
  const out = Buffer.alloc(width * height * 4);
  if (copyW > 0 && copyH > 0) {
    const src = resized.data;
    for (let y = 0; y < copyH; y += 1) {
      const sRow = ((srcTop + y) * targetW + srcLeft) * 4;
      const dRow = ((dstTop + y) * width + dstLeft) * 4;
      src.copy(out, dRow, sRow, sRow + copyW * 4);
    }
  }
  return out;
}

function channelDist(a, b, pixelCount) {
  const dist = new Float32Array(pixelCount);
  for (let i = 0, p = 0; i < pixelCount; i += 1, p += 4) {
    const dr = Math.abs(a[p] - b[p]);
    const dg = Math.abs(a[p + 1] - b[p + 1]);
    const db = Math.abs(a[p + 2] - b[p + 2]);
    dist[i] = Math.max(dr, dg, db);
  }
  return dist;
}

// 用「未改动样本」对修改图做每通道 gain/offset 最小二乘校色
function fitCorrection(orig, edit, dist, sampleThreshold) {
  const sums = [0, 1, 2].map(() => ({ sxx: 0, sx: 0, sy: 0, sxy: 0, n: 0 }));
  const stride = 1;
  for (let i = 0, p = 0; i < dist.length; i += stride, p += 4 * stride) {
    if (dist[i] > sampleThreshold) continue;
    for (let c = 0; c < 3; c += 1) {
      const x = edit[p + c];
      const y = orig[p + c];
      const acc = sums[c];
      acc.sxx += x * x;
      acc.sx += x;
      acc.sy += y;
      acc.sxy += x * y;
      acc.n += 1;
    }
  }
  return sums.map((acc) => {
    if (acc.n < 500) return { gain: 1, offset: 0, samples: acc.n };
    const denom = acc.n * acc.sxx - acc.sx * acc.sx;
    if (Math.abs(denom) < 1e-6) return { gain: 1, offset: (acc.sy - acc.sx) / acc.n, samples: acc.n };
    const gain = (acc.n * acc.sxy - acc.sx * acc.sy) / denom;
    const offset = (acc.sy - gain * acc.sx) / acc.n;
    return { gain: Math.min(2, Math.max(0.2, gain)), offset: Math.min(80, Math.max(-80, offset)), samples: acc.n };
  });
}

function applyCorrection(edit, corr) {
  const out = Buffer.from(edit);
  for (let p = 0; p < out.length; p += 4) {
    for (let c = 0; c < 3; c += 1) {
      out[p + c] = Math.max(0, Math.min(255, Math.round(edit[p + c] * corr[c].gain + corr[c].offset)));
    }
  }
  return out;
}

// 3x3 多数滤波去孤立点
function majorityFilter(mask, width, height) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let ones = 0;
      let total = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          ones += mask[yy * width + xx];
          total += 1;
        }
      }
      out[y * width + x] = ones * 2 > total ? 1 : 0;
    }
  }
  return out;
}

// 连通域清理：丢掉面积过小的碎片
function pruneComponents(mask, width, height, minArea) {
  const labels = new Int32Array(mask.length).fill(-1);
  const stack = [];
  let next = 0;
  const sizes = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start] !== -1) continue;
    const label = next++;
    let size = 0;
    stack.length = 0;
    stack.push(start);
    labels[start] = label;
    while (stack.length) {
      const idx = stack.pop();
      size += 1;
      const x = idx % width;
      const y = (idx - x) / width;
      const neighbors = [
        x > 0 ? idx - 1 : -1,
        x < width - 1 ? idx + 1 : -1,
        y > 0 ? idx - width : -1,
        y < height - 1 ? idx + width : -1,
      ];
      for (const nIdx of neighbors) {
        if (nIdx < 0 || labels[nIdx] !== -1 || !mask[nIdx]) continue;
        labels[nIdx] = label;
        stack.push(nIdx);
      }
    }
    sizes[label] = size;
  }
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] && sizes[labels[i]] >= minArea) out[i] = 1;
  }
  return out;
}

// 二项核 3x3 两遍羽化（纯 JS，避免 sharp 单通道 raw 的通道数歧义）
function featherMask(mask, width, height) {
  const blurOnce = (src) => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let sum = 0;
        let weight = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            const k = (dx === 0 && dy === 0) ? 4 : (dx === 0 || dy === 0) ? 2 : 1;
            sum += src[yy * width + xx] * k;
            weight += k;
          }
        }
        out[y * width + x] = sum / weight;
      }
    }
    return out;
  };
  let cur = Float32Array.from(mask);
  cur = blurOnce(cur);
  cur = blurOnce(cur);
  const out = Buffer.alloc(width * height);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.round(cur[i] * 255);
  return out;
}

function encodeRGBA(data, width, height) {
  return sharp(Buffer.from(data), { raw: { width, height, channels: 4 } }).png({ compressionLevel: 6 }).toBuffer();
}

export async function buildLosslessDiffLayers({ originalBuffer, editedBuffer, maxSide = 2048, log = () => {} }) {
  const orig = await decode(originalBuffer, maxSide);
  const editRaw0 = await decode(editedBuffer, maxSide);
  const width = orig.width;
  const height = orig.height;
  // 宽高比不一致时先按原图比例中心裁修改图，避免拉伸伪差异
  const aspectO = width / height;
  const aspectE = editRaw0.width / editRaw0.height;
  let editData = editRaw0.data;
  let editW = editRaw0.width;
  let editH = editRaw0.height;
  let aspectCrop = null;
  if (Math.abs(aspectE - aspectO) > 0.02) {
    let cw = editW;
    let ch = editH;
    if (aspectE > aspectO) cw = Math.round(editH * aspectO);
    else ch = Math.round(editW / aspectO);
    const ox = Math.floor((editW - cw) / 2);
    const oy = Math.floor((editH - ch) / 2);
    const cropped = Buffer.alloc(cw * ch * 4);
    for (let y = 0; y < ch; y += 1) {
      editRaw0.data.copy(cropped, y * cw * 4, ((oy + y) * editW + ox) * 4, ((oy + y) * editW + ox + cw) * 4);
    }
    aspectCrop = { from: `${editW}x${editH}`, to: `${cw}x${ch}`, ox, oy };
    editData = cropped;
    editW = cw;
    editH = ch;
  }
  const origGray = { gray: toGray(orig), width, height };
  const editGray = { gray: toGray({ data: editData, width: editW, height: editH }), width: editW, height: editH };
  const align = searchAlign(origGray, editGray);
  const aligned = await warpFromRaw(editData, editW, editH, width, height, align);

  let dist = channelDist(orig.data, aligned, width * height);
  const corr = fitCorrection(orig.data, aligned, dist, 24);
  const corrected = applyCorrection(aligned, corr);
  dist = channelDist(orig.data, corrected, width * height);

  const threshold = 24;
  let mask = new Uint8Array(width * height);
  let changed = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (dist[i] > threshold) {
      mask[i] = 1;
      changed += 1;
    }
  }
  const coverage = changed / mask.length;
  if (coverage < 0.0005) {
    log("[DIFF/NO-CHANGE]", { coverage, align });
    return null;
  }
  mask = majorityFilter(mask, width, height);
  mask = pruneComponents(mask, width, height, Math.max(64, Math.round(mask.length * 0.002)));
  const alpha = featherMask(mask, width, height);

  let maskArea = 0;
  for (let i = 0; i < mask.length; i += 1) maskArea += mask[i];
  const finalCoverage = maskArea / mask.length;
  if (finalCoverage < 0.0005) {
    log("[DIFF/NO-CHANGE-AFTER-CLEAN]", { coverage, finalCoverage });
    return null;
  }

  const composite = Buffer.alloc(width * height * 4);
  const patch = Buffer.alloc(width * height * 4);
  for (let i = 0, p = 0; i < mask.length; i += 1, p += 4) {
    const a = alpha[i];
    composite[p] = a > 127 ? corrected[p] : orig.data[p];
    composite[p + 1] = a > 127 ? corrected[p + 1] : orig.data[p + 1];
    composite[p + 2] = a > 127 ? corrected[p + 2] : orig.data[p + 2];
    composite[p + 3] = 255;
    patch[p] = corrected[p];
    patch[p + 1] = corrected[p + 1];
    patch[p + 2] = corrected[p + 2];
    patch[p + 3] = a;
  }

  log("[DIFF/OK]", {
    width,
    height,
    align: { sx: Number(align.sx.toFixed(4)), tx: Math.round(align.tx), ty: Math.round(align.ty), sad: Math.round(align.sad) },
    corr: corr.map(c => ({ gain: Number(c.gain.toFixed(3)), offset: Math.round(c.offset) })),
    coverage: Number(finalCoverage.toFixed(4)),
    ...(aspectCrop ? { aspectCrop } : {}),
  });

  const [compositeBuf, patchBuf, origBuf] = await Promise.all([
    encodeRGBA(composite, width, height),
    encodeRGBA(patch, width, height),
    encodeRGBA(orig.data, width, height),
  ]);
  return [
    { label: "无损合成", localDiffBuffer: compositeBuf, width, height },
    { label: "改动区域", localDiffBuffer: patchBuf, width, height },
    { label: "原图背景", localDiffBuffer: origBuf, width, height },
  ];
}
