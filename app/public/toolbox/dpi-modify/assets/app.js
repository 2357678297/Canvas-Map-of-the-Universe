/* ═══════════════════════════════════
   DPI 修改工具 — 主逻辑
   无损修改 JPEG / PNG 的 DPI 元数据
   ═══════════════════════════════════ */

(function() {
  'use strict';

  // ─── State ───
  const state = {
    files: [],        // Array<{ name, data: ArrayBuffer, type, origDpi, width, height, result: ArrayBuffer }>
    targetDpi: 300,
    isProcessing: false,
    activeResult: 0,
  };

  // ─── DOM refs ───
  const $ = id => document.getElementById(id);
  const uploadZone       = $('uploadZone');
  const fileInput        = $('fileInput');
  const previewSection   = $('previewSection');
  const previewList      = $('previewList');
  const imageCount       = $('imageCount');
  const addMoreBtn       = $('addMoreBtn');
  const optionsSection   = $('optionsSection');
  const actionsSection   = $('actionsSection');
  const dpiInput         = $('dpiInput');
  const applyBtn         = $('applyBtn');
  const downloadBtn      = $('downloadBtn');
  const downloadAllBtn   = $('downloadAllBtn');
  const resetBtn         = $('resetBtn');
  const resultSection    = $('resultSection');
  const resultTabs       = $('resultTabs');
  const resultView       = $('resultView');
  const resultCanvas     = $('resultCanvas');
  const infoFormat       = $('infoFormat');
  const infoDims         = $('infoDims');
  const infoCurrentDpi   = $('infoCurrentDpi');
  const infoTargetDpi    = $('infoTargetDpi');
  const resOrigDpi       = $('resOrigDpi');
  const resNewDpi        = $('resNewDpi');

  // ═══════════════════════════════════════
  //  Binary Helpers
  // ═══════════════════════════════════════

  function readUint16BE(dv, off) {
    return (dv[off] << 8) | dv[off + 1];
  }
  function writeUint16BE(dv, off, val) {
    dv[off] = (val >> 8) & 0xFF;
    dv[off + 1] = val & 0xFF;
  }
  function readUint32BE(dv, off) {
    return ((dv[off] << 24) | (dv[off + 1] << 16) | (dv[off + 2] << 8) | dv[off + 3]) >>> 0;
  }
  function writeUint32BE(dv, off, val) {
    dv[off] = (val >>> 24) & 0xFF;
    dv[off + 1] = (val >>> 16) & 0xFF;
    dv[off + 2] = (val >>> 8) & 0xFF;
    dv[off + 3] = val & 0xFF;
  }

  // ─── CRC32 (PNG spec) ───
  const crcTable = (function() {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[i] = c;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  // ═══════════════════════════════════════
  //  Format Detection
  // ═══════════════════════════════════════

  function detectFormat(data) {
    const dv = new Uint8Array(data, 0, 4);
    if (dv[0] === 0xFF && dv[1] === 0xD8 && dv[2] === 0xFF) return 'jpeg';
    if (dv[0] === 0x89 && dv[1] === 0x50 && dv[2] === 0x4E && dv[3] === 0x47) return 'png';
    return null;
  }

  // ═══════════════════════════════════════
  //  JPEG DPI  (JFIF APP0)
  // ═══════════════════════════════════════

  function parseJpegDpi(data) {
    const dv = new Uint8Array(data);
    let pos = 2;
    while (pos + 4 <= dv.length) {
      if (dv[pos] !== 0xFF) break;
      const marker = dv[pos + 1];
      if (marker === 0xDA) break;                   // SOS — no more metadata
      if (marker === 0xD9) break;                   // EOI
      const segLen = readUint16BE(dv, pos + 2);
      if (segLen < 2) break;

      if (marker === 0xE0 && segLen >= 16) {
        const id = String.fromCharCode(dv[pos+4], dv[pos+5], dv[pos+6], dv[pos+7], dv[pos+8]);
        if (id === 'JFIF\0') {
          const units = dv[pos + 11];
          const xDen  = readUint16BE(dv, pos + 12);
          const yDen  = readUint16BE(dv, pos + 14);
          let dpi = xDen;
          if (units === 2) dpi = Math.round(xDen * 2.54);
          return { units, xDen, yDen, dpi, offset: pos, segLen };
        }
      }
      pos += 2 + segLen;
    }
    return null;
  }

  function setJpegDpi(data, dpi) {
    const orig = new Uint8Array(data);
    const density = Math.min(Math.max(Math.round(dpi), 1), 65535);
    const parsed = parseJpegDpi(orig);

    if (parsed) {
      // ── Modify existing APP0 ──
      const mod = new Uint8Array(orig);
      mod[parsed.offset + 11] = 1;               // units → dpi
      writeUint16BE(mod, parsed.offset + 12, density);
      writeUint16BE(mod, parsed.offset + 14, density);
      return mod.buffer;
    }

    // ── Insert new APP0 after SOI ──
    // FF E0  len(2)=16  "JFIF\0"(5)  ver(2)=01 02  unit(1)=1  X(2)  Y(2)  thumbW(1)  thumbH(1)
    const app0 = new Uint8Array([
      0xFF, 0xE0,
      0x00, 0x10,                       // length = 16
      0x4A, 0x46, 0x49, 0x46, 0x00,    // "JFIF\0"
      0x01, 0x02,                       // version 1.2
      0x01,                             // units = dpi
      (density >> 8) & 0xFF, density & 0xFF,
      (density >> 8) & 0xFF, density & 0xFF,
      0x00,                             // thumb width
      0x00,                             // thumb height
    ]);

    const out = new Uint8Array(2 + 18 + (orig.length - 2));
    out[0] = 0xFF; out[1] = 0xD8;
    out.set(app0, 2);
    out.set(orig.subarray(2), 20);
    return out.buffer;
  }

  // ═══════════════════════════════════════
  //  PNG DPI  (pHYs chunk)
  // ═══════════════════════════════════════

  function parsePngDpi(data) {
    const dv = new Uint8Array(data);
    if (dv.length < 8) return null;
    let pos = 8;
    while (pos + 12 <= dv.length) {
      const len  = readUint32BE(dv, pos);
      const type = String.fromCharCode(dv[pos+4], dv[pos+5], dv[pos+6], dv[pos+7]);
      if (type === 'IEND') break;
      if (type === 'pHYs' && len >= 9) {
        const ppuX  = readUint32BE(dv, pos + 8);
        const ppuY  = readUint32BE(dv, pos + 12);
        const unit  = dv[pos + 16];
        const dpi   = Math.round(ppuX * 0.0254);
        return { ppuX, ppuY, unit, dpi, offset: pos, len };
      }
      pos += 12 + len;  // len + type + data + CRC
    }
    return null;
  }

  function setPngDpi(data, dpi) {
    const orig = new Uint8Array(data);
    const ppu  = Math.round(dpi * 39.3701);   // pixels-per-metre
    const parsed = parsePngDpi(orig);

    if (parsed) {
      // ── Modify existing pHYs ──
      const mod = new Uint8Array(orig);
      writeUint32BE(mod, parsed.offset + 8,  ppu);
      writeUint32BE(mod, parsed.offset + 12, ppu);
      mod[parsed.offset + 16] = 1;            // unit → metre
      // Recalculate CRC over type(4) + data(9)
      const crcInput = mod.slice(parsed.offset + 4, parsed.offset + 4 + 4 + 9);
      writeUint32BE(mod, parsed.offset + 4 + 4 + 9, crc32(crcInput));
      return mod.buffer;
    }

    // ── Insert pHYs after IHDR ──
    let pos = 8, ihdrEnd = 8;
    while (pos + 12 <= orig.length) {
      const len  = readUint32BE(orig, pos);
      const type = String.fromCharCode(orig[pos+4], orig[pos+5], orig[pos+6], orig[pos+7]);
      if (type === 'IHDR') {
        ihdrEnd = pos + 12 + len;            // after IHDR chunk (len+type+data+CRC)
        break;
      }
      pos += 12 + len;
    }

    // Build pHYs chunk: length(4)=9, type(4)="pHYs", ppuX(4), ppuY(4), unit(1), CRC(4)
    const phys = new Uint8Array(4 + 4 + 9 + 4);
    writeUint32BE(phys, 0, 9);               // data length = 9
    phys[4] = 0x70; phys[5] = 0x48;          // 'pH'
    phys[6] = 0x59; phys[7] = 0x73;          // 'Ys'
    writeUint32BE(phys, 8,  ppu);
    writeUint32BE(phys, 12, ppu);
    phys[16] = 1;                             // unit = metre
    writeUint32BE(phys, 17, crc32(phys.slice(4, 17)));  // CRC of type+data

    const out = new Uint8Array(orig.length + phys.length);
    out.set(orig.subarray(0, ihdrEnd), 0);
    out.set(phys, ihdrEnd);
    out.set(orig.subarray(ihdrEnd), ihdrEnd + phys.length);
    return out.buffer;
  }

  // ═══════════════════════════════════════
  //  Upload
  // ═══════════════════════════════════════

  uploadZone.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', function() {
    handleFiles(this.files);
    this.value = '';
  });

  uploadZone.addEventListener('dragover', function(e) {
    e.preventDefault();
    this.classList.add('dragover');
  });
  uploadZone.addEventListener('dragleave', function() {
    this.classList.remove('dragover');
  });
  uploadZone.addEventListener('drop', function(e) {
    e.preventDefault();
    this.classList.remove('dragover');
    handleFiles(e.dataTransfer.files);
  });

  addMoreBtn.addEventListener('click', () => fileInput.click());

  function handleFiles(fileList) {
    const valid = [];
    for (const f of fileList) {
      if (f.type === 'image/jpeg' || f.type === 'image/png') valid.push(f);
    }
    if (valid.length === 0) {
      toast('仅支持 JPG / PNG 格式');
      return;
    }

    let loaded = 0;
    for (const f of valid) {
      const reader = new FileReader();
      reader.onload = function(ev) {
        const data = ev.target.result;
        const fmt = detectFormat(data);
        if (!fmt) {
          toast('无法识别的图片格式: ' + f.name);
          loaded++;
          if (loaded === valid.length) afterLoad();
          return;
        }

        // Get image dimensions via Image element
        const blob = new Blob([data], { type: f.type });
        const url  = URL.createObjectURL(blob);
        const img  = new Image();
        img.onload = function() {
          let origDpi = null;
          if (fmt === 'jpeg') {
            const p = parseJpegDpi(data);
            if (p) origDpi = p.dpi;
          } else {
            const p = parsePngDpi(data);
            if (p) origDpi = p.dpi;
          }

          state.files.push({
            name: f.name,
            data: data,
            type: fmt,
            origDpi: origDpi,
            width: img.width,
            height: img.height,
            result: null,
            _url: url,
            _img: img,
          });

          loaded++;
          if (loaded === valid.length) afterLoad();
        };
        img.src = url;
      };
      reader.readAsArrayBuffer(f);
    }
  }

  function afterLoad() {
    renderPreviews();
    updateVisibility();
    showImageInfo(0);
  }

  // ═══════════════════════════════════════
  //  UI — Previews
  // ═══════════════════════════════════════

  function renderPreviews() {
    previewList.innerHTML = '';
    state.files.forEach(function(item, i) {
      const div = document.createElement('div');
      div.className = 'preview-item';
      div.innerHTML = [
        '<img src="' + item._url + '" alt="' + item.name + '">',
        '<button class="remove-btn" data-index="' + i + '">✕</button>',
        '<span class="order-badge">' + (i + 1) + '</span>'
      ].join('');
      previewList.appendChild(div);
    });
    previewList.querySelectorAll('.remove-btn').forEach(function(btn) {
      btn.addEventListener('click', function(e) {
        e.stopPropagation();
        const idx = parseInt(this.dataset.index, 10);
        const item = state.files[idx];
        if (item._url) URL.revokeObjectURL(item._url);
        state.files.splice(idx, 1);
        if (state.activeResult >= state.files.length) {
          state.activeResult = Math.max(0, state.files.length - 1);
        }
        renderPreviews();
        updateVisibility();
        if (state.files.length > 0) showImageInfo(state.activeResult);
      });
    });
    imageCount.textContent = state.files.length;
  }

  function updateVisibility() {
    const cnt = state.files.length;
    previewSection.hidden = cnt === 0;
    optionsSection.hidden = cnt === 0;
    actionsSection.hidden = cnt === 0;
    applyBtn.hidden = cnt === 0;
    resetBtn.hidden = cnt === 0;
    if (cnt === 0) {
      resultSection.hidden = true;
      downloadBtn.hidden = true;
      downloadAllBtn.hidden = true;
    }
  }

  function showImageInfo(idx) {
    const item = state.files[idx];
    if (!item) return;
    infoFormat.textContent = item.type.toUpperCase();
    infoDims.textContent = item.width + ' × ' + item.height;
    infoCurrentDpi.textContent = item.origDpi ? item.origDpi + ' DPI' : '未检测到';
    infoTargetDpi.textContent = state.targetDpi;
  }

  // ═══════════════════════════════════════
  //  DPI Input & Presets
  // ═══════════════════════════════════════

  dpiInput.addEventListener('input', function() {
    let val = parseInt(this.value, 10);
    if (isNaN(val) || val < 1) val = 1;
    if (val > 65535) val = 65535;
    state.targetDpi = val;
    infoTargetDpi.textContent = val;
    document.querySelectorAll('[data-dpi]').forEach(function(b) {
      b.classList.toggle('active', parseInt(b.dataset.dpi, 10) === val);
    });
  });

  document.querySelectorAll('[data-dpi]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('[data-dpi]').forEach(function(b) { b.classList.remove('active'); });
      this.classList.add('active');
      const val = parseInt(this.dataset.dpi, 10);
      state.targetDpi = val;
      dpiInput.value = val;
      infoTargetDpi.textContent = val;
    });
  });

  // ═══════════════════════════════════════
  //  Apply DPI
  // ═══════════════════════════════════════

  applyBtn.addEventListener('click', applyDpi);

  async function applyDpi() {
    if (state.files.length === 0) return;
    if (state.isProcessing) return;
    state.isProcessing = true;
    applyBtn.disabled = true;
    applyBtn.innerHTML = '<span class="spinner"></span>处理中…';

    await sleep(50);

    const dpi = state.targetDpi;

    for (const item of state.files) {
      try {
        if (item.type === 'jpeg') {
          item.result = setJpegDpi(item.data, dpi);
        } else {
          item.result = setPngDpi(item.data, dpi);
        }
      } catch (err) {
        toast('处理失败: ' + item.name + ' — ' + err.message);
        item.result = null;
      }
    }

    // Show results
    state.activeResult = 0;
    renderResults();
    resultSection.hidden = false;
    downloadBtn.hidden = false;
    if (state.files.length > 1) downloadAllBtn.hidden = false;

    state.isProcessing = false;
    applyBtn.disabled = false;
    applyBtn.innerHTML = '🖼 应用 DPI';
    toast('✅ 已处理 ' + state.files.length + ' 张图片');
  }

  // ═══════════════════════════════════════
  //  Result display
  // ═══════════════════════════════════════

  function renderResults() {
    resultTabs.innerHTML = '';
    state.files.forEach(function(item, i) {
      const tab = document.createElement('button');
      tab.className = 'result-tab' + (i === state.activeResult ? ' active' : '');
      tab.textContent = item.name.length > 20 ? item.name.slice(0, 17) + '…' : item.name;
      tab.addEventListener('click', function() {
        state.activeResult = i;
        renderResults();
      });
      resultTabs.appendChild(tab);
    });

    const active = state.files[state.activeResult];
    if (!active) return;

    // Draw image on canvas
    const ctx = resultCanvas.getContext('2d');
    resultCanvas.width = active.width;
    resultCanvas.height = active.height;
    ctx.drawImage(active._img, 0, 0);
    resultCanvas.style.maxWidth = '100%';
    resultCanvas.style.height = 'auto';

    // Show DPI info
    resOrigDpi.textContent = active.origDpi ? active.origDpi + ' DPI' : '未检测到';

    if (active.result) {
      let newDpi = state.targetDpi;
      // Re-parse to confirm
      if (active.type === 'jpeg') {
        const p = parseJpegDpi(new Uint8Array(active.result));
        if (p) newDpi = p.dpi;
      } else {
        const p = parsePngDpi(new Uint8Array(active.result));
        if (p) newDpi = Math.round(p.ppuX * 0.0254);
      }
      resNewDpi.textContent = newDpi + ' DPI';
    } else {
      resNewDpi.textContent = '处理失败';
    }
  }

  // ═══════════════════════════════════════
  //  Download single
  // ═══════════════════════════════════════

  downloadBtn.addEventListener('click', function() {
    const active = state.files[state.activeResult];
    if (!active || !active.result) {
      toast('请先应用 DPI');
      return;
    }
    const mime = active.type === 'jpeg' ? 'image/jpeg' : 'image/png';
    const ext  = active.type === 'jpeg' ? 'jpg' : 'png';
    const blob = new Blob([active.result], { type: mime });
    const link = document.createElement('a');
    link.download = active.name.replace(/\.[^.]+$/, '') + '_dpi' + state.targetDpi + '.' + ext;
    link.href = URL.createObjectURL(blob);
    link.click();
    URL.revokeObjectURL(link.href);
  });

  // ═══════════════════════════════════════
  //  Download all as ZIP
  // ═══════════════════════════════════════

  downloadAllBtn.addEventListener('click', downloadAllAsZip);

  async function downloadAllAsZip() {
    const hasResults = state.files.some(function(item) { return !!item.result; });
    if (!hasResults) {
      toast('请先应用 DPI');
      return;
    }

    downloadAllBtn.disabled = true;
    downloadAllBtn.innerHTML = '<span class="spinner"></span>打包中…';

    await sleep(50);

    try {
      const JSZip = await loadJSZip();
      const zip = new JSZip();

      for (const item of state.files) {
        if (item.result) {
          const mime = item.type === 'jpeg' ? 'image/jpeg' : 'image/png';
          const ext  = item.type === 'jpeg' ? 'jpg' : 'png';
          const blob = new Blob([item.result], { type: mime });
          const name = item.name.replace(/\.[^.]+$/, '') + '_dpi' + state.targetDpi + '.' + ext;
          zip.file(name, blob);
        }
      }

      const blob = await zip.generateAsync({ type: 'blob' });
      const link = document.createElement('a');
      link.download = 'DPI修改_' + Date.now() + '.zip';
      link.href = URL.createObjectURL(blob);
      link.click();
      URL.revokeObjectURL(link.href);
      toast('✅ 已打包 ' + state.files.length + ' 张图片');
    } catch (err) {
      toast('打包失败: ' + err.message);
    }

    downloadAllBtn.disabled = false;
    downloadAllBtn.innerHTML = '⬇ 全部下载 (ZIP)';
  }

  // ═══════════════════════════════════════
  //  Utilities
  // ═══════════════════════════════════════

  function loadJSZip() {
    return new Promise(function(resolve, reject) {
      if (window.JSZip) return resolve(window.JSZip);
      var script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
      script.onload = function() { resolve(window.JSZip); };
      script.onerror = function() { reject(new Error('无法加载 JSZip')); };
      document.head.appendChild(script);
    });
  }

  function toast(msg) {
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function() {
      el.style.opacity = '0';
      el.style.transition = 'opacity .3s';
      setTimeout(function() { el.remove(); }, 300);
    }, 2000);
  }

  function sleep(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

  // ─── Init ───
  updateVisibility();

})();
