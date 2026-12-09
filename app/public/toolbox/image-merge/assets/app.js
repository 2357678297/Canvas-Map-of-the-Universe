/* ═══════════════════════════════════
   图片拼接工具 — 主逻辑（完整版）
   支持长条拼接 + 网格拼图
   所有操作在浏览器本地完成
   ═══════════════════════════════════ */

(function() {
  'use strict';

  // ─── State ───
  const state = {
    images: [],
    mode: 'strip',          // 'strip' | 'grid'
    direction: 'horizontal', // strip 用
    cols: 3,                 // grid 用
    gap: 4,
    bgColor: '#ffffff',
    bgTransparent: false,
    outWidth: 0,            // 0 = auto
    format: 'png',          // 'png' | 'jpeg' | 'webp'
    isMerging: false,
  };

  // ─── DOM refs ───
  const $ = id => document.getElementById(id);
  const uploadZone     = $('uploadZone');
  const fileInput      = $('fileInput');
  const previewSection = $('previewSection');
  const previewList    = $('previewList');
  const imageCount     = $('imageCount');
  const addMoreBtn     = $('addMoreBtn');
  const optionsSection = $('optionsSection');
  const mergeBtn       = $('mergeBtn');
  const downloadBtn    = $('downloadBtn');
  const resetBtn       = $('resetBtn');
  const resultSection  = $('resultSection');
  const resultCanvas   = $('resultCanvas');
  const gapSlider      = $('gapSlider');
  const gapValue       = $('gapValue');
  const bgColorInput   = $('bgColor');
  const dirRow         = $('dirRow');
  const colsRow        = $('colsRow');
  const colsSlider     = $('colsSlider');
  const colsValue      = $('colsValue');
  const outWidth       = $('outWidth');
  const outWValue      = $('outWValue');

  // ─── Upload: click ───
  uploadZone.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', (e) => {
    handleFiles(e.target.files);
    fileInput.value = '';
  });

  // ─── Upload: drag & drop ───
  uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('dragover');
  });
  uploadZone.addEventListener('dragleave', () => {
    uploadZone.classList.remove('dragover');
  });
  uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('dragover');
    handleFiles(e.dataTransfer.files);
  });

  addMoreBtn.addEventListener('click', () => fileInput.click());

  // ─── handleFiles ───
  function handleFiles(fileList) {
    const valid = [];
    for (const f of fileList) {
      if (f.type.startsWith('image/')) valid.push(f);
    }
    if (valid.length === 0) { toast('请选择图片文件'); return; }
    let loaded = 0;
    for (const f of valid) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          state.images.push({ name: f.name, img, w: img.width, h: img.height });
          loaded++;
          if (loaded === valid.length) { renderPreviews(); updateVisibility(); }
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(f);
    }
  }

  // ─── Render Previews ───
  function renderPreviews() {
    previewList.innerHTML = '';
    state.images.forEach((item, i) => {
      const div = document.createElement('div');
      div.className = 'preview-item';
      div.innerHTML = `<img src="${item.img.src}" alt="${item.name}"><button class="remove-btn" data-index="${i}">✕</button><span class="order-badge">${i + 1}</span>`;
      previewList.appendChild(div);
    });
    previewList.querySelectorAll('.remove-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.images.splice(parseInt(btn.dataset.index, 10), 1);
        renderPreviews(); updateVisibility();
      });
    });
    imageCount.textContent = state.images.length;
  }

  // ─── Update UI visibility ───
  function updateVisibility() {
    const count = state.images.length;
    previewSection.hidden = count === 0;
    optionsSection.hidden = count < 2;
    if (count < 2) resultSection.hidden = true;
    mergeBtn.disabled = count < 2;
    resetBtn.hidden = count === 0;
    downloadBtn.hidden = true;
    resultSection.hidden = true;
    // Toggle direction/cols rows
    dirRow.hidden = state.mode !== 'strip';
    colsRow.hidden = state.mode !== 'grid';
  }

  // ─── Mode toggle ───
  document.querySelectorAll('[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-mode]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.mode = btn.dataset.mode;
      updateVisibility();
    });
  });

  // ─── Direction toggle ───
  document.querySelectorAll('[data-dir]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-dir]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.direction = btn.dataset.dir;
    });
  });

  // ─── Gap slider ───
  gapSlider.addEventListener('input', () => {
    state.gap = parseInt(gapSlider.value, 10);
    gapValue.textContent = state.gap;
  });

  // ─── Columns slider ───
  colsSlider.addEventListener('input', () => {
    state.cols = parseInt(colsSlider.value, 10);
    colsValue.textContent = state.cols;
  });

  // ─── Output width ───
  outWidth.addEventListener('input', () => {
    const v = parseInt(outWidth.value, 10);
    state.outWidth = (v > 0 && !isNaN(v)) ? v : 0;
    outWValue.textContent = state.outWidth > 0 ? state.outWidth : '限宽-自动';
  });
  // 默认限宽 1080
  state.outWidth = 1080;
  outWidth.value = 1080;
  outWValue.textContent = '1080';

  // ─── Background color ───
  bgColorInput.addEventListener('input', () => {
    state.bgColor = bgColorInput.value;
    state.bgTransparent = false;
    document.querySelectorAll('[data-bg]').forEach(b => b.classList.remove('active'));
  });
  document.querySelectorAll('[data-bg]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-bg]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const val = btn.dataset.bg;
      if (val === 'none') { state.bgTransparent = true; }
      else { state.bgColor = val; bgColorInput.value = val; state.bgTransparent = false; }
    });
  });

  // ─── Format toggle ───
  document.querySelectorAll('[data-fmt]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-fmt]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.format = btn.dataset.fmt;
    });
  });

  // ─── Merge ───
  mergeBtn.addEventListener('click', mergeImages);

  async function mergeImages() {
    if (state.images.length < 2 || state.isMerging) return;
    state.isMerging = true;
    mergeBtn.disabled = true;
    mergeBtn.innerHTML = '<span class="spinner"></span> 合成中…';
    await sleep(50);

    const items = state.images;
    const gap = state.gap;
    const imgs = items.map(x => x.img);

    let canvasW, canvasH;

    // ── 限宽：所有图片统一到指定宽度 ──
    const limitW = state.outWidth > 0 ? state.outWidth : 1080;

    if (state.mode === 'strip') {
      // ── 长条拼接 ──
      const isH = state.direction === 'horizontal';
      const scaled = [];

      if (isH) {
        // 横向：统一高度，宽度等比
        const targetH = Math.max(...imgs.map(img => img.height));
        for (const img of imgs) {
          const r = targetH / img.height;
          scaled.push({ w: Math.round(img.width * r), h: targetH });
        }
        canvasW = scaled.reduce((s, c) => s + c.w, 0) + gap * (imgs.length - 1);
        canvasH = targetH;
        // 如果总宽超限宽，整体缩放
        if (canvasW > limitW) {
          const r2 = limitW / canvasW;
          canvasW = limitW;
          canvasH = Math.round(canvasH * r2);
          for (const s of scaled) { s.w = Math.round(s.w * r2); s.h = Math.round(s.h * r2); }
        }
      } else {
        // 纵向：统一宽度 = limitW，高度等比
        for (const img of imgs) {
          const r = limitW / img.width;
          scaled.push({ w: limitW, h: Math.round(img.height * r) });
        }
        canvasW = limitW;
        canvasH = scaled.reduce((s, c) => s + c.h, 0) + gap * (imgs.length - 1);
      }

      resultCanvas.width = canvasW;
      resultCanvas.height = canvasH;
      const ctx = resultCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (state.bgTransparent) { ctx.clearRect(0, 0, canvasW, canvasH); }
      else { ctx.fillStyle = state.bgColor; ctx.fillRect(0, 0, canvasW, canvasH); }

      let offset = 0;
      for (let i = 0; i < imgs.length; i++) {
        const s = scaled[i];
        if (isH) {
          ctx.drawImage(imgs[i], offset, Math.round((canvasH - s.h) / 2), s.w, s.h);
          offset += s.w + gap;
        } else {
          ctx.drawImage(imgs[i], Math.round((canvasW - s.w) / 2), offset, s.w, s.h);
          offset += s.h + gap;
        }
      }

    } else {
      // ── 网格拼图 ──
      const cols = Math.min(state.cols, imgs.length);
      const rows = Math.ceil(imgs.length / cols);
      const cellCount = rows * cols;

      // 网格总宽 = limitW，每格等宽
      const cellW = Math.floor((limitW - gap * (cols - 1)) / cols);
      // 根据图片平均宽高比算格子高度（1:1 方形格子也可以，看效果）
      const ratios = imgs.map(img => img.width / img.height);
      const avgRatio = ratios.reduce((a, b) => a + b, 0) / ratios.length;
      const cellH = Math.round(cellW / avgRatio);

      const totalGapX = gap * (cols - 1);
      const totalGapY = gap * (rows - 1);
      canvasW = limitW;
      canvasH = cellH * rows + totalGapY;

      resultCanvas.width = canvasW;
      resultCanvas.height = canvasH;
      const ctx = resultCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (state.bgTransparent) { ctx.clearRect(0, 0, canvasW, canvasH); }
      else { ctx.fillStyle = state.bgColor; ctx.fillRect(0, 0, canvasW, canvasH); }

      for (let i = 0; i < cellCount; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = col * (cellW + gap);
        const y = row * (cellH + gap);
        if (i < imgs.length) {
          // cover 模式：裁切居中
          const img = imgs[i];
          const sx = Math.max(0, (img.width - img.height * (cellW / cellH)) / 2);
          const sy = Math.max(0, (img.height - img.width / (cellW / cellH)) / 2);
          const sw = Math.min(img.width, img.height * (cellW / cellH));
          const sh = Math.min(img.height, img.width / (cellW / cellH));
          ctx.drawImage(img, Math.round(sx), Math.round(sy), Math.round(sw), Math.round(sh), x, y, cellW, cellH);
        } else {
          // 空 cell 留白
          if (!state.bgTransparent) {
            ctx.fillStyle = state.bgColor;
            ctx.fillRect(x, y, cellW, cellH);
          }
        }
      }
    }

    // Show result
    resultSection.hidden = false;
    downloadBtn.hidden = false;
    state.isMerging = false;
    mergeBtn.disabled = false;
    mergeBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:4px"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg> 重新合成';
    toast('合成完成，共 ' + imgs.length + ' 张图片');
  }

  // ─── Download ───
  downloadBtn.addEventListener('click', () => {
    const fmtMap = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
    const extMap = { png: 'png', jpeg: 'jpg', webp: 'webp' };
    const mime = fmtMap[state.format] || 'image/png';
    const ext = extMap[state.format] || 'png';
    const dataUrl = resultCanvas.toDataURL(mime, 0.92);
    const link = document.createElement('a');
    link.download = '拼接结果_' + Date.now() + '.' + ext;
    link.href = dataUrl;
    link.click();
  });

  // ─── Reset ───
  resetBtn.addEventListener('click', () => {
    if (state.images.length === 0) return;
    if (!confirm('确定清空所有图片？')) return;
    state.images = [];
    renderPreviews();
    updateVisibility();
    resultSection.hidden = true;
    downloadBtn.hidden = true;
    toast('已清空');
  });

  // ─── Toast ───
  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300); }, 2000);
  }

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ─── Init ───
  updateVisibility();

})();
