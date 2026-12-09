/* ═══════════════════════════════════
   图片水印工具 — 主逻辑
   所有操作在浏览器本地完成
   ═══════════════════════════════════ */

(function() {
  'use strict';

  // ─── State ───
  const state = {
    images: [],           // Array<{ name, img: HTMLImageElement, result?: dataURL }>
    wmImg: null,          // HTMLImageElement for watermark
    wmWidth: 30,          // percent of base image width
    opacity: 50,
    posX: 50,
    posY: 50,
    align: 'center',
    format: 'png',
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
  const watermarkSection = $('watermarkSection');
  const wmUploadZone   = $('wmUploadZone');
  const wmFileInput    = $('wmFileInput');
  const wmPreview      = $('wmPreview');
  const wmPreviewImg   = $('wmPreviewImg');
  const wmChangeBtn    = $('wmChangeBtn');
  const optionsSection = $('optionsSection');
  const applyBtn       = $('applyBtn');
  const downloadBtn    = $('downloadBtn');
  const downloadAllBtn = $('downloadAllBtn');
  const resetBtn       = $('resetBtn');
  const resultSection  = $('resultSection');
  const resultTabs     = $('resultTabs');
  const resultView     = $('resultView');
  const resultCanvas   = $('resultCanvas');
  const wmWidthSlider  = $('wmWidth');
  const wmWidthVal     = $('wmWidthVal');
  const opacitySlider  = $('opacity');
  const opacityVal     = $('opacityVal');
  const posXSlider     = $('posX');
  const posXVal        = $('posXVal');
  const posYSlider     = $('posY');
  const posYVal        = $('posYVal');

  // ─── Upload: main images ───
  uploadZone.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', (e) => {
    handleFiles(e.target.files);
    fileInput.value = '';
  });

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
          }
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(f);
    }
  }

  // ─── Upload: watermark image ───
  wmUploadZone.addEventListener('click', () => wmFileInput.click());

  wmFileInput.addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!f.type.startsWith('image/')) {
      toast('请选择图片文件');
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        state.wmImg = img;
        wmPreviewImg.src = img.src;
        wmPreview.hidden = false;
        wmUploadZone.style.display = 'none';
        updateVisibility();
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(f);
    wmFileInput.value = '';
  });

  wmChangeBtn.addEventListener('click', () => wmFileInput.click());

  // ─── Render Previews ───
  function renderPreviews() {
    previewList.innerHTML = '';
    state.images.forEach((item, i) => {
      const div = document.createElement('div');
      div.className = 'preview-item';
      div.innerHTML = [
        '<img src="' + item.img.src + '" alt="' + item.name + '">',
        '<button class="remove-btn" data-index="' + i + '">\u2715</button>',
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

  // ─── Update UI visibility ───
  function updateVisibility() {
    const count = state.images.length;
    const hasWm = state.wmImg !== null;
    previewSection.hidden = count === 0;
    watermarkSection.hidden = count === 0;
    optionsSection.hidden = count === 0 || !hasWm;
    applyBtn.hidden = count === 0 || !hasWm;
    resetBtn.hidden = count === 0;
    if (count === 0 || !hasWm) {
      resultSection.hidden = true;
      downloadBtn.hidden = true;
      downloadAllBtn.hidden = true;
    }
  }

  // ─── Watermark width slider ───
  wmWidthSlider.addEventListener('input', () => {
    state.wmWidth = parseInt(wmWidthSlider.value, 10);
    wmWidthVal.textContent = state.wmWidth + '%';
  });

  // ─── Opacity slider ───
  opacitySlider.addEventListener('input', () => {
    state.opacity = parseInt(opacitySlider.value, 10);
    opacityVal.textContent = state.opacity + '%';
  });

  // ─── Position X ───
  posXSlider.addEventListener('input', () => {
    state.posX = parseInt(posXSlider.value, 10);
    posXVal.textContent = state.posX + '%';
  });

  // ─── Position Y ───
  posYSlider.addEventListener('input', () => {
    state.posY = parseInt(posYSlider.value, 10);
    posYVal.textContent = state.posY + '%';
  });

  // ─── Alignment toggle ───
  document.querySelectorAll('[data-align]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-align]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.align = btn.dataset.align;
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

  // ─── Apply watermark ───
  applyBtn.addEventListener('click', applyWatermark);

  async function applyWatermark() {
    if (state.images.length === 0) return;
    if (!state.wmImg) {
      toast('请先上传水印图片');
      return;
    }
    if (state.isProcessing) return;
    state.isProcessing = true;
    applyBtn.disabled = true;
    applyBtn.innerHTML = '<span class="spinner"></span>\u5904\u7406\u4e2d\u2026';

    await sleep(50);

    const wmImg = state.wmImg;
    const wmWidth = state.wmWidth;
    const alpha = state.opacity / 100;
    const align = state.align;
    const fmt = state.format;
    const posX = state.posX;
    const posY = state.posY;

    for (const item of state.images) {
      const img = item.img;
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');

      // Draw original image
      ctx.drawImage(img, 0, 0);

      // Calculate watermark dimensions
      const wmW = Math.round(img.width * (wmWidth / 100));
      const wmH = Math.round(wmImg.height * (wmW / wmImg.width));

      // Calculate position
      const margin = 20;
      const availableX = img.width - margin * 2 - wmW;
      const availableY = img.height - margin * 2 - wmH;

      let x, y;

      // X position based on alignment
      if (align === 'left') {
        x = margin;
      } else if (align === 'right') {
        x = img.width - margin - wmW;
      } else {
        x = margin + availableX * (posX / 100);
      }

      // Y position
      y = margin + availableY * (posY / 100);

      // Draw watermark
      ctx.globalAlpha = alpha;
      ctx.drawImage(wmImg, x, y, wmW, wmH);
      ctx.globalAlpha = 1;

      // Save result
      const mimeType = fmt === 'jpeg' ? 'image/jpeg' : 'image/png';
      item.result = canvas.toDataURL(mimeType, fmt === 'jpeg' ? 0.92 : undefined);
    }

    renderResults();
    resultSection.hidden = false;
    downloadBtn.hidden = false;
    if (state.images.length > 1) {
      downloadAllBtn.hidden = false;
    }

    state.isProcessing = false;
    applyBtn.disabled = false;
    applyBtn.innerHTML = '\u2728 \u5e94\u7528\u6c34\u5370';
    toast('\u2705 \u5df2\u4e3a ' + state.images.length + ' \u5f20\u56fe\u7247\u6dfb\u52a0\u6c34\u5370');
  }

  // ─── Render Results ───
  function renderResults() {
    resultTabs.innerHTML = '';
    state.images.forEach((item, i) => {
      const tab = document.createElement('button');
      tab.className = 'result-tab' + (i === state.activeResult ? ' active' : '');
      tab.textContent = item.name.length > 20 ? item.name.slice(0, 17) + '\u2026' : item.name;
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
    const ext = state.format === 'jpeg' ? 'jpg' : 'png';
    const link = document.createElement('a');
    link.download = active.name.replace(/\.[^.]+$/, '') + '_\u6c34\u5370.' + ext;
    link.href = active.result;
    link.click();
  });

  // ─── Download all as ZIP ───
  downloadAllBtn.addEventListener('click', downloadAllAsZip);

  async function downloadAllAsZip() {
    const hasResults = state.images.some(item => item.result);
    if (!hasResults) {
      toast('\u8bf7\u5148\u5e94\u7528\u6c34\u5370');
      return;
    }

    downloadAllBtn.disabled = true;
    downloadAllBtn.innerHTML = '<span class="spinner"></span>\u6253\u5305\u4e2d\u2026';

    await sleep(50);

    try {
      const JSZip = await loadJSZip();
      const zip = new JSZip();
      const ext = state.format === 'jpeg' ? 'jpg' : 'png';

      for (const item of state.images) {
        if (item.result) {
          const data = dataURLToBlob(item.result);
          const name = item.name.replace(/\.[^.]+$/, '') + '_\u6c34\u5370.' + ext;
          zip.file(name, data);
        }
      }

      const blob = await zip.generateAsync({ type: 'blob' });
      const link = document.createElement('a');
      link.download = '\u6c34\u5370\u7ed3\u679c_' + Date.now() + '.zip';
      link.href = URL.createObjectURL(blob);
      link.click();
      URL.revokeObjectURL(link.href);
      toast('\u2705 \u5df2\u6253\u5305 ' + state.images.length + ' \u5f20\u56fe\u7247');
    } catch (err) {
      toast('\u6253\u5305\u5931\u8d25: ' + err.message);
    }

    downloadAllBtn.disabled = false;
    downloadAllBtn.innerHTML = '\u2b07 \u5168\u90e8\u4e0b\u8f7d (ZIP)';
  }

  // ─── Load JSZip from CDN ───
  function loadJSZip() {
    return new Promise((resolve, reject) => {
      if (window.JSZip) return resolve(window.JSZip);
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
      script.onload = () => resolve(window.JSZip);
      script.onerror = () => reject(new Error('\u65e0\u6cd5\u52a0\u8f7d JSZip'));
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
    if (state.images.length === 0 && !state.wmImg) return;
    if (!confirm('\u786e\u5b9a\u6e05\u7a7a\u6240\u6709\uff1f')) return;
    state.images = [];
    state.wmImg = null;
    state.activeResult = 0;
    wmPreview.hidden = true;
    wmUploadZone.style.display = '';
    renderPreviews();
    updateVisibility();
    resultSection.hidden = true;
    downloadBtn.hidden = true;
    downloadAllBtn.hidden = true;
    toast('\u5df2\u6e05\u7a7a');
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
