/* ═══════════════════════════════════
   图片缩放工具 — 主逻辑
   所有操作在浏览器本地完成
   ═══════════════════════════════════ */

(function() {
  'use strict';

  // ─── State ───
  const state = {
    images: [],           // Array<{ name, img: HTMLImageElement, result?: dataURL }>
    width: 800,
    height: 600,
    keepRatio: true,
    mode: 'fit',          // fit, fill, stretch
    format: 'png',
    quality: 92,
    isProcessing: false,
    activeResult: 0,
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
  const actionsSection = $('actionsSection');
  const resizeBtn      = $('resizeBtn');
  const downloadBtn    = $('downloadBtn');
  const downloadAllBtn = $('downloadAllBtn');
  const resetBtn       = $('resetBtn');
  const resultSection  = $('resultSection');
  const resultTabs     = $('resultTabs');
  const resultView     = $('resultView');
  const resultCanvas   = $('resultCanvas');
  const widthInput     = $('widthInput');
  const heightInput    = $('heightInput');
  const keepRatioCb    = $('keepRatio');
  const qualitySlider  = $('qualitySlider');
  const qualityVal     = $('qualityVal');
  const origDims       = $('origDims');
  const newDims        = $('newDims');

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
    if (valid.length === 0) {
      toast('请选择图片文件');
      return;
    }
    let loaded = 0;
    for (const f of valid) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          state.images.push({ name: f.name, img });
          loaded++;
          if (loaded === valid.length) {
            renderPreviews();
            updateVisibility();
            showOriginInfo();
          }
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
      div.innerHTML = [
        '<img src="' + item.img.src + '" alt="' + item.name + '">',
        '<button class="remove-btn" data-index="' + i + '">✕</button>',
        '<span class="order-badge">' + (i + 1) + '</span>'
      ].join('');
      previewList.appendChild(div);
    });
    previewList.querySelectorAll('.remove-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.index, 10);
        state.images.splice(idx, 1);
        renderPreviews();
        updateVisibility();
      });
    });
    imageCount.textContent = state.images.length;
  }

  // ─── Show origin info ───
  function showOriginInfo() {
    if (state.images.length === 0) return;
    const active = state.activeResult < state.images.length ? state.images[state.activeResult] : state.images[0];
    if (active) {
      origDims.textContent = active.img.width + ' x ' + active.img.height;
      calculateNewDims(active.img);
    }
  }

  function calculateNewDims(img) {
    let w = parseInt(widthInput.value, 10) || state.width;
    let h = parseInt(heightInput.value, 10) || state.height;
    if (state.keepRatio && img) {
      const ratio = img.width / img.height;
      if (state.mode === 'fit') {
        // Fit within target
        if (w / h > ratio) {
          w = Math.round(h * ratio);
        } else {
          h = Math.round(w / ratio);
        }
      } else if (state.mode === 'fill') {
        // Fill target (crop)
        if (w / h > ratio) {
          h = Math.round(w / ratio);
        } else {
          w = Math.round(h * ratio);
        }
      }
      // stretch = no ratio preservation
    }
    newDims.textContent = w + ' x ' + h;
  }

  // ─── Update UI visibility ───
  function updateVisibility() {
    const count = state.images.length;
    previewSection.hidden = count === 0;
    optionsSection.hidden = count === 0;
    actionsSection.hidden = count === 0;
    resizeBtn.hidden = count === 0;
    resetBtn.hidden = count === 0;
    if (count === 0) {
      resultSection.hidden = true;
      downloadBtn.hidden = true;
      downloadAllBtn.hidden = true;
    }
  }

  // ─── Width/Height inputs ───
  widthInput.addEventListener('input', () => {
    state.width = parseInt(widthInput.value, 10) || 1;
    if (state.keepRatio && state.images.length > 0) {
      const idx = state.activeResult < state.images.length ? state.activeResult : 0;
      const img = state.images[idx].img;
      const ratio = img.width / img.height;
      heightInput.value = Math.round(state.width / ratio);
      state.height = parseInt(heightInput.value, 10);
    }
    showOriginInfo();
  });

  heightInput.addEventListener('input', () => {
    state.height = parseInt(heightInput.value, 10) || 1;
    if (state.keepRatio && state.images.length > 0) {
      const idx = state.activeResult < state.images.length ? state.activeResult : 0;
      const img = state.images[idx].img;
      const ratio = img.width / img.height;
      widthInput.value = Math.round(state.height * ratio);
      state.width = parseInt(widthInput.value, 10);
    }
    showOriginInfo();
  });

  keepRatioCb.addEventListener('change', () => {
    state.keepRatio = keepRatioCb.checked;
    if (state.keepRatio && state.images.length > 0) {
      const idx = state.activeResult < state.images.length ? state.activeResult : 0;
      const img = state.images[idx].img;
      const ratio = img.width / img.height;
      heightInput.value = Math.round(state.width / ratio);
      state.height = parseInt(heightInput.value, 10);
    }
    showOriginInfo();
  });

  // ─── Quality slider ───
  qualitySlider.addEventListener('input', () => {
    state.quality = parseInt(qualitySlider.value, 10);
    qualityVal.textContent = state.quality + '%';
  });

  // ─── Mode toggle ───
  document.querySelectorAll('[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-mode]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.mode = btn.dataset.mode;
      showOriginInfo();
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

  // ─── Resize ───
  resizeBtn.addEventListener('click', resizeImages);

  async function resizeImages() {
    if (state.images.length === 0) return;
    if (state.isProcessing) return;
    state.isProcessing = true;
    resizeBtn.disabled = true;
    resizeBtn.innerHTML = '<span class="spinner"></span>缩放中…';

    await sleep(50);

    const targetW = parseInt(widthInput.value, 10) || state.width;
    const targetH = parseInt(heightInput.value, 10) || state.height;
    const mode = state.mode;
    const keepRatio = state.keepRatio;
    const fmt = state.format;
    const quality = state.quality / 100;
    const mimeType = fmt === 'jpeg' ? 'image/jpeg' : (fmt === 'webp' ? 'image/webp' : 'image/png');

    for (const item of state.images) {
      const img = item.img;
      const srcW = img.width;
      const srcH = img.height;
      const srcRatio = srcW / srcH;
      const tgtRatio = targetW / targetH;

      let drawW, drawH, dx, dy, canvasW, canvasH;

      if (mode === 'stretch') {
        // Just stretch to fill
        canvasW = targetW;
        canvasH = targetH;
        drawW = targetW;
        drawH = targetH;
        dx = 0;
        dy = 0;
      } else if (mode === 'fit') {
        // Fit within bounds, keep ratio
        if (keepRatio) {
          if (tgtRatio > srcRatio) {
            canvasW = Math.round(targetH * srcRatio);
            canvasH = targetH;
          } else {
            canvasW = targetW;
            canvasH = Math.round(targetW / srcRatio);
          }
        } else {
          canvasW = targetW;
          canvasH = targetH;
        }
        drawW = canvasW;
        drawH = canvasH;
        dx = 0;
        dy = 0;
      } else if (mode === 'fill') {
        // Fill bounds, may crop
        canvasW = targetW;
        canvasH = targetH;
        if (keepRatio) {
          if (tgtRatio > srcRatio) {
            drawW = Math.round(targetH * srcRatio);
            drawH = targetH;
            dx = Math.round((targetW - drawW) / 2);
            dy = 0;
          } else {
            drawW = targetW;
            drawH = Math.round(targetW / srcRatio);
            dx = 0;
            dy = Math.round((targetH - drawH) / 2);
          }
        } else {
          drawW = targetW;
          drawH = targetH;
          dx = 0;
          dy = 0;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext('2d');

      // For JPEG, fill with white background
      if (fmt === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvasW, canvasH);
      }

      ctx.drawImage(img, dx, dy, drawW, drawH);

      item.result = canvas.toDataURL(mimeType, quality);
    }

    // Show results
    state.activeResult = 0;
    renderResults();
    resultSection.hidden = false;
    downloadBtn.hidden = false;
    if (state.images.length > 1) {
      downloadAllBtn.hidden = false;
    }

    state.isProcessing = false;
    resizeBtn.disabled = false;
    resizeBtn.innerHTML = '📐 开始缩放';
    toast('✅ 已缩放 ' + state.images.length + ' 张图片');
  }

  // ─── Render Results ───
  function renderResults() {
    resultTabs.innerHTML = '';
    state.images.forEach((item, i) => {
      const tab = document.createElement('button');
      tab.className = 'result-tab' + (i === state.activeResult ? ' active' : '');
      tab.textContent = item.name.length > 20 ? item.name.slice(0, 17) + '…' : item.name;
      tab.addEventListener('click', () => {
        state.activeResult = i;
        renderResults();
      });
      resultTabs.appendChild(tab);
    });

    const active = state.images[state.activeResult];
    if (active && active.result) {
      const img = new Image();
      img.onload = () => {
        resultCanvas.width = img.width;
        resultCanvas.height = img.height;
        const ctx = resultCanvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        resultCanvas.style.maxWidth = '100%';
        resultCanvas.style.height = 'auto';
      };
      img.src = active.result;
    }
  }

  // ─── Download single ───
  downloadBtn.addEventListener('click', () => {
    const active = state.images[state.activeResult];
    if (!active || !active.result) return;
    const ext = state.format === 'jpeg' ? 'jpg' : state.format;
    const link = document.createElement('a');
    link.download = active.name.replace(/\.[^.]+$/, '') + '_缩放.' + ext;
    link.href = active.result;
    link.click();
  });

  // ─── Download all as ZIP ───
  downloadAllBtn.addEventListener('click', downloadAllAsZip);

  async function downloadAllAsZip() {
    const hasResults = state.images.some(item => item.result);
    if (!hasResults) {
      toast('请先缩放图片');
      return;
    }

    downloadAllBtn.disabled = true;
    downloadAllBtn.innerHTML = '<span class="spinner"></span>打包中…';

    await sleep(50);

    try {
      const JSZip = await loadJSZip();
      const zip = new JSZip();
      const ext = state.format === 'jpeg' ? 'jpg' : state.format;

      for (const item of state.images) {
        if (item.result) {
          const data = dataURLToBlob(item.result);
          const name = item.name.replace(/\.[^.]+$/, '') + '_缩放.' + ext;
          zip.file(name, data);
        }
      }

      const blob = await zip.generateAsync({ type: 'blob' });
      const link = document.createElement('a');
      link.download = '缩放结果_' + Date.now() + '.zip';
      link.href = URL.createObjectURL(blob);
      link.click();
      URL.revokeObjectURL(link.href);
      toast('✅ 已打包 ' + state.images.length + ' 张图片');
    } catch (err) {
      toast('打包失败: ' + err.message);
    }

    downloadAllBtn.disabled = false;
    downloadAllBtn.innerHTML = '⬇ 全部下载 (ZIP)';
  }

  // ─── Load JSZip from CDN ───
  function loadJSZip() {
    return new Promise((resolve, reject) => {
      if (window.JSZip) return resolve(window.JSZip);
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
      script.onload = () => resolve(window.JSZip);
      script.onerror = () => reject(new Error('无法加载 JSZip'));
      document.head.appendChild(script);
    });
  }

  // ─── dataURL to Blob ───
  function dataURLToBlob(dataURL) {
    const parts = dataURL.split(',');
    const mime = parts[0].match(/:(.*?);/)[1];
    const b64 = atob(parts[1]);
    const arr = new Uint8Array(b64.length);
    for (let i = 0; i < b64.length; i++) {
      arr[i] = b64.charCodeAt(i);
    }
    return new Blob([arr], { type: mime });
  }

  // ─── Reset ───
  resetBtn.addEventListener('click', () => {
    if (state.images.length === 0) return;
    if (!confirm('确定清空所有图片？')) return;
    state.images = [];
    state.activeResult = 0;
    renderPreviews();
    updateVisibility();
    resultSection.hidden = true;
    downloadBtn.hidden = true;
    downloadAllBtn.hidden = true;
    toast('已清空');
  });

  // ─── Toast ───
  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .3s';
      setTimeout(() => el.remove(), 300);
    }, 2000);
  }

  // ─── Sleep ───
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ─── Init ───
  updateVisibility();

})();
