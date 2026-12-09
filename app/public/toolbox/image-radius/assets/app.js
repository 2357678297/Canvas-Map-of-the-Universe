/* ═══════════════════════════════════
   圆角处理工具 — 主逻辑
   所有操作在浏览器本地完成
   ═══════════════════════════════════ */

(function() {
  'use strict';

  // ─── State ───
  const state = {
    images: [],           // Array<{ name, img: HTMLImageElement, result?: dataURL }>
    radius: 20,
    bgColor: '#ffffff',
    bgTransparent: true,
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
  const radiusBtn      = $('radiusBtn');
  const downloadBtn    = $('downloadBtn');
  const downloadAllBtn = $('downloadAllBtn');
  const resetBtn       = $('resetBtn');
  const resultSection  = $('resultSection');
  const resultTabs     = $('resultTabs');
  const resultView     = $('resultView');
  const resultCanvas   = $('resultCanvas');
  const radiusSlider   = $('radiusSlider');
  const radiusVal      = $('radiusVal');
  const bgColorInput   = $('bgColor');
  const qualitySlider  = $('qualitySlider');
  const qualityVal     = $('qualityVal');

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
    actionsSection.hidden = count === 0;
    radiusBtn.hidden = count === 0;
    resetBtn.hidden = count === 0;
    if (count === 0) {
      resultSection.hidden = true;
      downloadBtn.hidden = true;
      downloadAllBtn.hidden = true;
    }
  }

  // ─── Radius slider ───
  radiusSlider.addEventListener('input', () => {
    state.radius = parseInt(radiusSlider.value, 10);
    radiusVal.textContent = state.radius + 'px';
  });

  // ─── BG color ───
  bgColorInput.addEventListener('input', () => {
    state.bgColor = bgColorInput.value;
    state.bgTransparent = false;
    document.querySelectorAll('[data-bg]').forEach(b => b.classList.remove('active'));
  });

  document.querySelectorAll('[data-bg]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-bg]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      if (btn.dataset.bg === 'transparent') {
        state.bgTransparent = true;
      }
    });
  });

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

  // ─── Apply radius ───
  radiusBtn.addEventListener('click', applyRadius);

  async function applyRadius() {
    if (state.images.length === 0) return;
    if (state.isProcessing) return;
    state.isProcessing = true;
    radiusBtn.disabled = true;
    radiusBtn.innerHTML = '<span class="spinner"></span>处理中…';

    await sleep(50);

    const radius = state.radius;
    const fmt = state.format;
    const quality = state.quality / 100;
    const bgTransparent = state.bgTransparent;
    const bgColor = state.bgColor;
    const mimeType = fmt === 'jpeg' ? 'image/jpeg' : (fmt === 'webp' ? 'image/webp' : 'image/png');

    for (const item of state.images) {
      const img = item.img;
      const w = img.width;
      const h = img.height;

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');

      // Draw rounded rect clip
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(0, 0, w, h, radius);
      } else {
        // Fallback for browsers without roundRect support
        const r = Math.min(radius, w / 2, h / 2);
        ctx.moveTo(r, 0);
        ctx.lineTo(w - r, 0);
        ctx.quadraticCurveTo(w, 0, w, r);
        ctx.lineTo(w, h - r);
        ctx.quadraticCurveTo(w, h, w - r, h);
        ctx.lineTo(r, h);
        ctx.quadraticCurveTo(0, h, 0, h - r);
        ctx.lineTo(0, r);
        ctx.quadraticCurveTo(0, 0, r, 0);
        ctx.closePath();
      }
      ctx.clip();

      // If JPEG, fill background first
      if (fmt === 'jpeg' || !bgTransparent) {
        ctx.fillStyle = bgTransparent ? '#ffffff' : bgColor;
        ctx.fillRect(0, 0, w, h);
      }

      // Draw image
      ctx.drawImage(img, 0, 0);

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
    radiusBtn.disabled = false;
    radiusBtn.innerHTML = '🔘 应用圆角';
    toast('✅ 已为 ' + state.images.length + ' 张图片添加圆角');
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
    link.download = active.name.replace(/\.[^.]+$/, '') + '_圆角.' + ext;
    link.href = active.result;
    link.click();
  });

  // ─── Download all as ZIP ───
  downloadAllBtn.addEventListener('click', downloadAllAsZip);

  async function downloadAllAsZip() {
    const hasResults = state.images.some(item => item.result);
    if (!hasResults) {
      toast('请先应用圆角');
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
          const name = item.name.replace(/\.[^.]+$/, '') + '_圆角.' + ext;
          zip.file(name, data);
        }
      }

      const blob = await zip.generateAsync({ type: 'blob' });
      const link = document.createElement('a');
      link.download = '圆角结果_' + Date.now() + '.zip';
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
