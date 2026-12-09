/* ═══════════════════════════════════
   图片压缩工具 — 主逻辑
   所有操作在浏览器本地完成
   ═══════════════════════════════════ */

(function() {
  'use strict';

  // ─── State ───
  const state = {
    images: [],           // Array<{ name, img: HTMLImageElement, result?: dataURL, originalSize: number }>
    quality: 80,
    format: 'jpeg',
    keepOriginalSize: true,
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
  const compressBtn    = $('compressBtn');
  const downloadBtn    = $('downloadBtn');
  const downloadAllBtn = $('downloadAllBtn');
  const resetBtn       = $('resetBtn');
  const resultSection  = $('resultSection');
  const resultTabs     = $('resultTabs');
  const resultView     = $('resultView');
  const resultCanvas   = $('resultCanvas');
  const sizeDisplay    = $('sizeDisplay');
  const sizeBefore     = $('sizeBefore');
  const sizeAfter      = $('sizeAfter');
  const sizeRatio      = $('sizeRatio');
  const qualitySlider  = $('qualitySlider');
  const qualityVal     = $('qualityVal');
  const keepOrigCb     = $('keepOriginalSize');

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
          state.images.push({ name: f.name, img, originalSize: f.size });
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

  // ─── Update UI visibility ───
  function updateVisibility() {
    const count = state.images.length;
    previewSection.hidden = count === 0;
    optionsSection.hidden = count === 0;
    actionsSection.hidden = count === 0;
    compressBtn.hidden = count === 0;
    resetBtn.hidden = count === 0;
    if (count === 0) {
      resultSection.hidden = true;
      downloadBtn.hidden = true;
      downloadAllBtn.hidden = true;
    }
    // Reset result state when images change
    if (count > 0) {
      // Keep result if already processed
    } else {
      resultSection.hidden = true;
      downloadBtn.hidden = true;
      downloadAllBtn.hidden = true;
    }
  }

  // ─── Quality slider ───
  qualitySlider.addEventListener('input', () => {
    state.quality = parseInt(qualitySlider.value, 10);
    qualityVal.textContent = state.quality + '%';
  });

  // ─── Format toggle ───
  document.querySelectorAll('[data-fmt]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-fmt]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.format = btn.dataset.fmt;
    });
  });

  // ─── Keep original size checkbox ───
  keepOrigCb.addEventListener('change', () => {
    state.keepOriginalSize = keepOrigCb.checked;
  });

  // ─── Format file size ───
  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  // ─── Compress ───
  compressBtn.addEventListener('click', compressImages);

  async function compressImages() {
    if (state.images.length === 0) return;
    if (state.isProcessing) return;
    state.isProcessing = true;
    compressBtn.disabled = true;
    compressBtn.innerHTML = '<span class="spinner"></span>压缩中…';

    await sleep(50);

    const quality = state.quality / 100;
    const fmt = state.format;
    const keepSize = state.keepOriginalSize;
    const mimeType = fmt === 'jpeg' ? 'image/jpeg' : (fmt === 'webp' ? 'image/webp' : 'image/png');

    for (const item of state.images) {
      const img = item.img;
      const canvas = document.createElement('canvas');

      if (keepSize) {
        canvas.width = img.width;
        canvas.height = img.height;
      } else {
        // For compress, we always keep size — compress is about quality, not dimensions
        canvas.width = img.width;
        canvas.height = img.height;
      }

      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);

      // Convert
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
    compressBtn.disabled = false;
    compressBtn.innerHTML = '🗜️ 开始压缩';
    toast('✅ 已压缩 ' + state.images.length + ' 张图片');
  }

  // ─── Render Results ───
  function renderResults() {
    // Tabs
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

    // Show active result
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

        // Show size comparison
        const compressedBytes = Math.round(active.result.length * 3 / 4); // approximate base64 to bytes
        sizeBefore.textContent = '原文件：' + formatSize(active.originalSize);
        sizeAfter.textContent = '压缩后：' + formatSize(compressedBytes);
        const ratio = ((1 - compressedBytes / active.originalSize) * 100).toFixed(1);
        sizeRatio.textContent = (ratio > 0 ? '-' : '+') + Math.abs(ratio) + '%';
        sizeRatio.style.color = ratio > 0 ? '#10b981' : '#ef4444';
      };
      img.src = active.result;
      sizeDisplay.hidden = false;
    }
  }

  // ─── Download single ───
  downloadBtn.addEventListener('click', () => {
    const active = state.images[state.activeResult];
    if (!active || !active.result) return;
    const ext = state.format === 'jpeg' ? 'jpg' : state.format;
    const link = document.createElement('a');
    link.download = active.name.replace(/\.[^.]+$/, '') + '_压缩.' + ext;
    link.href = active.result;
    link.click();
  });

  // ─── Download all as ZIP ───
  downloadAllBtn.addEventListener('click', downloadAllAsZip);

  async function downloadAllAsZip() {
    const hasResults = state.images.some(item => item.result);
    if (!hasResults) {
      toast('请先压缩图片');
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
          const name = item.name.replace(/\.[^.]+$/, '') + '_压缩.' + ext;
          zip.file(name, data);
        }
      }

      const blob = await zip.generateAsync({ type: 'blob' });
      const link = document.createElement('a');
      link.download = '压缩结果_' + Date.now() + '.zip';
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
