/* ═══════════════════════════════════
   文字水印工具 — 主逻辑
   所有操作在浏览器本地完成
   ═══════════════════════════════════ */

(function() {
  'use strict';

  // ─── State ───
  const state = {
    images: [],           // Array<{ name, img: HTMLImageElement, result?: dataURL }>
    wmText: 'watermark',
    fontSize: 48,
    fontColor: '#ffffff',
    opacity: 30,
    posX: 50,
    posY: 50,
    align: 'center',
    format: 'png',
    isProcessing: false,
    activeResult: 0,
  };

  // ─── DOM refs ───
  const $ = id => document.getElementById(id);
  const uploadZone    = $('uploadZone');
  const fileInput     = $('fileInput');
  const previewSection= $('previewSection');
  const previewList   = $('previewList');
  const imageCount    = $('imageCount');
  const addMoreBtn    = $('addMoreBtn');
  const optionsSection= $('optionsSection');
  const applyBtn      = $('applyBtn');
  const downloadBtn   = $('downloadBtn');
  const downloadAllBtn= $('downloadAllBtn');
  const resetBtn      = $('resetBtn');
  const resultSection = $('resultSection');
  const resultTabs    = $('resultTabs');
  const resultView    = $('resultView');
  const resultCanvas  = $('resultCanvas');
  const wmTextInput   = $('wmText');
  const fontSizeSlider= $('fontSize');
  const fontSizeVal   = $('fontSizeVal');
  const fontColorInput= $('fontColor');
  const opacitySlider = $('opacity');
  const opacityVal    = $('opacityVal');
  const posXSlider    = $('posX');
  const posXVal       = $('posXVal');
  const posYSlider    = $('posY');
  const posYVal       = $('posYVal');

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
    applyBtn.hidden = count === 0;
    resetBtn.hidden = count === 0;
    if (count === 0) {
      resultSection.hidden = true;
      downloadBtn.hidden = true;
      downloadAllBtn.hidden = true;
    }
  }

  // ─── Watermark text input ───
  wmTextInput.addEventListener('input', () => {
    state.wmText = wmTextInput.value || 'watermark';
  });

  // ─── Font size slider ───
  fontSizeSlider.addEventListener('input', () => {
    state.fontSize = parseInt(fontSizeSlider.value, 10);
    fontSizeVal.textContent = state.fontSize + 'px';
  });

  // ─── Font color ───
  fontColorInput.addEventListener('input', () => {
    state.fontColor = fontColorInput.value;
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
    if (state.isProcessing) return;
    state.isProcessing = true;
    applyBtn.disabled = true;
    applyBtn.innerHTML = '<span class="spinner"></span>处理中…';

    await sleep(50);

    const text = state.wmText;
    const fontSize = state.fontSize;
    const fontColor = state.fontColor;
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

      // Draw watermark text
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fontColor;
      ctx.textBaseline = 'middle';

      // Calculate font size relative to image width
      let calcSize = fontSize;
      ctx.font = 'bold ' + calcSize + 'px sans-serif';

      // Measure text and scale if needed
      let metrics = ctx.measureText(text);
      let textWidth = metrics.width;
      const maxWidth = img.width * 0.85;
      if (textWidth > maxWidth) {
        calcSize = Math.floor(calcSize * (maxWidth / textWidth));
        ctx.font = 'bold ' + calcSize + 'px sans-serif';
        metrics = ctx.measureText(text);
        textWidth = metrics.width;
      }

      // Calculate position
      const margin = 20;
      const availableX = img.width - margin * 2;
      const availableY = img.height - margin * 2;

      let x, y;

      // Y position (percentage from top)
      y = margin + (availableY - calcSize) * (posY / 100) + calcSize / 2;

      // X position based on alignment
      if (align === 'left') {
        x = margin;
      } else if (align === 'right') {
        x = img.width - margin - textWidth;
      } else {
        x = (img.width - textWidth) / 2;
      }

      // Draw
      ctx.fillText(text, x, y);

      // Save result
      const mimeType = fmt === 'jpeg' ? 'image/jpeg' : 'image/png';
      item.result = canvas.toDataURL(mimeType, fmt === 'jpeg' ? 0.92 : undefined);
    }

    // Show results
    renderResults();
    resultSection.hidden = false;
    downloadBtn.hidden = false;
    if (state.images.length > 1) {
      downloadAllBtn.hidden = false;
    }

    state.isProcessing = false;
    applyBtn.disabled = false;
    applyBtn.innerHTML = '✨ 应用水印';
    toast('✅ 已为 ' + state.images.length + ' 张图片添加水印');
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
    link.download = active.name.replace(/\.[^.]+$/, '') + '_水印.' + ext;
    link.href = active.result;
    link.click();
  });

  // ─── Download all as ZIP ───
  downloadAllBtn.addEventListener('click', downloadAllAsZip);

  async function downloadAllAsZip() {
    const hasResults = state.images.some(item => item.result);
    if (!hasResults) {
      toast('请先应用水印');
      return;
    }

    downloadAllBtn.disabled = true;
    downloadAllBtn.innerHTML = '<span class="spinner"></span>打包中…';

    await sleep(50);

    // Load JSZip dynamically
    try {
      const JSZip = await loadJSZip();
      const zip = new JSZip();
      const ext = state.format === 'jpeg' ? 'jpg' : 'png';

      for (const item of state.images) {
        if (item.result) {
          const data = dataURLToBlob(item.result);
          const name = item.name.replace(/\.[^.]+$/, '') + '_水印.' + ext;
          zip.file(name, data);
        }
      }

      const blob = await zip.generateAsync({ type: 'blob' });
      const link = document.createElement('a');
      link.download = '水印结果_' + Date.now() + '.zip';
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
