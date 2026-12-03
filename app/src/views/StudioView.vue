<template>
  <div class="studio-page" style="min-height:100vh;height:auto;padding-top:88px;background:linear-gradient(rgba(0,0,0,.4),rgba(0,0,0,.4)),url(/hero-bg.png) center/cover no-repeat;background-attachment:fixed">
    <div class="studio-topbar">
      <div class="floating-pills" :class="{ open: menuOpen }">
        <button class="menu-open-button" @click="menuOpen ? (activeTab = 'generate', menuOpen = false) : menuOpen = true">
          <span class="lines line-1"></span>
          <span class="lines line-2"></span>
          <span class="lines line-3"></span>
        </button>
        <div class="fp-menu-items">
          <button v-for="tab in visibleTabs" :key="tab.id" class="menu-item" :class="[tab.id, { active: activeTab === tab.id }]"
            @click="activeTab = tab.id; menuOpen = false">
            <span class="menu-icon" v-html="tab.icon"></span>
            <span class="menu-label">{{ tab.label }}</span>
          </button>
          <div class="fp-user-section">
            <div class="fp-credits-row">✦ {{ user?.credits ?? 0 }} 积分</div>
            <button class="fp-logout" @click="logout">退出登录</button>
          </div>
        </div>
      </div>
    </div>


    <div class="studio-body" v-if="activeTab === 'generate'">
      <div class="studio-config">
        <div class="studio-config-scroll">
          <!-- 生成模式 -->
          <div class="config-section">
            <div class="config-label">生成模式</div>
            <div class="gen-mode-group">
              <button class="gen-mode-btn" :class="{ active: genMode === 'text-to-image' }" @click="genMode = 'text-to-image'; clearReferenceImages()">
                <span class="mode-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18M8 8l-5 5 5 5M16 8l5 5-5 5"/></svg></span>
                <span>文生图</span>
              </button>
              <button class="gen-mode-btn" :class="{ active: genMode === 'image-to-image' }" @click="genMode = 'image-to-image'">
                <span class="mode-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0zM9 12h6M12 9v6"/></svg></span>
                <span>图生图</span>
              </button>
            </div>
          </div>
          <div class="config-section">
            <CustomSelect v-model="form.category" :options="categoryOptions" placeholder="选择商品类型" />
          </div>
          <div class="config-section" style="margin-top:12px">
            <div class="inline-pills">
                <div class="pill-wrap">
                  <button class="pill-btn" @click="activePill = activePill === 'lang' ? null : 'lang'">
                    <span class="pill-label">{{ langLabel }}</span>
                  </button>
                  <div v-if="activePill === 'lang'" class="pill-dropdown">
                    <button v-for="o in langOptions" :key="o.value" class="pill-option" :class="{ selected: form.language === o.value }" @click="form.language = o.value; activePill = null">{{ o.label }}</button>
                  </div>
                </div>
                <div class="pill-wrap">
                  <button class="pill-btn" @click="activePill = activePill === 'type' ? null : 'type'">
                    <span class="pill-label">{{ typeLabel }}</span>
                  </button>
                  <div v-if="activePill === 'type'" class="pill-dropdown">
                    <button v-for="o in imageTypeOptions" :key="o.value" class="pill-option" :class="{ selected: form.imageType === o.value }" @click="form.imageType = o.value; activePill = null">{{ o.label }}</button>
                  </div>
                </div>
                <div class="pill-wrap">
                  <button class="pill-btn" @click="activePill = activePill === 'count' ? null : 'count'">
                    <span class="pill-label">{{ form.imageCount }} 张</span>
                  </button>
                  <div v-if="activePill === 'count'" class="pill-dropdown pill-dropdown--count">
                    <div class="pill-count-stepper">
                      <button class="step-btn" @click="form.imageCount = Math.max(1, form.imageCount - 1)" :disabled="form.imageCount <= 1">−</button>
                      <span class="count-val">{{ form.imageCount }}</span>
                      <button class="step-btn" @click="form.imageCount = Math.min(14, form.imageCount + 1)" :disabled="form.imageCount >= 14">+</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          <div class="capsule-layout">
          <!-- 竖向胶囊切换：提示词 / 模块化卖点 -->
          <div class="capsule-toggle-container">
            <div class="capsule-toggle">
              <button class="capsule-btn" :class="{ active: inputMode === 'modules' }" @click="switchMode('modules')">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                <span>模块化卖点</span>
              </button>
              <button class="capsule-btn" :class="{ active: inputMode === 'prompt' }" @click="switchMode('prompt')">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                <span>提示词</span>
              </button>
            </div>
          </div>
          <div class="capsule-content">
          <div v-if="inputMode === 'modules'" class="config-section">
            <div class="config-label">已选 <strong style="color:var(--accent)">{{ sellPointSelectedCount }}</strong> / {{ form.imageCount }} 个模块</div>
            <div class="sell-point-grid">
              <label class="sell-card" :class="{ active: sellPointModules.hero.selected }">
                <input type="checkbox" @click="toggleSellPointModule('hero')" :checked="sellPointModules.hero.selected" />
                <span class="sell-emoji" v-html="sellIcons['hero']"></span>
                <span class="sell-label">主视觉图</span>
              </label>
              <label class="sell-card" :class="{ active: sellPointModules.core.selected }">
                <input type="checkbox" @click="toggleSellPointModule('core')" :checked="sellPointModules.core.selected" />
                <span class="sell-emoji" v-html="sellIcons['core']"></span>
                <span class="sell-label">核心卖点图</span>
              </label>
              <label class="sell-card" :class="{ active: sellPointModules.usage.selected }">
                <input type="checkbox" @click="toggleSellPointModule('usage')" :checked="sellPointModules.usage.selected" />
                <span class="sell-emoji" v-html="sellIcons['usage']"></span>
                <span class="sell-label">使用说明图</span>
              </label>
              <label class="sell-card" :class="{ active: sellPointModules.scene.selected }">
                <input type="checkbox" @click="toggleSellPointModule('scene')" :checked="sellPointModules.scene.selected" />
                <span class="sell-emoji" v-html="sellIcons['scene']"></span>
                <span class="sell-label">场景氛围图</span>
              </label>
              <label class="sell-card" :class="{ active: sellPointModules.detail.selected }">
                <input type="checkbox" @click="toggleSellPointModule('detail')" :checked="sellPointModules.detail.selected" />
                <span class="sell-emoji" v-html="sellIcons['detail']"></span>
                <span class="sell-label">商品细节图</span>
              </label>
              <label class="sell-card" :class="{ active: sellPointModules.accessory.selected }">
                <input type="checkbox" @click="toggleSellPointModule('accessory')" :checked="sellPointModules.accessory.selected" />
                <span class="sell-emoji" v-html="sellIcons['accessory']"></span>
                <span class="sell-label">配件赠品图</span>
              </label>
              <label class="sell-card" :class="{ active: sellPointModules.specs.selected }">
                <input type="checkbox" @click="toggleSellPointModule('specs')" :checked="sellPointModules.specs.selected" />
                <span class="sell-emoji" v-html="sellIcons['specs']"></span>
                <span class="sell-label">详情参数表图</span>
              </label>
              <label class="sell-card" :class="{ active: sellPointModules.aftermarket.selected }">
                <input type="checkbox" @click="toggleSellPointModule('aftermarket')" :checked="sellPointModules.aftermarket.selected" />
                <span class="sell-emoji" v-html="sellIcons['aftermarket']"></span>
                <span class="sell-label">售后保障图</span>
              </label>
              <label class="sell-card" :class="{ active: sellPointModules.advice.selected }">
                <input type="checkbox" @click="toggleSellPointModule('advice')" :checked="sellPointModules.advice.selected" />
                <span class="sell-emoji" v-html="sellIcons['advice']"></span>
                <span class="sell-label">贴心建议图</span>
              </label>
            </div>

            <div v-if="sellPointSelectedCount > 0" class="sell-order-list">
              <div v-for="(m, i) in sellOrder" :key="m.key" class="sell-order-item">
                <span class="sell-order-num">{{ i + 1 }}</span>
                <span class="sell-order-label">{{ m.label }}</span>
                <span class="sell-order-stepper">
                  <button class="sell-order-minus" @click.stop="decrCount(m.key)" :disabled="moduleCount(m.key) <= 1" aria-label="减少数量">-</button>
                  <span class="sell-order-count" :class="{ 'count-pop': sellState.animKey === m.key }">{{ moduleCount(m.key) }}</span>
                  <button class="sell-order-plus" @click.stop="incrCount(m.key)" :disabled="moduleCount(m.key) >= form.imageCount" aria-label="增加数量">+</button>
                </span>
              </div>
            </div>
          </div>
          <div v-if="inputMode === 'prompt'" class="config-section">
            <div class="config-label">提示词</div>
            <textarea v-model="form.prompt" class="form-textarea" rows="6" placeholder="描述您想要生成的产品图片..."></textarea>
            <div v-if="form.platform && currentStyleGuide && !showStyleHint" class="style-hint" @click="showStyleHint = true">
              <span class="style-hint-icon">💡</span>
              <span class="style-hint-text">{{ currentStyleGuide.substring(0, 60) }}…</span>
              <span class="style-hint-btn">查看</span>
            </div>
            <div v-if="showStyleHint && currentStyleGuide" class="style-hint style-hint--expanded">
              <div class="style-hint-header">
                <span class="style-hint-icon">💡</span>
                <span>推荐风格</span>
                <button class="style-hint-close" @click="showStyleHint = false">✕</button>
              </div>
              <p class="style-hint-body">{{ currentStyleGuide }}</p>
              <button class="style-hint-apply" @click="applyStyleGuide">建议优化</button>
            </div>
          </div>
          </div>
          </div>

          <div class="config-section">
            <div class="resolution-row">
              <CustomSelect v-model="form.ratio" :options="ratioOptions" placeholder="比例" class="ratio-select" />
              <div class="res-btns">
                <button v-for="res in resPresets" :key="res.value"
                  class="res-btn" :class="{ active: form.resolution === res.value }"
                  @click="form.resolution = res.value" :aria-label="res.label">
                  {{ res.label }}
                </button>
              </div>
            </div>
          </div>
          <div v-if="genMode === 'image-to-image'" class="config-section">
            <div class="config-label">产品图</div>
            <div class="upload-zone" @click="$refs.fileInput.click()" @drop.prevent="handleDrop" @dragover.prevent>
              <div class="upload-zone-inner">
                <svg class="upload-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span>上传产品白底图</span>
              </div>
              <p class="hint">支持 JPG/PNG，最大 10MB — 点击或拖拽放入</p>
            </div>
            <input ref="fileInput" type="file" accept="image/*" multiple style="display:none" @change="handleFiles" />
            <div v-if="form.referenceImages.length" class="preview-grid">
              <div v-for="(img, i) in form.referenceImages" :key="i" class="preview-item">
                <img :src="img.url" :alt="img.name" />
                <button class="remove-btn" @click="removeImage(i)">✕</button>
              </div>
            </div>
          </div>
          <button class="btn-generate" :disabled="generating" @click="generate">
            <span v-if="generating" class="spinner" style="width:20px;height:20px;border-width:2px"></span>
            <span v-else>✓</span>
            {{ generating ? '生成中...' : '开始生成' }}
          </button>
        </div>
      </div>
      <div class="studio-canvas">
        <div v-if="!results.length && !generating" class="canvas-empty">
          <div class="canvas-empty-icon">✦</div>
          <p>配置参数后点击生成</p>
        </div>
        <div v-if="results.length || generating" class="result-grid">
          <!-- 4 宫格行 -->
          <div v-for="(row, ri) in gridRows" :key="ri" class="result-row" :class="{ 'row-has-task': row[0] && row[0]._isTask }">
            <!-- 任务行 -->
            <template v-if="row[0] && row[0]._isTask">
              <div class="result-item task-card-item" style="position:relative;overflow:visible">
                <button class="task-card-delete" @click="removeGroup(row[0]._gi)" title="删除整组">✕</button>
                <div v-if="row[0].task._pending" class="task-card" style="display:flex;align-items:center;justify-content:center;min-height:180px;flex-direction:column;gap:12px;flex:1">
                  <div class="spinner" style="width:28px;height:28px;border-width:2px"></div>
                  <span class="task-status-text">任务生成中...</span>
                </div>
                <div v-else class="task-card">
                  <div class="task-card-header">
                    <span class="task-badge">{{ row[0].task.taskMode }}</span>
                    <span class="task-platform">{{ row[0].task.platform }}</span>
                  </div>
                  <div class="task-card-meta">
                    <span class="meta-item"><span class="meta-lbl">分辨率</span><span class="meta-val">{{ row[0].task.resolution }}</span></span>
                    <span class="meta-item"><span class="meta-lbl">比例</span><span class="meta-val">{{ row[0].task.ratio }}</span></span>
                    <span class="meta-item"><span class="meta-lbl">数量</span><span class="meta-val">{{ row[0].task.count }}张</span></span>
                    <span class="meta-item"><span class="meta-lbl">类型</span><span class="meta-val">{{ row[0].task.imageType === 'main' ? '主图' : row[0].task.imageType === 'detail' ? '详情页' : 'SKU图' }}</span></span>
                    <span class="meta-item" v-if="row[0].task.category"><span class="meta-lbl">商品</span><span class="meta-val">{{ row[0].task.category }}</span></span>
                    <span class="meta-item"><span class="meta-lbl">模式</span><span class="meta-val">{{ row[0].task.hasRef ? '图生图' : '文生图' }}</span></span>
                  </div>
                  <div class="task-card-prompt" v-if="row[0].task.prompt">
                    <span class="meta-lbl">提示词</span>
                    <span class="prompt-text">{{ row[0].task.prompt }}</span>
                  </div>
                  <div v-else-if="row[0].task.modules?.length" class="task-modules">
                    <span class="meta-lbl">模块</span>
                    <span class="modules-text">{{ row[0].task.modules.map(m => m.label || m).join(' · ') }}</span>
                  </div>
                  <div v-if="row[0].task._refThumbs?.length" class="task-ref-stack">
                    <div v-for="(thumb, ti) in row[0].task._refThumbs.slice(0, 3)" :key="ti" class="ref-thumb" :style="{ backgroundImage: 'url(' + thumb + ')' }"></div>
                    <span v-if="row[0].task._refThumbs.length > 3" class="ref-more">+{{ row[0].task._refThumbs.length - 3 }}</span>
                  </div>
                  <div v-if="row[0].task.failure" class="task-card-failure" style="margin-top:10px;padding:10px 12px;border-radius:10px;background:rgba(248,113,113,.1);border:1px solid rgba(248,113,113,.25)">
                    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">
                      <strong style="color:#fecaca;font-size:12px">失败原因</strong>
                      <span class="task-status-text" style="color:#fecaca;font-size:12px">{{ row[0].task.failure.message }}</span>
                    </div>
                    <div v-if="row[0].task.failureAdvice" style="margin-top:8px;font-size:12px;color:#fde68a;line-height:1.5">
                      <div>{{ row[0].task.failureAdvice.suggestion }}</div>
                      <div v-if="row[0].task.failureAdvice.recommended" style="margin-top:4px;color:#e0f2fe">
                        推荐模型：{{ row[0].task.failureAdvice.recommended.label || row[0].task.failureAdvice.recommended.id }}
                      </div>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">
                      <button class="result-btn" @click="loadFailureAdvice(row[0]._gi)" :disabled="row[0].task.failureLoading">{{ row[0].task.failureLoading ? '查询中...' : '查看建议' }}</button>
                      <button class="result-btn" @click="applyFailureRecommendation(row[0]._gi)" :disabled="!row[0].task.failureAdvice?.recommendedModelId">{{ row[0].task.failureAdvice?.recommendedModelId ? '切换推荐模型' : '暂无推荐模型' }}</button>
                      <button class="result-btn" style="background:rgba(239,68,68,.15)" @click="stopAndRefund(row[0]._gi)" :disabled="row[0].task.refundLoading || row[0].task.refunded || row[0].task.failureAdvice?.alreadyRefunded">
                        {{ row[0].task.refundLoading ? '退款中...' : (row[0].task.refunded || row[0].task.failureAdvice?.alreadyRefunded ? '已退款' : '停止并退款') }}
                      </button>
                    </div>
                  </div>
                  <div class="task-card-actions">
                    <button class="result-btn" @click="editTask(row[0]._gi)">编辑</button>
                    <button class="result-btn btn-start-wave" @click="startWave(row[0]._gi)" :disabled="results[row[0]._gi]?._sending">{{
                      results[row[0]._gi]?._sending ? '发送中...' :
                      results[row[0]._gi]?._interrupted ? '重新生成' :
                      results[row[0]._gi]?.images?.length ? '继续生成' : '开始浪！'
                    }}</button>
                  </div>
                </div>
              </div>
              <template v-for="(cell, ci) in row.slice(1)" :key="'c-' + ri + '-' + ci">
                <div v-if="cell && cell._error" class="result-item" style="display:flex;align-items:center;justify-content:center;background:rgba(255,80,80,.1);border:1px solid rgba(255,80,80,.3);border-radius:8px;padding:12px;min-height:120px"><span style="color:#ff6b6b;font-size:12px;text-align:center;line-height:1.5">{{ cell._error }}</span></div>
                <div v-else-if="cell && cell.url" class="result-item"><div class="result-image-wrap"><img :src="cell.url" :alt="'r-' + ri + '-c-' + ci" /><span class="img-index-badge">{{ (cell._imgIdx ?? 0) + 1 }}</span><span v-if="row[0]._gi !== undefined" class="img-group-tag">#{{ row[0]._gi + 1 }}</span><div class="result-actions"><button class="result-btn" @click="download(cell)">下载</button><button class="result-btn" @click="removeGridImage(ri, ci + 1)">删除</button><button class="result-btn" @click="retry(ri, ci + 1)" :disabled="cell.retrying">{{ cell.retrying ? '...' : '重试' }}</button></div></div></div>
                <div v-else-if="!cell && waveAnim[row[0]._uid]?.active && ci < (row[0]._expectedCount || 1) && !row.slice(1).slice(0, ci).some(c => c && c.url)" class="result-item result-item-empty" style="padding:0;overflow:hidden;position:relative"><div class="wa-overlay"><div class="wa-dots"></div><div class="wa-sweep"></div><div class="wa-circle"><span class="wa-num">{{ waveAnim[row[0]._uid]?.elapsed }}</span></div></div></div>
                <div v-else class="result-item result-item-empty"><div class="result-placeholder">◻</div></div>
              </template>
            </template>
            <!-- 纯图续行 -->
            <template v-else>
              <div v-for="(cell, ci) in row" :key="'ci-' + ri + '-' + ci">
                <div v-if="cell && cell._error" class="result-item" style="display:flex;align-items:center;justify-content:center;background:rgba(255,80,80,.1);border:1px solid rgba(255,80,80,.3);border-radius:8px;padding:12px;min-height:120px"><span style="color:#ff6b6b;font-size:12px;text-align:center;line-height:1.5">{{ cell._error }}</span></div>
                <div v-else-if="cell && cell.url" class="result-item"><div class="result-image-wrap"><img :src="cell.url" :alt="'r-' + ri + '-c-' + ci" /><span class="img-index-badge">{{ (cell._imgIdx ?? 0) + 1 }}</span><span v-if="row._gi !== undefined" class="img-group-tag">#{{ row._gi + 1 }}</span><div class="result-actions"><button class="result-btn" @click="download(cell)">下载</button><button class="result-btn" @click="removeGridImage(ri, ci)">删除</button><button class="result-btn" @click="retry(ri, ci)" :disabled="cell.retrying">{{ cell.retrying ? '...' : '重试' }}</button></div></div></div>
                <div v-else-if="!cell && waveAnim[row._uid]?.active && ci < Math.max(0, (row._expectedCount || 0) - 5)" class="result-item result-item-empty" style="padding:0;overflow:hidden;position:relative"><div class="wa-overlay"><div class="wa-dots"></div><div class="wa-sweep"></div><div class="wa-circle"><span class="wa-num">{{ waveAnim[row._uid]?.elapsed }}</span></div></div></div>
                <div v-else class="result-item result-item-empty"><div class="result-placeholder">◻</div></div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>

    <div class="studio-body" v-if="activeTab === 'history'">
      <div class="studio-config">
        <div class="studio-config-scroll">
          <div class="config-section">
            <div class="config-label">来源</div>
            <div class="source-filter">
              <button v-for="s in ['全部','工作台','AI分析','AI编辑']" :key="s" class="source-btn" :class="{ active: historyFilter.source === s }" @click="historyFilter.source = s">{{ s }}</button>
            </div>
          </div>
          <div class="config-section">
            <div class="config-label">筛选平台</div>
            <CustomSelect v-model="historyFilter.platform" :options="[{value:'',label:'全部平台'},...platformOptions]" placeholder="全部平台" />
          </div>
          <div class="config-section">
            <div class="config-label">日期范围</div>
            <input v-model="historyFilter.dateFrom" type="date" class="form-input" />
          </div>
          <div class="config-section">
            <label class="setting-toggle">
              <input type="checkbox" :checked="ls.getItem('studio-auto-save') === 'true'" @change="toggleAutoSave" />
              <span class="toggle-track"></span>
              <span style="font-size:13px">自动保存本地</span>
            </label>
            <p style="font-size:11px;color:rgba(255,255,255,.3);margin-top:4px">保存到浏览器本地，清除缓存会丢失</p>
          </div>
          <div style="margin-top:8px;display:flex;gap:8px">
            <button class="btn-generate btn-soft" @click="refreshHistory">刷新列表</button>
            <button v-if="historyList.length" class="btn-generate" style="background:rgba(255,69,0,.3);flex:0 0 auto;padding:14px 16px" @click="clearHistory">清空全部</button>
          </div>
          <div v-if="historyList.length" style="margin-top:16px">
            <p class="history-count">共 {{ historyList.length }} 条记录</p>
          </div>
        </div>
      </div>
      <div class="studio-canvas" style="display:block;overflow-y:auto">
        <div v-if="!filteredHistory.length" class="canvas-empty" style="display:flex">
          <div style="text-align:center">
            <div class="canvas-empty-icon">📋</div>
            <p style="font-size:16px;margin-bottom:8px">暂无生成历史</p>
            <p style="font-size:13px;color:rgba(255,255,255,.4);max-width:300px;margin:0 auto">开启左侧「自动保存本地」开关，下次生成成功后自动记录到这里</p>
          </div>
        </div>
        <div v-else class="history-grid">
          <div v-for="(item, i) in filteredHistory" :key="item.id" class="history-card liquid-glass" :class="{ 'history-card--disabled': item.disabled }" :style="item.disabled ? 'opacity:.5;pointer-events:none' : ''">
            <div class="history-thumb">
              <img :src="item._thumbUrl || item.imageUrl || item.images?.[0] || 'https://placehold.co/200x200/1a1a2e/7c3aed?text=Img'" :alt="item.prompt" loading="lazy" />
            </div>
            <div class="history-info">
              <div class="history-prompt">
                <span class="source-badge" :class="'source-' + item.source">{{ item.source }}</span>
                {{ item.prompt || '无描述' }}
              </div>
              <div class="history-meta">
                <span>{{ item.platform || '-' }}</span>
                <span>{{ item.resolution || '-' }}</span>
                <span>{{ item.createdAt ? new Date(item.createdAt).toLocaleDateString() : '' }}</span>
              </div>
              <button v-if="!item.disabled" class="history-del" @click.stop="removeHistoryItem(item.id)" title="删除此条">✕</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="studio-body" v-if="activeTab === 'settings'">
      <div class="studio-config">
        <div class="studio-config-scroll">
          <div class="config-section">
            <div class="config-label">默认平台</div>
            <CustomSelect v-model="settings.defaultPlatform" :options="platformOptions" placeholder="选择默认平台" />
          </div>
          <div class="config-section">
            <div class="config-label">默认分辨率</div>
            <CustomSelect v-model="settings.defaultResolution" :options="resolutionOptions" placeholder="选择默认分辨率" />
          </div>
          <div class="config-section">
            <div class="config-label">默认语言</div>
            <CustomSelect v-model="settings.defaultLang" :options="langOptions" placeholder="选择默认语言" />
          </div>
          <div class="config-section">
            <div class="config-label">偏好设置</div>
            <label class="setting-toggle">
              <input type="checkbox" v-model="settings.autoDownload" />
              <span class="toggle-track"></span>
              <span>生成后自动下载</span>
            </label>
            <label class="setting-toggle">
              <input type="checkbox" v-model="settings.hdPreview" />
              <span class="toggle-track"></span>
              <span>高清预览</span>
            </label>
            <label class="setting-toggle">
              <input type="checkbox" :checked="ls.getItem('studio-auto-save') === 'true'" @change="toggleAutoSave" />
              <span class="toggle-track"></span>
              <span>本地自动保存</span>
            </label>
          </div>
          <div class="config-section">
            <div class="config-label">界面</div>
            <label class="setting-toggle">
              <input type="checkbox" v-model="settings.compactMode" />
              <span class="toggle-track"></span>
              <span>紧凑模式</span>
            </label>
          </div>
          <button class="btn-generate settings-save-btn" @click="saveSettings">保存设置</button>
        </div>
      </div>
      <div class="studio-canvas">
        <div class="canvas-empty" style="display:flex">
          <div style="text-align:center">
            <div class="canvas-empty-icon">⚙</div>
            <p>个性化设置</p>
            <p class="settings-status">设置自动保存在本地</p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
<script setup>
defineOptions({ name: 'StudioView' })
import { ref, computed, reactive, watch, onMounted, onActivated, onUnmounted } from 'vue'
import { useApi } from '../composables/useApi'
import { useRoute } from 'vue-router'
import CustomSelect from '../components/CustomSelect.vue'
import { PLATFORM_RULES, DEFAULT_STYLE_GUIDES } from '../data/platform-rules.js'
import { compressImage } from '../utils/compress-image'

const { api, user } = useApi()
const generating = ref(false)
const waveAnim = reactive({})
let _uidCounter = 0
const genMode = ref('image-to-image')
const tick = ref(0)
setInterval(() => { tick.value++ }, 1000)

// 响应式视口宽度，用于 gridRows 计算列数
const viewportWidth = ref(window.innerWidth)
function onResize() { viewportWidth.value = window.innerWidth }
onMounted(() => window.addEventListener('resize', onResize))
onUnmounted(() => window.removeEventListener('resize', onResize))

// Load persisted results from localStorage
const STORAGE_KEY = 'studio-results'
function loadResults() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved) {
      const data = JSON.parse(saved)
      if (Array.isArray(data) && data.length > 0 && Array.isArray(data[0])) {
        const migrated = data.map(row => {
          const task = row[0] && !row[0].url ? row[0] : null
          const images = []
          for (let i = 1; i < row.length; i++) {
            if (row[i] && row[i].url) images.push({ url: row[i].url })
          }
          return { task, images, _sending: false, _uid: _uidCounter++ }
        }).filter(g => g.task)
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated))
        return migrated
      }
      if (Array.isArray(data) && data.length > 0 && typeof data[0] === 'object' && 'task' in data[0]) {
        // 确保旧数据有 _uid
        for (const g of data) {
          if (g._uid === undefined) g._uid = _uidCounter++
          // 刷新前正在跑的 API 已失效，标记中断
          if (g._sending) { g._sending = false; g._interrupted = true; stopWaveAnim(g._uid) }
          if (g.task?._pending) { g.task._pending = false; g._interrupted = true; stopWaveAnim(g._uid) }
          // 恢复的任务如果还没取到结果也标记中断
          if (g._recovered && !g.images?.length) { g._interrupted = true; stopWaveAnim(g._uid) }
        }
        return data
      }
    }
  } catch (e) { /* ignore */ }
  return []
}
const results = ref(loadResults())

// Auto-save results to localStorage on every change
watch(results, (val) => {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(val)) } catch (e) { /* ignore */ }
}, { deep: true })

// ─── 刷新后恢复提交过但未取回结果的任务 ───
const PENDING_KEY = 'pending_gen_tasks'
async function recoverPendingTasks() {
  const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]')
  if (!pending.length) return
  const remaining = []
  for (const p of pending) {
    try {
      const res = await api.request('GET', '/api/generate/result/' + p.taskId)
      const dataArr = res?.data || []
      if (dataArr.length > 0) {
        // 找到结果，恢复到对应 group
        let group = results.value[p.gi]
        if (!group) {
          // group 不存在则新建一个占位
          results.value[p.gi] = { task: { prompt: p.prompt }, images: [], _sending: false, _uid: _uidCounter++, _recovered: true }
          group = results.value[p.gi]
        }
        for (const item of dataArr) {
          const imgUrl = item?.url || (typeof item === 'string' ? item : null)
          if (imgUrl && !group.images.some(i => i.url === imgUrl)) {
            group.images.push({ url: imgUrl })
          }
        }
        if (group.images.length > 0) {
          group._interrupted = false
          // 自动保存历史
          const autoSave = localStorage.getItem('studio-auto-save') === 'true'
          if (autoSave) {
            const history = JSON.parse(localStorage.getItem('studio-history') || '[]')
            const entryId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
            const imageUrls = group.images.map(i => i.url)
            // 异步存入 IndexedDB
            ;(async () => {
              try {
                const { storeImage, fetchAndCompress } = await import('../utils/image-store.js')
                const dbKeys = []
                for (const url of imageUrls) {
                  const key = entryId + '_' + dbKeys.length
                  try { const blob = await fetchAndCompress(url); await storeImage(key, blob); dbKeys.push(key) } catch {}
                }
                const current = JSON.parse(localStorage.getItem('studio-history') || '[]')
                const idx = current.findIndex(h => h.id === entryId)
                if (idx !== -1) { current[idx].dbKeys = dbKeys; localStorage.setItem('studio-history', JSON.stringify(current)) }
              } catch {}
            })()
            history.unshift({
              id: entryId,
              source: '工作台',
              prompt: p.prompt || '',
              imageUrl: imageUrls[0] || '',
              images: imageUrls,
              dbKeys: [],
              createdAt: new Date().toISOString(),
            })
            localStorage.setItem('studio-history', JSON.stringify(history.slice(0, 200)))
          }
        }
        continue // 跳过 remaining
      }
    } catch {}
    remaining.push(p) // 还没结果，保留
  }
  localStorage.setItem(PENDING_KEY, JSON.stringify(remaining))
  if (remaining.length) {
    // 还有未完成的，3 秒后重试
    setTimeout(recoverPendingTasks, 3000)
  }
}



const tabs = [
  { id: 'generate', label: '生成', icon: '✦' },
  { id: 'history', label: '历史', icon: '📋' },
  { id: 'settings', label: '设置', icon: '⚙' },
]
const activeTab = ref('generate')
const menuOpen = ref(false)

const visibleTabs = computed(() => {
  if (window.innerWidth < 768) return tabs.filter(t => t.id !== 'history')
  return tabs
})

const logout = () => {
  localStorage.removeItem('accessToken')
  localStorage.removeItem('refreshToken')
  window.location.reload()
}

const platformSpec = computed(() => {
  return form.value.platform ? PLATFORM_RULES[form.value.platform] : null
})

const maxImageCount = computed(() => {
  const spec = platformSpec.value
  return spec ? spec.mainImage.count : 5
})

const imageTypeOptions = computed(() => {
  const spec = platformSpec.value
  return [
    { value: 'main', label: spec ? '主图（' + spec.mainImage.count + '张）' : '主图' },
    { value: 'detail', label: '详情页' },
    { value: 'sku', label: 'SKU 图' },
  ]
})

const form = ref({
  platform: 'taobao', category: '', language: 'zh-CN', prompt: '',
  imageType: 'main', resolution: '1024x1024', imageCount: 5, referenceImages: [],
  model: '',
})

// 平台风格提示
const platformStyles = ref({})
const showStyleHint = ref(false)
const currentStyleGuide = computed(() => {
  const p = form.value.platform
  if (!p) return ''
  return platformStyles.value[p] || DEFAULT_STYLE_GUIDES[p] || ''
})
const applyStyleGuide = () => {
  const guide = currentStyleGuide.value
  if (!guide) return
  if (form.value.prompt.trim()) {
    form.value.prompt += '\n\n[风格要求] ' + guide
  } else {
    form.value.prompt = '[风格要求] ' + guide
  }
  showStyleHint.value = false
}

async function loadRecommendedGenerateModel() {
  if (form.value.model) return
  try {
    const r = await api.request('GET', '/api/models/recommend?role=generate')
    const recommended = r.recommendedModelId || r.recommended?.id || ''
    if (recommended) {
      form.value.model = recommended
      return
    }
  } catch {}
  try {
    const r = await api.request('GET', '/api/models/available')
    const first = (r.models || []).find(m => (m.role || 'generate') === 'generate' && m.available !== false)
    if (first?.id) form.value.model = first.id
  } catch {}
}



// 模块化卖点状态
const sellOrder = computed(() => {
  const order = ["hero","core","usage","scene","detail","accessory","specs","aftermarket","advice"];
  return order.filter(k => sellPointModules[k].selected).map(k => ({ key: k, label: sellPointModules[k].label }));
});
const sellState = reactive({ counts: {}, animKey: "" });
const moduleCount = (key) => {
  const sel = sellOrder.value;
  if (sel.length === 0) return 0;
  const idx = sel.findIndex(m => m.key === key);
  if (idx === -1) return 0;
  const c = sellState.counts[key];
  if (c != null) return c;
  const othersMin = sel.length - 1;
  return idx === 0 ? form.value.imageCount - othersMin : 1;
};
const totalModuleCount = computed(() => sellOrder.value.reduce((sum, m) => sum + (sellState.counts[m.key] || 1), 0));
const trimExcessCounts = () => {
  const sel = sellOrder.value, max = form.value.imageCount;
  let counts = sel.map(m => sellState.counts[m.key] || 1);
  let total = counts.reduce((a, b) => a + b, 0);
  if (total <= max) return false;
  let trimmed = false;
  for (let i = sel.length - 1; i >= 0 && total > max; i--) {
    const avail = counts[i] - 1;
    if (avail <= 0) continue;
    const deduct = Math.min(avail, total - max);
    counts[i] -= deduct;
    sellState.counts[sel[i].key] = counts[i];
    total -= deduct;
    trimmed = true;
  }
  return trimmed;
};
const incrCount = (key) => {
  const cur = moduleCount(key);
  if (cur >= form.value.imageCount) { return; }
  sellState.counts[key] = cur + 1;
  const trimmed = trimExcessCounts();
  if (trimmed) {}
  sellState.animKey = key;
  setTimeout(() => { sellState.animKey = ""; }, 400);
};
const decrCount = (key) => {
  const cur = moduleCount(key);
  if (cur <= 1) return;
  sellState.counts[key] = cur - 1;
  sellState.animKey = key;
  setTimeout(() => { sellState.animKey = ""; }, 400);
};
const sellIcons = {
  hero: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5-5 5 5M12 5v9"/></svg>',
  core: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l1.5 4.5L18 8l-4.5 1.5L12 14l-1.5-4.5L6 8l4.5-1.5z"/></svg>',
  usage: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>',
  scene: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h18M9 21V9M3 3h18v18H3z"/></svg>',
  detail: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h20M12 2v20m-6-2l6 6 6-6M6 6l6-6 6 6"/></svg>',
  accessory: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7M4 7l4-4h8l4 4"/></svg>',
  specs: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>',
  aftermarket: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  advice: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM12 16v.01M12 8v4"/></svg>',
}
const sellPointModules = reactive({
  hero:     { id: 'hero',     label: '主视觉图',   selected: false },
  core:     { id: 'core',     label: '核心卖点图',  selected: false },
  usage:    { id: 'usage',    label: '使用说明图',  selected: false },
  scene:    { id: 'scene',    label: '场景氛围图',  selected: false },
  detail:   { id: 'detail',   label: '商品细节图',  selected: false },
  accessory:{ id: 'accessory',label: '配件赠品图',  selected: false },
  specs:    { id: 'specs',    label: '详情参数表图',selected: false },
  aftermarket:{id:'aftermarket',label:'售后保障图', selected: false },
  advice:   { id: 'advice',   label: '贴心建议图',  selected: false },
})
const sellPointSelectedCount = computed(() => {
  return Object.values(sellPointModules).filter(m => m.selected).length
})


const inputMode = ref('modules');
const activePill = ref(null)

const langLabel = computed(() => {
  const found = langOptions.find(o => o.value === form.value.language)
  return found ? found.label : '中文'
})
const typeLabel = computed(() => {
  const found = imageTypeOptions.value.find(o => o.value === form.value.imageType)
  return found ? found.label : '主图'
})

// ─── 从案例页跳转时预填参数 ───
const route = useRoute()

// 处理案例跳转预填参数
function applyCaseQuery(q) {
  if (!q.case) return
  if (q.platform) form.value.platform = q.platform
  if (q.category) form.value.category = q.category
  if (q.prompt) {
    form.value.prompt = q.prompt
    inputMode.value = 'prompt'
  }
  genMode.value = 'text-to-image'
  activeTab.value = 'generate'

}

onMounted(() => {
  loadSettings()
  loadRecommendedGenerateModel()
  refreshHistory()
  recoverPendingTasks()
  // 加载平台风格配置
  ;(async () => {
    try {
      const r = await api.request('GET', '/api/platform-styles')
      if (r.styles) platformStyles.value = r.styles
    } catch {}
  })()
  applyCaseQuery(route.query)
})

onActivated(() => {
  applyCaseQuery(route.query)
})
onUnmounted(() => {
  for (const uid of Object.keys(waveAnim)) {
    const w = waveAnim[uid]
    if (w?.interval) clearInterval(w.interval)
  }
})
function switchMode(mode) {
  inputMode.value = mode;
  if (mode === 'prompt') { Object.keys(sellPointModules).forEach(function(k) { sellPointModules[k].selected = false; }); }
  if (mode === 'modules') { form.value.prompt = ''; }
}
// 模块选择上限 = 主图数量
watch(() => form.value.imageCount, (newVal) => {
  const selKeys = Object.keys(sellPointModules).filter(k => sellPointModules[k].selected);
  if (selKeys.length > newVal) {
    const toRemove = selKeys.slice(newVal);
    toRemove.forEach(k => {
      sellPointModules[k].selected = false;
      delete sellState.counts[k];
    });

  } else {
    const trimmed = trimExcessCounts();
    if (trimmed) {}
  }
})

// 在点击勾选时校验上限
function toggleSellPointModule(key) {
  if (!sellPointModules[key].selected) {
    const count = Object.values(sellPointModules).filter(m => m.selected).length;
    if (count >= form.value.imageCount) {
      return;
    }
    sellPointModules[key].selected = true;
    sellState.counts[key] = 1;
    const trimmed = trimExcessCounts();
    if (trimmed) {}
  } else {
    sellPointModules[key].selected = false;
    delete sellState.counts[key];
  }
}
function adjustSellPointCount(delta) {
  const keys = Object.keys(sellPointModules)
  const targetCount = sellPointSelectedCount.value + delta
  if (targetCount < 0 || targetCount > 9) return
  if (delta > 0) {
    const unselected = keys.find(k => !sellPointModules[k].selected)
    if (unselected) sellPointModules[unselected].selected = true
  } else {
    for (let i = keys.length - 1; i >= 0; i--) {
      if (sellPointModules[keys[i]].selected) {
        sellPointModules[keys[i]].selected = false
        break
      }
    }
  }
}
watch(() => form.value.platform, (newPlatform) => {
  const spec = PLATFORM_RULES[newPlatform]
  if (spec && spec.mainImage.ratios.length) {
    const first = spec.mainImage.ratios[0]
    form.value.ratio = first.ratio
    form.value.resolution = '1024x1024'
    form.value.imageCount = spec.mainImage.count
  } else {
    form.value.ratio = '1:1'
    form.value.resolution = '1024x1024'
    form.value.imageCount = 5
  }
})
const platformOptions = computed(() => {
  const platforms = { taobao: '淘宝', tmall: '天猫', pdd: '拼多多', jd: '京东', douyin: '抖音', xiaohongshu: '小红书', amazon: '亚马逊' }
  return Object.entries(platforms).map(([value, label]) => ({ value, label }))
})
const categoryOptions = [
  { value: '美妆护肤', label: '美妆护肤' },
  { value: '香薰', label: '香薰' },
  { value: '服饰', label: '服饰' },
  { value: '家居', label: '家居' },
  { value: '食品', label: '食品' },
  { value: '数码', label: '数码' },
  { value: '珠宝首饰', label: '珠宝首饰' },
  { value: '其他', label: '其他' },
]
const langOptions = [{ value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }, { value: 'ja', label: '日本語' }]
const ratioOptions = [
  { value: '1:1', label: '1:1' },
  { value: '3:4', label: '3:4' },
  { value: '16:9', label: '16:9' },
]

const resPresets = [
  { value: '1024x1024', label: '1024 (1K)' },
  { value: '2048x2048', label: '2048 (2K)' },
  { value: '3840x3840', label: '3840 (4K)' },
]

const resolutionOptions = [
  { value: '800x800', label: '800x800 (1:1)' },
  { value: '1080x1080', label: '1080x1080 (1:1)' },
  { value: '750x1000', label: '750x1000 (3:4)' },
  { value: '1080x1440', label: '1080x1440 (3:4)' },
  { value: '1920x1080', label: '1920x1080 (16:9)' },
]

const handleFiles = async (e) => {
  const maxTotal = 6
  for (const file of e.target.files) {
    if (form.value.referenceImages.length >= maxTotal) break
    if (file.size > 10 * 1024 * 1024) continue
    const compressed = await compressImage(file)
    const url = URL.createObjectURL(compressed)
    form.value.referenceImages.push({ name: compressed.name, url, file: compressed })
  }
  e.target.value = ''
}

const handleDrop = (e) => {
  const maxTotal = 6
  for (const file of e.dataTransfer.files) {
    if (form.value.referenceImages.length >= maxTotal) break
    if (file.size > 10 * 1024 * 1024) continue
    const url = URL.createObjectURL(file)
    form.value.referenceImages.push({ name: file.name, url, file })
  }
}

const removeImage = (i) => {
  const img = form.value.referenceImages[i]
  if (img && img.url && img.url.startsWith('blob:')) URL.revokeObjectURL(img.url)
  form.value.referenceImages.splice(i, 1)
}

// 清除所有参考图 blob URL 并清空数组
const clearReferenceImages = () => {
  for (const img of form.value.referenceImages) {
    if (img.url && img.url.startsWith('blob:')) URL.revokeObjectURL(img.url)
  }
  form.value.referenceImages = []
}

const editTask = (gi) => {
  const group = results.value[gi]
  if (!group || !group.task) return
  const task = group.task
  form.value.prompt = task.prompt || ''
  form.value.platform = task.platform || ''
  form.value.imageType = task.imageType || 'main'
  form.value.imageCount = task.count || 5
  form.value.resolution = task.resolution || '1024x1024'
  form.value.language = task.lang || 'zh-CN'
  form.value.category = task.category || ''
  if (task.ratio) form.value.ratio = task.ratio
  if (task.genMode) genMode.value = task.genMode
  results.value.splice(gi, 1)
  activeTab.value = 'generate'
}

const startWaveAnim = (uid) => {
  if (waveAnim[uid]) { clearInterval(waveAnim[uid].interval); waveAnim[uid] = null }
  waveAnim[uid] = { active: true, elapsed: 0 }
  waveAnim[uid].interval = setInterval(() => {
    if (waveAnim[uid]) waveAnim[uid].elapsed++
  }, 1000)
}
const stopWaveAnim = (uid) => {
  const w = waveAnim[uid]
  if (w) { if (w.interval) clearInterval(w.interval); waveAnim[uid] = null }
}

const startWave = async (gi) => {
  const group = results.value[gi]
  if (!group || !group.task) return
  const uid = group._uid
  group._sending = true
  try {
    const task = group.task
    const hasRef = task.genMode === 'image-to-image' && form.value.referenceImages?.length > 0
    let images = []
    if (hasRef) {
      // 只从当前表单的参考图转 base64（不依赖 task._refThumbs 的 blob URL）
      if (form.value.referenceImages?.length) {
        for (const img of form.value.referenceImages) {
          if (img.file) {
            const buf = await img.file.arrayBuffer()
            const bytes = new Uint8Array(buf)
            let bin = ''
            for (const b of bytes) bin += String.fromCharCode(b)
            const mime = img.file?.type || 'image/png'
            images.push({ base64: 'data:' + mime + ';base64,' + btoa(bin), mime, name: img.name })
          } else if (img.url && img.url.startsWith('http')) {
            // 远程 URL（案例图片）：fetch 后转 base64
            try {
              const r = await fetch(img.url)
              const blob = await r.blob()
              const compressed = await compressImage(new File([blob], img.name || '参考图.jpg', { type: blob.type || 'image/jpeg' }))
              const buf = await compressed.arrayBuffer()
              const bytes = new Uint8Array(buf)
              let bin = ''
              for (const b of bytes) bin += String.fromCharCode(b)
              const mime = blob.type || 'image/png'
              images.push({ base64: 'data:' + mime + ';base64,' + btoa(bin), mime, name: img.name || '参考图' })
            } catch {
              // 图片加载失败，跳过
            }
          }
        }
      }
    }

    // 构造任务列表：模块模式 → 每模块一个任务；提示词模式 → 按段落拆分
    const tasks = []
    if (task.modules?.length) {
      // 模块模式：从服务端获取各模块的提示词
      try {
        const r = await api.request('GET', '/api/admin/sell-point-prompts')
        const presets = r.presets || {}
        for (const mod of task.modules) {
          const label = mod.label || mod
          const count = mod.count || 1
          const preset = Object.values(presets).find(m => m.label === label)
          const promptText = preset?.prompts?.find(p => p && p.trim()) || preset?.default || label
            tasks.push({
              prompt: `${task.category || ''}：${promptText}`,
              count,
            })
        }
      } catch {}
    } else {
      // 提示词模式：按空行分割，每段一张图；无空行则按 count 重复
      const segments = (task.prompt || '').split(/\n\s*\n/).filter(s => s.trim())
      if (segments.length > 1) {
        for (const seg of segments) {
          tasks.push({ prompt: seg.trim(), count: 1 })
        }
      } else {
        tasks.push({ prompt: task.prompt || '生成一张高质量的产品展示图', count: task.count || 1 })
      }
    }

    // 如果没有拆出任务，兜底
    if (tasks.length === 0) {
      tasks.push({ prompt: '生成一张高质量的产品展示图', count: task.count || 1 })
    }

    startWaveAnim(uid)

    // 保存待恢复的任务 ID 到 localStorage
    const PENDING_KEY = 'pending_gen_tasks'
    const pendingTasks = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]')
    const currentTaskIds = tasks.map(t => ({
      taskId: 'gen_' + Date.now() + '_' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8),
      gi,
      prompt: (t.prompt || '').substring(0, 60),
      count: t.count,
      ts: Date.now(),
    }))
    for (const ct of currentTaskIds) {
      // 避免同一 gi 重复记录
      const existing = pendingTasks.findIndex(p => p.gi === gi)
      if (existing !== -1) pendingTasks.splice(existing, 1)
      pendingTasks.push(ct)
    }
    localStorage.setItem(PENDING_KEY, JSON.stringify(pendingTasks))

    try {
      // 间隔 5 秒发射，不等返回
      const promises = [];
      for (let ti = 0; ti < tasks.length; ti++) {
        if (ti > 0) await new Promise(r => setTimeout(r, 5000));
        const t = tasks[ti];
        const _taskId = currentTaskIds[ti].taskId
        const body = {
          _taskId,
          prompt: t.prompt,
          imageType: task?.imageType || 'main',
          count: t.count,
          resolution: task?.resolution || '1024x1024',
          modelId: form.value.model,
        }
        if (hasRef && images.length > 0) {
          body.referenceMode = true
          body.images = images
        }
        body.ratio = task.ratio || '1:1'
        promises.push(
          api.request('POST', '/api/generate/Lang-v2', body)
            .catch(async e => {
              console.log('Module API failed:', e)
              return null
            })
        )
      }
      const allResults = await Promise.all(promises);
      stopWaveAnim(uid)
      for (const result of allResults) {
        if (!result) continue
        const returnedJobId = result?.jobId || result?.job?.jobId || ''
        if (returnedJobId) {
          if (group?.task) group.task.jobId = returnedJobId
        }
        const dataArr = result?.data || []
        for (const item of dataArr) {
          const imgUrl = item?.url || (typeof item === 'string' ? item : null)
          if (imgUrl) group.images.push({ url: imgUrl })
        }
      }
      if (group.images.length > 0) {
        // 用户开启自动保存时才写入本地历史
        const autoSave = localStorage.getItem('studio-auto-save') === 'true'
        if (autoSave) {
          const history = JSON.parse(localStorage.getItem('studio-history') || '[]')
          const entryId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
          const imageUrls = group.images.map(i => i.url)
          // 异步下载并存入 IndexedDB（不阻塞 UI）
          ;(async () => {
            try {
              const { storeImage, fetchAndCompress } = await import('../utils/image-store.js')
              const dbKeys = []
              for (const url of imageUrls) {
                const key = entryId + '_' + dbKeys.length
                try {
                  const blob = await fetchAndCompress(url)
                  await storeImage(key, blob)
                  dbKeys.push(key)
                } catch {}
              }
              const current = JSON.parse(localStorage.getItem('studio-history') || '[]')
              const idx = current.findIndex(h => h.id === entryId)
              if (idx !== -1) { current[idx].dbKeys = dbKeys; localStorage.setItem('studio-history', JSON.stringify(current)) }
            } catch {}
          })()
          history.unshift({
            id: entryId,
            source: '工作台',
            prompt: task.prompt || task.category || '',
            platform: task.platform || '',
            resolution: task.resolution || '',
            imageUrl: imageUrls[0] || '',
            images: imageUrls,
            dbKeys: [],
            createdAt: new Date().toISOString(),
          })
          localStorage.setItem('studio-history', JSON.stringify(history.slice(0, 200)))
        }
      }
      if (group.images.length === 0) { group.images.push({ _error: '生成失败: AI 未返回图片结果' }) }
    } catch (e) {
      console.log('Generate all failed:', e)
      const msg = e.status === 401 || e.code === 'TOKEN_EXPIRED' ? '登录已过期，请重新登录' : e.status === 402 ? '积分不足' : '生成失败: ' + (e.error || e.message || '未知错误')
      if (e?.jobId) {
        const group = results.value[pendingIdx]
        if (group?.task) group.task.jobId = e.jobId
      }
      group.images.push({ _error: msg })
      if (group?.task) group.task.failure = { jobId: group.task.jobId || e.jobId || '', message: msg }
      stopWaveAnim(uid)
    }
  } catch (e) { console.log('Start wave error:', e); if (group) group.images.push({ _error: '生成失败: ' + (e.message || '未知错误') }); stopWaveAnim(uid) }

  // 从 pending 中移除已完成的任务
  try {
    const PENDING_KEY = 'pending_gen_tasks'
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]')
    const filtered = pending.filter(p => p.gi !== gi)
    localStorage.setItem(PENDING_KEY, JSON.stringify(filtered))
  } catch {}

  group._sending = false
}

const removeGroup = async (gi) => {
  if (await window.$dialog({ title: '删除任务', message: '确定删除此任务卡？关联的图片也将全部移除。', type: 'confirm', confirmText: '删除' })) {
    const group = results.value[gi]
    if (group) { stopWaveAnim(group._uid); delete waveAnim[group._uid] }
    results.value.splice(gi, 1)
  }
}

const removeGridImage = (ri, ci) => {
  const row = gridRows.value[ri]
  if (!row || !row[ci]) return
  const cell = row[ci]
  if (!cell._imgGi && cell._isTask) return
  const gi = cell._imgGi ?? row[0]?._gi
  if (gi === undefined) return
  const group = results.value[gi]
  if (!group) return
  const imgIdx = cell._imgIdx ?? group.images.findIndex(img => img.url === cell.url)
  if (imgIdx !== -1) group.images.splice(imgIdx, 1)
}

const retry = async (ri, ci) => {
  const row = gridRows.value[ri]
  const cell = row?.[ci]
  if (!cell || cell._isTask) return
  cell.retrying = true
  try {
    const gi = cell._imgGi ?? row[0]?._gi
    if (gi === undefined) return
    const group = results.value[gi]
    const isRef = group?.task?.genMode === 'image-to-image'
    const res = await api.request('POST', '/api/generate/Lang-v2', { prompt: group?.task?.prompt || '', imageType: 'main', count: 1, resolution: '1024x1024', modelId: form.value.model })
    cell.url = res.url || res.images?.[0]?.url || cell.url
  } catch (e) {
    console.log('Retry error:', e)
  }
  cell.retrying = false
}

const download = async (r) => {
  // 微信内置浏览器拦截下载，引导用户跳转系统浏览器
  if (/MicroMessenger/i.test(navigator.userAgent)) {
    return
  }
  try {
    const resp = await fetch(r.url, { mode: 'cors' })
    const blob = await resp.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = r.name || 'generated.png'
    a.click()
    URL.revokeObjectURL(url)
  } catch (e) {

  }
}

const buildTaskCard = () => {
  const f = form.value
  const sel = sellOrder.value
  const modules = sel.length ? sel.map(m => ({
    key: m.key,
    label: m.label,
    count: sellState.counts[m.key] || 1,
  })) : []
  const hasRef = genMode.value === 'image-to-image'
  const refThumbs = []
  if (hasRef && f.referenceImages?.length) {
    for (const img of f.referenceImages) { if (img.url) refThumbs.push(img.url) }
  }
  return {
    taskMode: inputMode.value === 'modules' && modules.length ? '模块化' : '自由提示',
    prompt: inputMode.value === 'prompt' ? f.prompt : '',
    modules, imageType: f.imageType, count: f.imageCount, resolution: f.resolution,
    ratio: f.ratio || '1:1', lang: f.language, platform: f.platform, category: f.category,
    genMode: genMode.value, hasRef,
    _refThumbs: refThumbs.length ? refThumbs : undefined, _editBack: null
  }
}

const confirmCategory = (newCategory) => {
  form.value.category = newCategory
}

const generate = async () => {
  if (!form.value.category) { return }
  const hasPrompt = inputMode.value === 'prompt' ? form.value.prompt?.trim() : sellOrder.value.length > 0
  if (!hasPrompt) { return }
  if (inputMode.value === 'prompt' && form.value.prompt?.trim()) {
    const blocks = form.value.prompt.split(/\n\s*\n/).filter(b => b.trim()).length
    if (blocks > form.value.imageCount) { return }
  }
  generating.value = true
  try {
    const pendingIdx = results.value.length
    results.value.push({ task: { _pending: true }, images: [], _sending: false, _uid: _uidCounter++ })
    const group = results.value[pendingIdx]
    const taskCard = await buildTaskCard()
    results.value[pendingIdx].task = taskCard
    group._sending = true
  } finally { generating.value = false }
}

const loadFailureAdvice = async (gi) => {
  const group = results.value[gi]
  const jobId = group?.task?.jobId || group?.task?.failure?.jobId
  if (!group || !jobId) return null
  group.task.failureLoading = true
  try {
    const advice = await api.request('GET', '/api/jobs/' + encodeURIComponent(jobId) + '/failure-advice')
    group.task.failureAdvice = advice
    return advice
  } catch (e) {
    group.task.failureAdvice = {
      suggestion: e.message || e.error || '无法获取建议',
    }
    return null
  } finally {
    group.task.failureLoading = false
  }
}

const applyFailureRecommendation = async (gi) => {
  const group = results.value[gi]
  if (!group) return
  const advice = group.task?.failureAdvice?.recommendedModelId ? group.task.failureAdvice : await loadFailureAdvice(gi)
  const modelId = advice?.recommendedModelId || advice?.recommended?.id || ''
  if (!modelId) return
  form.value.model = modelId
  group.task.failureApplied = modelId
  group.task.previousFailedJobId = group.task.jobId || group.task.failure?.jobId || ''
  group.task.jobId = ''
  group.task.failure = null
  group.task.failureAdvice = null
  group._interrupted = false
}

const stopAndRefund = async (gi) => {
  const group = results.value[gi]
  const jobId = group?.task?.jobId || group?.task?.failure?.jobId
  if (!group || !jobId || group.task.refundLoading || group.task.refunded || group.task.failureAdvice?.alreadyRefunded) return
  group.task.refundLoading = true
  try {
    const r = await api.request('POST', '/api/jobs/' + encodeURIComponent(jobId) + '/stop-refund', {
      reason: '用户选择停止并退款',
    })
    group.task.failureAdvice = r.advice || group.task.failureAdvice
    group.task.refunded = true
    group.task.refundReused = !!r.reused
    group.task.failure = {
      jobId,
      message: r.reused ? '已停止并退款（已处理）' : '已停止并退款',
    }
    group.images = [{ _error: '已停止并退款，可切换推荐模型继续生成' }]
    if (r.advice?.recommendedModelId) form.value.model = r.advice.recommendedModelId
  } catch (e) {
    console.log('Stop refund failed:', e)
    group.task.failureAdvice = {
      ...(group.task.failureAdvice || {}),
      suggestion: e.message || e.error || '停止退款失败，请稍后重试',
    }
  } finally {
    group.task.refundLoading = false
  }
}



// 将 results 展平为固定4列的行
const gridRows = computed(() => {
  const rows = []
  const isMobile = viewportWidth.value < 768
  for (const [gi, group] of results.value.entries()) {
    if (!group) continue
    const imgCount = group.images?.length || 0
    if (!group.task || group.task._pending) {
      const row = [null, null, null, null]
      row[0] = { _isTask: true, task: group.task || { _pending: true }, _gi: gi, _uid: group._uid }
      rows.push(row)
      continue
    }
    const expectedCount = group.task?.count ?? Math.max(imgCount, 1)
    const totalToShow = Math.max(expectedCount, imgCount)

    if (isMobile) {
      // 手机端：所有图片与任务卡同在一行，CSS grid 2列自动换行
      const row = []
      row[0] = { _isTask: true, task: group.task, _gi: gi, _uid: group._uid, _expectedCount: expectedCount }
      for (let i = 0; i < totalToShow; i++) {
        if (i < imgCount) row.push({ ...group.images[i], _imgGi: gi, _imgIdx: i })
        else if (waveAnim[group._uid]?.active) row.push(null)
      }
      rows.push(row)
    } else {
      // 桌面端：首行(任务卡+5图)+续行(每行6图)
      const firstRow = new Array(6).fill(null)
      firstRow[0] = { _isTask: true, task: group.task, _gi: gi, _uid: group._uid, _expectedCount: expectedCount }
      for (let i = 0; i < 5 && i < totalToShow; i++) {
        if (i < imgCount) firstRow[i + 1] = { ...group.images[i], _imgGi: gi, _imgIdx: i }
      }
      rows.push(firstRow)
      if (totalToShow > 5) {
        for (let i = 5; i < totalToShow; i += 6) {
          const nextRow = new Array(6).fill(null)
          nextRow._gi = gi
          nextRow._uid = group._uid
          nextRow._expectedCount = expectedCount
          for (let j = 0; j < 6; j++) {
            const idx = i + j
            if (idx < imgCount) nextRow[j] = { ...group.images[idx], _imgGi: gi, _imgIdx: idx }
          }
          rows.push(nextRow)
        }
      }
    }
  }
  return rows
})

const historyList = ref([])
const historyShownTip = ref(false)
const historyFilter = reactive({ source: '全部', platform: '', dateFrom: '' })

const filteredHistory = computed(() => {
  let list = historyList.value
  if (historyFilter.source !== '全部') list = list.filter(i => i.source === historyFilter.source)
  if (historyFilter.platform) list = list.filter(i => i.platform === historyFilter.platform)
  if (historyFilter.dateFrom) list = list.filter(i => i.createdAt >= historyFilter.dateFrom)
  return list
})

const refreshHistory = () => {
  try {
    const saved = localStorage.getItem('studio-history')
    historyList.value = (saved ? JSON.parse(saved) : []).filter(item => item?.id !== 'video-placeholder' && item?.source !== '种草视频')
  } catch { historyList.value = [] }

  // 异步加载 IndexedDB 缩略图
  ;(async () => {
    try {
      const { getImage } = await import('../utils/image-store.js')
      for (const item of historyList.value) {
        if (item.dbKeys?.length) {
          try {
            const blob = await getImage(item.dbKeys[0])
            if (blob) Object.assign(item, { _thumbUrl: URL.createObjectURL(blob) })
          } catch {}
        }
      }
    } catch {}
  })()
}

const toggleAutoSave = (e) => {
  const on = e.target.checked
  localStorage.setItem('studio-auto-save', on ? 'true' : 'false')

}

const removeHistoryItem = (id) => {
  let list = JSON.parse(localStorage.getItem('studio-history') || '[]')
  list = list.filter(i => i.id !== id)
  localStorage.setItem('studio-history', JSON.stringify(list))
  historyList.value = list

}

const clearHistory = async () => {
  const ok = await window.$dialog?.({ title: '清空全部历史', message: '确定删除所有本地保存的历史记录？此操作不可撤销。', type: 'confirm', confirmText: '清空' })
  if (ok) {
    localStorage.removeItem('studio-history')
    historyList.value = []

  }
}

// 进入历史页时弹窗提示
watch(() => activeTab.value, (tab) => {
  if (tab === 'history') {
    refreshHistory()
    if (!historyShownTip.value) {
      historyShownTip.value = true

    }
  }
})
const settings = reactive({
  defaultPlatform: '', defaultResolution: '800x800', defaultLang: 'zh-CN', autoDownload: false, hdPreview: true, compactMode: false,
})

// 暴露 localStorage 给模板使用
const ls = localStorage

// 从 localStorage 加载设置
const loadSettings = () => {
  try {
    const saved = localStorage.getItem('studio-settings')
    if (saved) {
      const parsed = JSON.parse(saved)
      Object.assign(settings, parsed)
      // 应用到当前表单
      if (parsed.defaultPlatform) form.value.platform = parsed.defaultPlatform
      if (parsed.defaultResolution) form.value.resolution = parsed.defaultResolution
      if (parsed.defaultLang) form.value.language = parsed.defaultLang
    }
  } catch { /* ignore */ }
}

const saveSettings = () => {
  localStorage.setItem('studio-settings', JSON.stringify(settings))

}
</script>

<style scoped>
.canvas-empty { flex: 1; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 16px; animation: fadeIn .6s var(--ease-out-expo) }
.canvas-empty-icon { font-size: 48px; opacity: .15; animation: pulseGlow 3s ease-in-out infinite; color: var(--accent2) }
.canvas-empty p { color: rgba(255,255,255,.3); font-size: 14px }
.progress-bar { width: 200px; height: 3px; background: rgba(255,255,255,.08); border-radius: 2px; overflow: hidden; margin-top: 12px }
.progress-fill { height: 100%; background: linear-gradient(90deg, var(--accent), var(--accent2)); border-radius: 2px; animation: shimmer 1.5s ease-in-out infinite; background-size: 200% 100%; width: 100% }
.generating-row { display: grid; grid-template-columns: 1fr; margin-bottom: 16px; width: 100% }
.generating-cell { border-radius: 16px; border: 1px solid rgba(255,255,255,.06); background: rgba(255,255,255,.02); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 160px }
.generating-cell .spinner { width: 24px; height: 24px; border-width: 2px }
.generating-cell span { font-size: 13px; color: var(--text-muted) }
.generating-cell .progress-bar { width: 120px; height: 3px; margin: 0 }
.upload-zone { padding: 16px 20px; border: 2px dashed rgba(124,58,237,.3); border-radius: 14px; text-align: center; cursor: pointer; transition: all .3s; font-size: 12px; }
.upload-zone:hover { border-color: rgba(124,58,237,.6); background: rgba(124,58,237,.04) }
.upload-zone p { margin: 0 }
.upload-zone-inner { display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 12px; }
.upload-icon { opacity: .5; flex-shrink: 0; }
.hint { font-size: 11px; color: rgba(255,255,255,.25); margin-top: 10px !important; }
.preview-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-top: 12px }
.preview-item { position: relative; border-radius: 8px; overflow: hidden; cursor: pointer; aspect-ratio: 1; background: rgba(255,255,255,.04) }
.preview-item img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .3s var(--ease-out-expo) }
.preview-item:hover img { transform: scale(1.3) }
.remove-btn { position: absolute; top: 4px; right: 4px; width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.55); color: #fff; border-radius: 50%; font-size: 12px; cursor: pointer; border: none; transition: background .2s; line-height: 1 }
.remove-btn:hover { background: #ef4444 }
.result-grid { display: flex; flex-direction: column; gap: 12px; margin-top: 0; width: 100%; align-self: flex-start }
.result-row { display: grid; gap: 12px; width: 100% }
.result-row { grid-template-columns: repeat(6, 1fr) }
.result-row.row-has-task { grid-template-columns: 280px repeat(5, 1fr) }
.result-item { border-radius: 16px; overflow: hidden; border: 1px solid var(--border); background: rgba(0,0,0,.15); transition: all .4s var(--ease-out-expo); position: relative; min-height: 120px }
.result-item:hover { border-color: rgba(255,255,255,.18); transform: translateY(-4px); box-shadow: 0 12px 40px rgba(0,0,0,.3) }
.result-item img { width: 100%; object-fit: contain; display: block; background: rgba(0,0,0,.2); max-height: 60vh }
.result-image-wrap { position: relative; overflow: hidden }
.result-actions { position: absolute; bottom: 12px; left: 0; right: 0; display: flex; gap: 12px; padding: 0 8px; justify-content: center; opacity: 0; transition: opacity .25s var(--ease-out-expo); flex-wrap: wrap }
.result-image-wrap:hover .result-actions { opacity: 1 }
.result-btn { padding: 6px 16px; font-size: 12px; font-weight: 500; background: rgba(255,255,255,.15); backdrop-filter: blur(8px); color: #fff; border: 1px solid rgba(255,255,255,.2); border-radius: 9999px; cursor: pointer; transition: all .2s var(--ease-out-expo); white-space: nowrap; text-align: center; line-height: 1.4 }
.result-btn:hover { background: rgba(255,255,255,.25); border-color: rgba(255,255,255,.35) }
.result-btn:disabled { opacity: .4; cursor: not-allowed }
.history-grid { padding: 20px; display: flex; flex-direction: column; gap: 12px }
.history-card { display: flex; gap: 16px; padding: 16px; border-radius: 16px; cursor: pointer; transition: transform .3s var(--ease-out-expo), box-shadow .3s var(--ease-out-expo) }
.history-card:hover { transform: translateY(-2px); box-shadow: 0 8px 32px rgba(0,0,0,.2) }
.settings-save-btn { margin-top: 16px; background: linear-gradient(135deg, var(--accent), #5b21b6) !important; color: #fff !important; }
.btn-soft { background: rgba(255,255,255,.08) !important; color: var(--text-dim) !important; flex: 1 }
.btn-soft:hover { background: rgba(255,255,255,.14) !important; color: #fff !important; }
[data-theme="light"] .btn-soft { background: rgba(0,0,0,.06) !important; color: rgba(0,0,0,.5) !important; }
[data-theme="light"] .btn-soft:hover { background: rgba(0,0,0,.1) !important; color: #1d1d1f !important; }
.history-thumb { width: 80px; height: 80px; border-radius: 12px; overflow: hidden; flex-shrink: 0 }
.history-thumb img { width: 100%; height: 100%; object-fit: cover }
.history-info { flex: 1; min-width: 0 }
.history-prompt { font-size: 14px; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 8px }
.history-prompt .source-badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 1px 8px; border-radius: 4px; margin-right: 6px; vertical-align: middle }
.source-工作台 { background: rgba(124,58,237,.25); color: #c4b5fd }
.source-AI分析 { background: rgba(59,130,246,.25); color: #93c5fd }
.source-AI编辑 { background: rgba(34,197,94,.25); color: #86efac }
.source-filter { display: flex; gap: 4px; flex-wrap: wrap }
.source-btn { padding: 4px 12px; font-size: 11px; font-weight: 500; border-radius: 6px; border: none; cursor: pointer; color: rgba(255,255,255,.4); background: rgba(255,255,255,.06); transition: all .2s }
.source-btn:hover { color: rgba(255,255,255,.6); background: rgba(255,255,255,.1) }
.source-btn.active { color: #fff; background: rgba(124,58,237,.3) }
[data-theme="light"] .source-btn { color: rgba(0,0,0,.4) !important; background: rgba(0,0,0,.06) !important; }
[data-theme="light"] .source-btn:hover { color: rgba(0,0,0,.6) !important; background: rgba(0,0,0,.1) !important; }
[data-theme="light"] .source-btn.active { color: #fff !important; background: #6c5ce7 !important; }
.history-del { position: absolute; top: 8px; right: 8px; width: 24px; height: 24px; border-radius: 50%; border: none; background: rgba(0,0,0,.5); color: rgba(255,255,255,.5); font-size: 11px; cursor: pointer; display: flex; align-items: center; justify-content: center; opacity: 0; transition: all .2s }
.history-card:hover .history-del { opacity: 1 }
.history-del:hover { background: rgba(239,68,68,.7); color: #fff }
.history-meta { display: flex; gap: 12px; font-size: 12px; color: rgba(255,255,255,.4) }
.setting-toggle { display: flex; align-items: center; gap: 12px; font-size: 14px; color: var(--text-dim); cursor: pointer }
.setting-toggle input[type="checkbox"] { display: none }
.toggle-track { width: 36px; height: 20px; background: rgba(255,255,255,.1); border-radius: 10px; position: relative; transition: background .3s; flex-shrink: 0 }
.toggle-track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .3s var(--ease-spring) }
.setting-toggle input:checked + .toggle-track { background: var(--accent) }
.setting-toggle input:checked + .toggle-track::after { transform: translateX(16px) }
/* 桌面端：速度拨号式导航菜单 - 位于配置区右上角 */
@media (min-width: 768px) {
.floating-pills {
  position: absolute;
  right: 28px;
  top: 20px;
  width: 80px;
  height: 80px;
  z-index: 100;
  margin: 0;
}
.floating-pills .menu-open-button {
  position: absolute;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: rgba(124,58,237,.25);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(124,58,237,.15);
  cursor: pointer;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all .3s cubic-bezier(.34,1.56,.64,1);
  top: 50%;
  left: 50%;
  transform: translate(-50%,-50%) scale(1);
  box-shadow: 0 4px 16px rgba(124,58,237,.15);
  padding: 0;
  border: none;
  outline: none;
}
.floating-pills .menu-open-button:hover {
  transform: translate(-50%,-50%) scale(1.1);
  box-shadow: 0 6px 24px rgba(124,58,237,.25);
}
.floating-pills.open .menu-open-button {
  transform: translate(-50%,-50%) scale(.85);
  box-shadow: 0 2px 8px rgba(0,0,0,.2);
}
.floating-pills .lines {
  width: 18px;
  height: 2px;
  background: rgba(255,255,255,.6);
  display: block;
  position: absolute;
  transition: transform .25s ease;
  border-radius: 1px;
}
.floating-pills .line-1 { transform: translateY(-5px) }
.floating-pills .line-2 { }
.floating-pills .line-3 { transform: translateY(5px) }
.floating-pills.open .line-1 { transform: rotate(45deg) }
.floating-pills.open .line-2 { transform: scaleX(0) }
.floating-pills.open .line-3 { transform: rotate(-45deg) }

.floating-pills .menu-item {
  position: absolute;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background: rgba(18,18,22,.7);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(255,255,255,.06);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  cursor: pointer;
  transition: all .35s cubic-bezier(.34,1.56,.64,1);
  top: 50%;
  left: 50%;
  transform: translate(-50%,-50%) scale(0);
  opacity: 0;
  pointer-events: none;
  color: rgba(255,255,255,.4);
}
.floating-pills.open .menu-item {
  opacity: 1;
  pointer-events: auto;
}
.floating-pills .menu-item:nth-child(3) { transition-delay: 0ms }
.floating-pills .menu-item:nth-child(4) { transition-delay: 60ms }
.floating-pills .menu-item:nth-child(5) { transition-delay: 120ms }
.floating-pills.open .menu-item:nth-child(3) { transform: translate(calc(-50% + 0px), calc(-50% + 58px)) scale(1) }
.floating-pills.open .menu-item:nth-child(4) { transform: translate(calc(-50% - 50px), calc(-50% + 29px)) scale(1) }
.floating-pills.open .menu-item:nth-child(5) { transform: translate(calc(-50% - 58px), calc(-50% + 0px)) scale(1) }
.floating-pills .menu-item:hover { background: rgba(255,255,255,.1); color: rgba(255,255,255,.7) }
.floating-pills .menu-item.active {
  background: rgba(124,58,237,.3);
  border-color: rgba(124,58,237,.2);
  color: #fff;
}
.floating-pills .menu-icon { font-size: 24px; line-height: 1 }
.floating-pills .menu-label { font-size: 12px; letter-spacing: .04em; opacity: .9; text-transform: uppercase }
.floating-pills .menu-item.active .menu-label { opacity: 1 }
.studio-config { position: relative }
}

.studio-topbar { display: flex; align-items: center; justify-content: center; padding: 12px 24px; height: 44px }

/* 移动端：右侧固定浮标 */
@media (max-width: 767px) {
.floating-pills { display: flex; flex-direction: column; gap: 6px; padding: 8px; background: rgba(0,0,0,.4); backdrop-filter: blur(20px) saturate(1.3); -webkit-backdrop-filter: blur(20px) saturate(1.3); border-radius: 20px; border: 1px solid var(--border); position: fixed; right: 20px; left: auto; top: 50%; transform: translateY(calc(-50% - 150px)); z-index: 9999; box-shadow: 0 4px 24px rgba(0,0,0,.3); transition: transform .4s var(--ease-out-expo), opacity .4s var(--ease-out-expo) }
.menu-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 10px 8px;
  font-size: 9px;
  font-weight: 500;
  color: rgba(255,255,255,.35);
  background: transparent;
  transition: all .25s ease;
  border: none;
  cursor: pointer;
  line-height: 1.2;
  border-radius: 8px;
  min-width: 48px;
  letter-spacing: .04em;
  text-transform: uppercase;
}
.menu-item:hover { color: rgba(255,255,255,.6); background: rgba(255,255,255,.05) }
.menu-item.active {
  color: #fff;
  background: rgba(124,58,237,.3);
  box-shadow: 0 0 12px rgba(124,58,237,.08);
}
.menu-item.active .menu-icon { color: #a78bfa }
.menu-icon { font-size: 16px; line-height: 1; display: flex }
.menu-label { font-size: 9px; letter-spacing: .06em; opacity: .7 }
}

/* 移动端按钮样式覆盖 */
@media (max-width: 767px) {
.menu-item { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 12px 10px; border-radius: 14px; font-size: 11px; font-weight: 500; color: var(--text-muted); background: transparent; transition: all .3s var(--ease-out-expo); border: 1px solid transparent; cursor: pointer; line-height: 1.2; min-width: 56px }
.menu-item:hover { color: var(--text-dim); background: rgba(255,255,255,.05); border-color: rgba(255,255,255,.06) }
.menu-item.active { color: #fff; background: rgba(255,255,255,.1); border-color: rgba(255,255,255,.12); box-shadow: 0 0 16px rgba(124,58,237,.12) }
.menu-item.active .menu-icon { color: var(--accent2) }
.pill-icon { font-size: 20px; line-height: 1 }
.pill-label { font-size: 11px; font-weight: 500 }
}
/* === resolution row === */
.resolution-row { display: flex; gap: 8px; align-items: center }
.ratio-select { flex: 1; min-width: 0 }
.res-btns { display: flex; gap: 4px; flex-shrink: 0 }
.res-btn {
  padding: 8px 12px; border-radius: 8px; font-size: 12px; font-weight: 500;
  background: rgba(255,255,255,.05); border: 1px solid var(--border);
  color: var(--text-dim); cursor: pointer; transition: all .2s var(--ease-out-expo);
  white-space: nowrap;
}
.res-btn:hover { background: rgba(255,255,255,.1); color: #fff }
.res-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; box-shadow: 0 2px 12px var(--accent-glow) }
/* === spec card === */
.spec-row-inline { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 8px; font-size: 12px; color: rgba(255,255,255,.65); line-height: 1.5 }
.spec-row-inline .spec-tag { flex-shrink: 0; color: rgba(255,255,255,.35); min-width: 30px }
.spec-sep { width: 1px; height: 12px; background: rgba(255,255,255,.1); flex-shrink: 0 }
@media (max-width: 749px) {
  .spec-row-inline { flex-direction: column; align-items: flex-start; gap: 6px }
  .spec-sep { display: none }
}
.spec-card { padding: 16px; border-radius: 16px; margin-bottom: 12px }
.spec-card-header { font-size: 13px; font-weight: 600; color: var(--accent2); margin-bottom: 12px }
.spec-row { display: flex; gap: 12px; font-size: 12px; color: rgba(255,255,255,.65); margin-bottom: 6px; line-height: 1.5 }
.spec-row .spec-tag { flex-shrink: 0; color: rgba(255,255,255,.35); min-width: 44px }
.spec-prohibition { color: var(--red); opacity: .7 }
.count-stepper { display: inline-flex; align-items: center; gap: 0; background: rgba(255,255,255,.06); border-radius: 10px; overflow: hidden; border: 1px solid var(--border) }
.step-btn { width: 36px; height: 36px; border: none; background: transparent; color: var(--text-dim); font-size: 18px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background .2s }
.step-btn:hover:not(:disabled) { background: rgba(255,255,255,.08) }
.step-btn:disabled { opacity: .3; cursor: not-allowed }
.count-val { min-width: 32px; text-align: center; font-size: 16px; font-weight: 600; color: #fff }
.form-grid-2col { display: grid; grid-template-columns: 1fr 1fr; gap: 12px }
.form-grid-2col .config-section { margin-bottom: 0 }

/* === 模块化卖点区域 === */
.sell-badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--accent); color: #fff; vertical-align: middle; margin-left: 8px; letter-spacing: .3px }
.sell-point-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px }
.sell-card {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 14px 8px; border-radius: 12px;
  background: rgba(255,255,255,.04); border: 1px solid var(--border);
  cursor: pointer; transition: all .3s var(--ease-out-expo); text-align: center;
  user-select: none;
  position: relative;
  overflow: hidden;
}
.sell-card:hover { background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.14); transform: translateY(-1px); box-shadow: 0 4px 16px rgba(0,0,0,.2) }
.sell-card.active { background: rgba(124,58,237,.15); border-color: var(--accent); box-shadow: 0 0 16px var(--accent-glow) }
.sell-card input[type="checkbox"] { display: none }
.sell-icon { font-size: 24px; line-height: 1 }
.sell-label { font-size: 11px; font-weight: 500; color: var(--text-dim); line-height: 1.3 }
.sell-card.active .sell-label { color: #fff }.sell-card.active .sell-emoji { transform: scale(1.1); color: #fff }
.sell-order-list { display: flex; flex-direction: row; flex-wrap: wrap; gap: 6px; margin-top: 10px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.06) }
.sell-order-item { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 8px; background: rgba(255,255,255,.04); font-size: 12px; transition: background .2s }
.sell-order-item:hover { background: rgba(255,255,255,.08) }
.sell-order-num { width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; border-radius: 9999px; background: linear-gradient(135deg, rgba(124,58,237,.35) 0%, rgba(124,58,237,.12) 100%); border: 1px solid rgba(124,58,237,.25); box-shadow: 0 0 8px rgba(124,58,237,.15); color: var(--accent2); font-size: 11px; font-weight: 600; flex-shrink: 0 }
.sell-order-label { color: var(--text-dim); white-space: nowrap }
.sell-order-stepper { display: inline-flex; align-items: center; gap: 2px }
.sell-order-minus, .sell-order-plus { width: 20px; height: 20px; border: none; border-radius: 4px; background: rgba(255,255,255,.08); color: var(--text-dim); font-size: 14px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; line-height: 1; padding: 0; transition: background .15s }
.sell-order-minus:hover:not(:disabled), .sell-order-plus:hover:not(:disabled) { background: rgba(124,58,237,.25); color: #fff }
.sell-order-minus:disabled, .sell-order-plus:disabled { opacity: .25; cursor: not-allowed }
.sell-order-count { font-size: 12px; color: rgba(255,255,255,.4); white-space: nowrap; display: inline-block; transition: transform .2s }
.sell-order-count.count-pop { animation: countPop .35s cubic-bezier(.34,1.56,.64,1) }
.sell-point-summary { display: flex; align-items: center; gap: 12px; margin-top: 8px }
.pill-btn { min-width: 90px; text-align: center; justify-content: center; }
.sell-count-label { font-size: 12px; color: var(--text-dim) }.sell-count-label strong { color: #fff; font-weight: 600 }


.sell-distribute-hint { margin-top: 8px; display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-muted); padding: 6px 10px; background: rgba(255,255,255,.03); border-radius: 6px; border: 1px solid rgba(255,255,255,.05) }
.sell-distribute-hint .hint-icon { font-size: 13px; opacity: .7 }


/* === 竖向胶囊切换 === */
.capsule-layout { display: flex; flex-direction: row; gap: 16px; align-items: center; margin-top: 20px }
.capsule-toggle-container { display: flex }
.capsule-toggle {
  display: flex; flex-direction: column; gap: 4px;
  padding: 4px;
  background: linear-gradient(135deg, rgba(255,255,255,.45), rgba(200,220,255,.35));
  border-radius: 16px;
  border: 1px solid var(--border);
}
.capsule-btn {
  display: flex; flex-direction: column; align-items: center; gap: 4px;
  padding: 10px 16px;
  border: none; border-radius: 12px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px; font-weight: 500;
  cursor: pointer;
  transition: all .25s var(--ease-out-expo);
  white-space: nowrap;
}
.capsule-btn:hover { color: var(--text-dim); background: rgba(255,255,255,.04) }
.capsule-btn.active {
  color: #fff;
  background: linear-gradient(135deg, rgba(255,255,255,.35), rgba(255,255,255,.15));
  box-shadow: 0 0 12px rgba(255,255,255,.2);
}
.capsule-btn svg { flex-shrink: 0 }
.capsule-content { flex: 1; min-width: 0 }

/* 生成模式切换 — 毛玻璃药丸分段控件 */
.gen-mode-group {
  display: flex;
  gap: 2px;
  padding: 3px;
  background: rgba(255, 255, 255, .06);
  border: 1px solid rgba(255, 255, 255, .06);
  border-radius: 10px;
  position: relative;
}
.gen-mode-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: rgba(255, 255, 255, .4);
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  transition: all .28s cubic-bezier(.16,1,.3,1);
  position: relative;
  z-index: 1;
  white-space: nowrap;
}
.gen-mode-btn:hover {
  color: rgba(255, 255, 255, .7);
}
.gen-mode-btn.active {
  color: #fff;
  background: rgba(255, 255, 255, .1);
  box-shadow: 0 0 16px rgba(124, 58, 237, .12);
}
.gen-mode-btn:active:not(.active) {
  color: rgba(255, 255, 255, .6);
  transform: scale(.97);
}
.mode-icon {
  font-size: 14px;
  line-height: 1;
  display: flex;
  align-items: center;
  opacity: .7;
  transition: opacity .28s;
}
.gen-mode-btn.active .mode-icon {
  opacity: 1;
  color: var(--accent2);
}


/* === Task Card === */
.task-card-item { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; display: flex; flex-direction: column; min-height: 0; overflow: hidden; height: auto; max-height: 100% }
.task-card { display: flex; flex-direction: column; flex: 1; min-height: 0; padding: 8px 10px 6px; gap: 4px }
.task-card-header { display: flex; align-items: center; gap: 6px; margin-bottom: 0 }
.task-badge { font-size: 10px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: linear-gradient(135deg, var(--accent-glow), transparent); color: var(--accent2); border: 1px solid rgba(124,58,237,.2) }
.task-platform { font-size: 10px; color: var(--text-muted); font-weight: 500 }
.task-card-delete { position: absolute; top: 6px; right: 6px; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.35); color: rgba(255,255,255,.5); font-size: 11px; cursor: pointer; border: none; transition: all .2s; z-index: 2; line-height: 1 }
.task-card-delete:hover { background: var(--red); color: #fff }
/* 紧凑元数据行 */
.task-card-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 1px 6px; margin-bottom: 0; flex-shrink: 0 }
.meta-item { display: flex; align-items: center; gap: 3px; font-size: 10px; line-height: 1.35 }
.meta-lbl { color: var(--text-muted); flex-shrink: 0; font-size: 9px; letter-spacing: .3px }
.meta-val { color: var(--text-dim); font-weight: 500 }
/* 提示词 */
.task-card-prompt { font-size: 10px; line-height: 1.3; margin-bottom: 0; background: rgba(255,255,255,.03); border-radius: 6px; padding: 4px 6px; flex-shrink: 0 }
.task-card-prompt .meta-lbl { display: block; margin-bottom: 1px }
.prompt-text { color: var(--text-dim); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-all }
/* 模块列表 */
.task-modules { font-size: 10px; line-height: 1.3; margin-bottom: 0; background: rgba(255,255,255,.03); border-radius: 6px; padding: 4px 6px; flex-shrink: 0 }
.task-modules .meta-lbl { display: block; margin-bottom: 1px }
.modules-text { color: var(--text-dim); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden }
/* 参考图堆叠 */
.task-ref-stack { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 4px; margin-top: 4px; padding: 0 2px; flex-shrink: 0 }
.ref-thumb { width: calc(33.33% - 3px); aspect-ratio: 1; min-width: 36px; max-width: 60px; border-radius: 6px; background-size: cover; background-position: center; border: 1px solid var(--border); flex-shrink: 0 }
.ref-more { font-size: 10px; color: var(--text-muted) }
.task-card-actions { display: flex; gap: 4px; margin-top: auto; padding-top: 5px; justify-content: center; border-top: 1px solid var(--border-light); margin-left: -10px; margin-right: -10px; padding-left: 10px; padding-right: 10px; padding-bottom: 1px }
.task-card-actions .result-btn { flex: 1; font-size: 11px; padding: 4px 8px; background: rgba(255,255,255,.06); border-color: rgba(255,255,255,.08); font-weight: 500 }
.task-card-actions .result-btn:hover { background: rgba(255,255,255,.12); border-color: rgba(255,255,255,.16) }
.btn-start-wave { background: linear-gradient(135deg, var(--accent), #5b21b6) !important; border-color: transparent !important; color: #fff !important; font-weight: 600 !important }
.btn-start-wave:hover { background: linear-gradient(135deg, #5b21b6, #4a1d96) !important; transform: translateY(-1px) !important; box-shadow: 0 4px 16px var(--accent-glow) !important }

/* 单图：操作栏在底部常显 */
.result-item:only-of-type .result-actions { position: static !important; opacity: 1 !important; padding: 8px !important; margin-top: auto !important; }
.result-item:only-of-type { display: flex; flex-direction: column }
.result-item:only-of-type .result-image-wrap { flex: 1; display: flex; flex-direction: column }

.result-item-empty { background: rgba(0,0,0,.08); border: 1px dashed rgba(255,255,255,.08); display: flex; align-items: center; justify-content: center; min-height: 120px; aspect-ratio: 4/3 }
.img-index-badge { position: absolute; top: 4px; left: 4px; z-index: 2; background: rgba(0,0,0,.55); color: #fff; border-radius: 6px; padding: 1px 6px; font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1.4; backdrop-filter: blur(4px); }
.img-group-tag { position: absolute; top: 4px; right: 4px; z-index: 2; background: var(--accent); color: #fff; border-radius: 6px; padding: 1px 6px; font-size: 9px; font-weight: 600; line-height: 1.4; opacity: .75; }
.wa-overlay { position: absolute; inset: 0; z-index: 10; display: flex; align-items: center; justify-content: center; overflow: visible; background: rgba(255,255,255,.02); border-radius: 12px; }
.wa-dots { position: absolute; inset: 0; z-index: 0; opacity: .9; border-radius: 12px; overflow: hidden; background-image: radial-gradient(circle, rgba(255,255,255,.12) 1.5px, transparent 2px), radial-gradient(circle, rgba(255,255,255,.12) 1.5px, transparent 2px); background-size: 15px 25px, 15px 25px; background-position: 0 0, 7.5px 12.5px; background-repeat: repeat; }
.wa-sweep { position: absolute; inset: 0; z-index: 1; pointer-events: none; background-image: radial-gradient(circle, rgba(255,255,255,.7) 1.8px, transparent 2.3px), radial-gradient(circle, rgba(255,255,255,.7) 1.8px, transparent 2.3px); background-size: 15px 25px, 15px 25px; background-position: 0 0, 7.5px 12.5px; background-repeat: repeat; mask: radial-gradient(circle at 50% 50%, black 22%, transparent 55%); -webkit-mask: radial-gradient(circle at 50% 50%, black 22%, transparent 55%); mask-size: 280px 280px; -webkit-mask-size: 280px 280px; mask-repeat: no-repeat; -webkit-mask-repeat: no-repeat; mask-position: -80px -80px; -webkit-mask-position: -80px -80px; animation: wa-sweep 3.5s linear infinite alternate; }
@keyframes wa-sweep { 0% { mask-position: -80px -80px; -webkit-mask-position: -80px -80px; } 100% { mask-position: 160px 160px; -webkit-mask-position: 160px 160px; } }
.wa-circle { position: relative; z-index: 20; width: 56px; height: 56px; border-radius: 50%; background: radial-gradient(circle at 32% 30%, rgba(255,255,255,.35), transparent 60%), rgba(255,255,255,.06); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; animation: wa-breathe 4s cubic-bezier(.4,0,.2,1) infinite; }
.wa-num { font-size: 22px; font-weight: 700; color: rgba(255,255,255,.88); font-variant-numeric: tabular-nums; text-shadow: 0 1px 6px rgba(0,0,0,.30); }
@keyframes wa-breathe { 0%, 100% { box-shadow: 0 0 10px rgba(255,255,255,.04), 0 0 25px rgba(255,255,255,.02); background: radial-gradient(circle at 32% 30%, rgba(255,255,255,.22), transparent 60%), rgba(255,255,255,.04); } 50% { box-shadow: 0 0 24px rgba(255,255,255,.20), 0 0 56px rgba(255,255,255,.10), 0 0 90px rgba(255,255,255,.04); background: radial-gradient(circle at 32% 30%, rgba(255,255,255,.50), transparent 60%), rgba(255,255,255,.10); } }

/* 极简白模式 */
[data-theme="light"] .floating-pills .menu-open-button { background: rgba(108,92,231,.12) !important; border-color: rgba(108,92,231,.15) !important; }
[data-theme="light"] .floating-pills .lines { background: rgba(0,0,0,.4) !important; }
[data-theme="light"] .floating-pills .menu-item { background: rgba(255,255,255,.85) !important; border-color: rgba(0,0,0,.08) !important; color: rgba(0,0,0,.35) !important; }
[data-theme="light"] .floating-pills .menu-item:hover { background: rgba(0,0,0,.04) !important; color: rgba(0,0,0,.55) !important; }
[data-theme="light"] .floating-pills .menu-item.active { background: #6c5ce7 !important; border-color: #6c5ce7 !important; color: #fff !important; }
[data-theme="light"] .floating-pills .menu-item.active .menu-label { color: rgba(255,255,255,.7) !important; }

[data-theme="light"] .count-val { color: #1d1d1f !important; }
[data-theme="light"] .sell-badge { background: #6c5ce7; color: #fff !important; }
[data-theme="light"] .sell-count-label { color: rgba(0,0,0,0.55) !important; }
[data-theme="light"] .sell-count-label strong { color: #1d1d1f !important; }
[data-theme="light"] .meta-lbl { color: rgba(0,0,0,0.35) !important; }
[data-theme="light"] .ref-more { color: rgba(0,0,0,0.4) !important; }
[data-theme="light"] .res-btn { color: rgba(0,0,0,0.5) !important; background: rgba(0,0,0,0.03) !important; }
[data-theme="light"] .res-btn:hover { background: rgba(0,0,0,0.06) !important; color: #1d1d1f !important; }
[data-theme="light"] .wa-num { color: rgba(0,0,0,0.75) !important; text-shadow: 0 1px 6px rgba(0,0,0,.1) !important; }
[data-theme="light"] .hint { color: rgba(0,0,0,0.25) !important; }
[data-theme="light"] .canvas-empty p { color: rgba(0,0,0,0.3) !important; }
[data-theme="light"] .task-status-text { color: rgba(0,0,0,0.45) !important; font-size: 13px; }
[data-theme="light"] .history-count { color: rgba(0,0,0,0.35) !important; font-size: 12px; }
[data-theme="light"] .settings-status { color: rgba(0,0,0,0.3) !important; font-size: 13px; margin-top: 8px; }

/* 规格卡片 */
[data-theme="light"] .spec-row-inline,
[data-theme="light"] .spec-row { color: rgba(0,0,0,0.55) !important; }
[data-theme="light"] .spec-row-inline .spec-tag,
[data-theme="light"] .spec-row .spec-tag { color: rgba(0,0,0,0.35) !important; }
[data-theme="light"] .spec-card-header { color: #6c5ce7 !important; }
[data-theme="light"] .spec-sep { background: rgba(0,0,0,0.08) !important; }

/* 生成模式切换 */
[data-theme="light"] .gen-mode-group { background: rgba(255,255,255,0.5) !important; border-color: rgba(0,0,0,0.06) !important; }
[data-theme="light"] .gen-mode-btn { color: rgba(0,0,0,0.45) !important; }
[data-theme="light"] .gen-mode-btn:hover { color: rgba(0,0,0,0.65) !important; }
[data-theme="light"] .gen-mode-btn.active { color: #6c5ce7 !important; background: rgba(255,255,255,0.7) !important; }

/* 数量步进器 */
[data-theme="light"] .count-stepper { background: rgba(255,255,255,0.5) !important; border-color: rgba(0,0,0,0.06) !important; }
[data-theme="light"] .step-btn { color: rgba(0,0,0,0.5) !important; }
[data-theme="light"] .step-btn:hover:not(:disabled) { background: rgba(0,0,0,0.04) !important; }

/* 卖点模块卡片 */
[data-theme="light"] .sell-card { background: rgba(255,255,255,0.4) !important; border-color: rgba(0,0,0,0.06) !important; }
[data-theme="light"] .sell-card:hover { background: rgba(255,255,255,0.6) !important; border-color: rgba(0,0,0,0.12) !important; }
[data-theme="light"] .sell-card.active { background: rgba(108,92,231,0.08) !important; border-color: #6c5ce7 !important; }
[data-theme="light"] .sell-card.active .sell-label,
[data-theme="light"] .sell-card.active .sell-emoji { color: #6c5ce7 !important; }
[data-theme="light"] .sell-label { color: rgba(0,0,0,0.55) !important; }

/* 卖点排序 */
[data-theme="light"] .sell-order-list { background: rgba(255,255,255,0.3) !important; border-color: rgba(0,0,0,0.04) !important; }
[data-theme="light"] .sell-order-item { background: rgba(255,255,255,0.4) !important; }
[data-theme="light"] .sell-order-label { color: rgba(0,0,0,0.55) !important; }
[data-theme="light"] .sell-order-count { color: rgba(0,0,0,0.45) !important; }
[data-theme="light"] .sell-order-minus,
[data-theme="light"] .sell-order-plus { color: rgba(0,0,0,0.45) !important; background: rgba(0,0,0,0.04) !important; }
[data-theme="light"] .sell-order-minus:hover:not(:disabled),
[data-theme="light"] .sell-order-plus:hover:not(:disabled) { background: rgba(108,92,231,0.15) !important; color: #6c5ce7 !important; }
[data-theme="light"] .sell-order-num { color: #6c5ce7 !important; }

/* 胶囊切换 */
[data-theme="light"] .capsule-toggle { background: rgba(255,255,255,0.5) !important; border-color: rgba(0,0,0,0.06) !important; }
[data-theme="light"] .capsule-btn { color: rgba(0,0,0,0.45) !important; }
[data-theme="light"] .capsule-btn:hover { color: rgba(0,0,0,0.6) !important; background: rgba(0,0,0,0.03) !important; }
[data-theme="light"] .capsule-btn.active { color: #1d1d1f !important; background: rgba(255,255,255,0.7) !important; }

/* 任务卡片 */
[data-theme="light"] .task-card-item { background: rgba(255,255,255,0.35) !important; border-color: rgba(108,92,231,0.15) !important; }
[data-theme="light"] .task-badge { color: #6c5ce7 !important; }
[data-theme="light"] .task-platform { color: rgba(0,0,0,0.45) !important; }
[data-theme="light"] .meta-val { color: rgba(0,0,0,0.55) !important; }
[data-theme="light"] .prompt-text,
[data-theme="light"] .modules-text { color: rgba(0,0,0,0.55) !important; }

/* 空结果占位 */
[data-theme="light"] .result-placeholder { color: rgba(0,0,0,0.2) !important; }
[data-theme="light"] .result-item-empty { background: rgba(0,0,0,0.03) !important; border-color: rgba(0,0,0,0.12) !important; }

/* 分发提示 */
[data-theme="light"] .sell-distribute-hint { color: rgba(0,0,0,0.4) !important; border-color: rgba(0,0,0,0.04) !important; background: rgba(255,255,255,0.3) !important; }

/* 设置状态文字 */
[data-theme="light"] .studio-topbar { border-bottom-color: rgba(0,0,0,0.04) !important; }

/* 参考图堆叠 */
[data-theme="light"] .ref-thumb { border-color: rgba(0,0,0,0.08) !important; }

/* 等待生成动画 */
[data-theme="light"] .wa-circle { background: rgba(255,255,255,0.6) !important; }
[data-theme="light"] .task-card-delete { color: rgba(0,0,0,0.4) !important; }

/* ═══ 移动端适配 ═══ */
@media (max-width: 768px) {
  .result-grid { padding: 0 4px !important; gap: 8px !important; }
  .result-row { grid-template-columns: repeat(2, 1fr) !important; gap: 8px !important; }
  .result-row.row-has-task .task-card-item { grid-column: 1 / -1 !important; }
  .form-grid-2col { grid-template-columns: 1fr !important; }
  .sell-point-grid { display: flex !important; flex-wrap: nowrap !important; overflow-x: auto !important; gap: 8px !important; padding-bottom: 4px !important; scroll-snap-type: x mandatory; -webkit-overflow-scrolling: touch; }
  .sell-point-grid .sell-card { flex: 0 0 auto !important; scroll-snap-align: start; min-width: 80px; }
  .sell-point-grid .sell-card.active { border-color: var(--accent) !important; }
  .sell-order-list { display: flex !important; overflow-x: auto !important; gap: 6px !important; flex-wrap: nowrap !important; padding: 4px 0 !important; }
  .sell-order-item { flex: 0 0 auto !important; min-width: 120px; }
  .task-card-meta { grid-template-columns: 1fr 1fr !important; }
  .res-btns { flex-wrap: wrap !important; }
  .result-btn { padding: 6px 10px !important; font-size: 11px !important; }
  .result-actions { opacity: 1 !important; position: static !important; padding: 6px 4px 4px !important; gap: 4px !important; flex-wrap: wrap !important; }
  .result-actions .result-btn { flex: 1; min-width: 0; font-size: 11px !important; padding: 5px 6px !important; }
  .result-image-wrap { display: flex; flex-direction: column; overflow: visible !important; }
  .result-item-empty { min-height: 72px !important; aspect-ratio: 2/1 !important; overflow: visible !important; }
  .result-placeholder { font-size: 10px !important; }
  .result-item:hover { transform: none !important; box-shadow: none !important; }
  .wa-circle { width: 32px !important; height: 32px !important; }
  .wa-num { font-size: 13px !important; }
  .wa-sweep { mask-size: 120px 120px !important; -webkit-mask-size: 120px 120px !important; }
  .wa-overlay { border-radius: 12px !important; }
  .task-card { padding: 12px 14px 10px !important; gap: 6px !important; }
  .task-card-meta { gap: 4px 12px !important; }
  .task-card-header { gap: 6px !important; }
  .task-badge { font-size: 11px !important; padding: 2px 8px !important; }
  .task-platform { font-size: 11px !important; }
  .meta-item { font-size: 11px !important; gap: 3px !important; }
  .meta-lbl { font-size: 9px !important; }
  .meta-val { font-size: 11px !important; }
  .task-card-prompt { font-size: 11px !important; padding: 8px 10px !important; }
  .task-modules { font-size: 11px !important; padding: 8px 10px !important; }
  .prompt-text { -webkit-line-clamp: 3 !important; }
  .modules-text { -webkit-line-clamp: 3 !important; }
  .task-card-actions { padding-top: 8px !important; margin-top: 6px !important; }
  .task-card-actions .result-btn { font-size: 12px !important; padding: 6px 10px !important; }
  .ref-thumb { width: calc(50% - 2px) !important; min-width: 40px !important; max-width: 80px !important; aspect-ratio: 1 !important; }
  .ref-more { font-size: 10px !important; }
  .studio-page { padding-top: 60px !important; }
  .studio-topbar { display: none !important; }
  .studio-body { padding-bottom: 56px !important; }
  .studio-config-scroll { padding-bottom: 70px !important; }
  .btn-generate { position: fixed !important; bottom: 56px; left: 50%; transform: translateX(-50%); width: calc(100% - 32px); max-width: 400px; z-index: 90; border-radius: 9999px !important; padding: 14px 20px !important; font-size: 15px !important; box-shadow: 0 4px 20px rgba(124,58,237,.3) !important; }
  .floating-pills { display: none !important; }
}

/* ─── 平台风格提示 ─── */
.style-hint {
  margin-top: 8px; padding: 8px 12px; border-radius: 8px;
  background: rgba(124,58,237,.08); border: 1px solid rgba(124,58,237,.15);
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  font-size: 12px; color: rgba(255,255,255,.6);
  transition: all .2s;
}
.style-hint:hover { background: rgba(124,58,237,.12); border-color: rgba(124,58,237,.25); }
.style-hint-icon { flex-shrink: 0; }
.style-hint-text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.style-hint-btn {
  flex-shrink: 0; padding: 2px 10px; border-radius: 9999px;
  background: rgba(124,58,237,.2); color: #c4a0ff; font-size: 11px;
}
.style-hint--expanded {
  flex-direction: column; align-items: stretch; cursor: default;
}
.style-hint-header {
  display: flex; align-items: center; gap: 8px; font-size: 12px; color: rgba(255,255,255,.7);
}
.style-hint-close {
  margin-left: auto; width: 20px; height: 20px; border-radius: 50%;
  border: none; background: rgba(255,255,255,.08); color: rgba(255,255,255,.4);
  cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 11px;
}
.style-hint-body {
  font-size: 12px; line-height: 1.6; color: rgba(255,255,255,.5); margin: 0;
}
.style-hint-apply {
  align-self: flex-end; padding: 4px 16px; border-radius: 9999px;
  border: none; background: rgba(124,58,237,.3); color: #c4a0ff;
  font-size: 12px; font-weight: 500; cursor: pointer;
  transition: all .2s;
}
.style-hint-apply:hover { background: rgba(124,58,237,.45); color: #fff; }

/* 浅色模式适配 */
[data-theme="light"] .style-hint { color: rgba(0,0,0,.6); }
[data-theme="light"] .style-hint-text { color: rgba(0,0,0,.55); }
[data-theme="light"] .style-hint-header { color: rgba(0,0,0,.55); }
[data-theme="light"] .style-hint-body { color: rgba(0,0,0,.45); }
[data-theme="light"] .style-hint-close { background: rgba(0,0,0,.06); color: rgba(0,0,0,.35); }

/* ═══ 行内汉堡菜单 ═══ */
.inline-pills { display: flex; gap: 6px; flex-shrink: 0; }
.pill-wrap { position: relative; }
.pill-btn { padding: 10px 16px; border-radius: 9999px; border: 1px solid var(--border); background: rgba(255,255,255,.06); color: var(--text-dim); font-size: 12px; cursor: pointer; transition: all .2s; white-space: nowrap; }
.pill-btn:hover { background: rgba(255,255,255,.12); color: var(--text); }
.pill-label { }
.pill-dropdown { position: absolute; top: 100%; left: 0; margin-top: 6px; min-width: 140px; background: var(--surface-elevated); border: 1px solid var(--border); border-radius: 12px; padding: 6px; z-index: 50; box-shadow: 0 8px 32px rgba(0,0,0,.3); }
.pill-option { display: block; width: 100%; padding: 8px 12px; border-radius: 8px; border: none; background: transparent; color: var(--text-dim); font-size: 12px; cursor: pointer; text-align: left; transition: all .15s; }
.pill-option:hover { background: rgba(255,255,255,.08); color: var(--text); }
.pill-option.selected { background: rgba(124,58,237,.15); color: var(--accent); font-weight: 500; }
.pill-dropdown--count .pill-count-stepper { display: flex; align-items: center; gap: 8px; padding: 8px 12px; }
.pill-dropdown--count .step-btn { width: 28px; height: 28px; border-radius: 50%; border: 1px solid var(--border); background: rgba(255,255,255,.06); color: var(--text-dim); font-size: 14px; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.pill-dropdown--count .step-btn:hover { background: rgba(255,255,255,.12); }
.pill-dropdown--count .count-val { font-size: 14px; font-weight: 600; color: var(--text); min-width: 24px; text-align: center; }

[data-theme="light"] .pill-btn { background: rgba(0,0,0,.04); border-color: rgba(0,0,0,.08); color: rgba(0,0,0,.5); }
[data-theme="light"] .pill-btn:hover { background: rgba(0,0,0,.08); color: #1d1d1f; }
[data-theme="light"] .pill-dropdown { background: #fff; }
[data-theme="light"] .pill-option { color: rgba(0,0,0,.5); }
[data-theme="light"] .pill-option:hover { background: rgba(0,0,0,.04); color: #1d1d1f; }
[data-theme="light"] .pill-option.selected { background: rgba(108,92,231,.08); color: #6c5ce7; }
[data-theme="light"] .pill-dropdown--count .step-btn { background: rgba(0,0,0,.04); border-color: rgba(0,0,0,.08); color: rgba(0,0,0,.5); }
[data-theme="light"] .pill-dropdown--count .step-btn:hover { background: rgba(0,0,0,.08); }
[data-theme="light"] .pill-dropdown--count .count-val { color: #1d1d1f; }

/* ═══ 浮动菜单抽屉 ═══ */
.fp-menu-items { display: flex; flex-direction: column; gap: 4px; }
.fp-user-section { display: none; }

@media (min-width: 769px) {
  .fp-menu-items { display: contents; }
}

@media (max-width: 768px) {
  .studio-topbar { position: fixed; top: 12px; right: 12px; z-index: 100; }
  .floating-pills { position: static; width: auto; height: auto; }
  .floating-pills .menu-open-button { position: static; width: 36px; height: 36px; background: rgba(124,58,237,.2) !important; backdrop-filter: blur(8px); border-radius: 50%; display: flex; align-items: center; justify-content: center; transform: none !important; box-shadow: 0 2px 8px rgba(0,0,0,.2); }
  .floating-pills .menu-open-button .lines { position: static; }
  .floating-pills .menu-open-button .line-1 { transform: translateY(-5px); }
  .floating-pills .menu-open-button .line-2 { transform: none; }
  .floating-pills .menu-open-button .line-3 { transform: translateY(5px); }
  .floating-pills.open { position: fixed; inset: 0; z-index: 200; width: auto; height: auto; background: rgba(0,0,0,.5); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); display: flex; align-items: flex-start; justify-content: flex-start; border-radius: 0; }
  .floating-pills.open .menu-open-button { position: absolute; top: 12px; left: 12px; width: 36px; height: 36px; background: rgba(124,58,237,.2) !important; border-radius: 50%; display: flex; align-items: center; justify-content: center; z-index: 3; transform: none !important; }
  .floating-pills.open .menu-open-button .lines { position: static; }
  .floating-pills.open .menu-open-button .line-1 { transform: translateY(0) rotate(45deg); }
  .floating-pills.open .menu-open-button .line-2 { opacity: 0; }
  .floating-pills.open .menu-open-button .line-3 { transform: translateY(0) rotate(-45deg); }
  .floating-pills .fp-menu-items { display: none; }
  .floating-pills.open .fp-menu-items { display: flex; position: fixed; top: 0; left: 0; bottom: 0; width: 280px; background: var(--surface-elevated); padding: 20px; padding-top: 70px; gap: 4px; overflow-y: auto; }
  .fp-user-section { display: none; }
  .floating-pills.open .fp-user-section { display: flex; flex-direction: column; margin-top: auto; padding-top: 16px; border-top: 1px solid var(--border-light); gap: 12px; }
  .fp-credits-row { font-size: 14px; color: #ffd700; font-weight: 600; padding: 0 4px; }
  .fp-logout { width: 100%; padding: 10px; border-radius: 10px; border: 1px solid rgba(255,255,255,.1); background: transparent; color: var(--text-dim); font-size: 13px; cursor: pointer; transition: all .2s; }
  .fp-logout:hover { background: rgba(239,68,68,.1); border-color: rgba(239,68,68,.3); color: #ef4444; }
  .fp-logout:hover { background: rgba(239,68,68,.1); border-color: rgba(239,68,68,.3); color: #ef4444; }
  .floating-pills.open .menu-item { padding: 10px 12px; border-radius: 10px; background: transparent !important; color: var(--text-dim) !important; font-size: 14px; border: none !important; text-align: left; width: 100%; }
  .floating-pills.open .menu-item:hover { background: rgba(255,255,255,.06) !important; color: var(--text) !important; }
  .floating-pills.open .menu-item.active { background: rgba(124,58,237,.12) !important; color: var(--accent) !important; font-weight: 500; }
  .floating-pills.open .menu-icon { width: 20px; text-align: center; font-size: 16px; }
  .floating-pills.open .menu-label { font-size: 14px; }
}

[data-theme="light"] .floating-pills.open { background: rgba(0,0,0,.3); }
[data-theme="light"] .floating-pills.open .fp-menu-items { background: #fff; }
[data-theme="light"] .fp-logout { border-color: rgba(0,0,0,.1); color: rgba(0,0,0,.5); }
[data-theme="light"] .floating-pills.open .menu-item { color: rgba(0,0,0,.5) !important; }
[data-theme="light"] .floating-pills.open .menu-item:hover { background: rgba(0,0,0,.04) !important; color: #1d1d1f !important; }
[data-theme="light"] .floating-pills.open .menu-item.active { background: rgba(108,92,231,.08) !important; color: #6c5ce7 !important; }

/* Theme contract bridge for Studio controls and compact task cards. */
.studio-page .floating-pills .menu-item.active,.studio-page .source-btn.active,.studio-page .res-btn.active,.studio-page .sell-card.active,.studio-page .pill-option.selected,.studio-page .wp-chip.on{background:color-mix(in srgb,var(--ui-action,#2563EB) 14%,var(--ui-surface,#111827));border-color:color-mix(in srgb,var(--ui-action,#2563EB) 48%,transparent);color:var(--ui-link,#8AB4FF)}
.studio-page .floating-pills .menu-open-button:hover,.studio-page .sell-order-plus:hover:not(:disabled),.studio-page .style-hint:hover{background:color-mix(in srgb,var(--ui-action,#2563EB) 12%,var(--ui-surface,#111827));border-color:color-mix(in srgb,var(--ui-action,#2563EB) 44%,transparent)}
.studio-page .upload-zone:focus-visible,.studio-page .form-input:focus-visible{outline:2px solid var(--ui-focus,#8AB4FF);outline-offset:2px}
.studio-page .task-badge{font-size:var(--ui-font-notice,13px)!important;background:color-mix(in srgb,var(--ui-action,#2563EB) 12%,var(--ui-surface,#111827));border-color:color-mix(in srgb,var(--ui-action,#2563EB) 35%,transparent);color:var(--ui-link,#8AB4FF)}
.studio-page .task-platform,.studio-page .meta-item,.studio-page .task-card-prompt,.studio-page .task-modules,.studio-page .task-card-actions .result-btn{font-size:var(--ui-font-small,12px)!important}
.studio-page .meta-lbl{font-size:var(--ui-font-note,12px)!important;letter-spacing:0}
.studio-page .meta-val,.studio-page .prompt-text,.studio-page .modules-text{font-size:var(--ui-font-small,12px)!important;line-height:var(--ui-line-compact,1.4)}
.studio-page .ref-more,.studio-page .img-index-badge,.studio-page .img-group-tag{font-size:var(--ui-font-micro,11px)!important}
.studio-page .btn-start-wave{background:var(--ui-action,#2563EB)!important;color:var(--ui-on-action,#fff)!important;border-color:transparent!important}
.studio-page .btn-start-wave:hover{background:color-mix(in srgb,var(--ui-action,#2563EB) 82%,var(--ui-text,#172033))!important}
:global([data-theme="light"]) .studio-page .floating-pills .menu-item.active,
:global([data-theme="light"]) .studio-page .source-btn.active,
:global([data-theme="light"]) .studio-page .res-btn.active,
:global([data-theme="light"]) .studio-page .sell-card.active,
:global([data-theme="light"]) .studio-page .pill-option.selected,
:global([data-theme="light"]) .studio-page .wp-chip.on{background:color-mix(in srgb,var(--ui-action,#2563EB) 10%,#fff)!important;border-color:color-mix(in srgb,var(--ui-action,#2563EB) 45%,transparent)!important;color:var(--ui-link,#1D4ED8)!important}
:global([data-theme="light"]) .studio-page .task-badge{background:color-mix(in srgb,var(--ui-action,#2563EB) 9%,#fff);border-color:color-mix(in srgb,var(--ui-action,#2563EB) 28%,transparent);color:var(--ui-link,#1D4ED8)}
:global([data-theme="light"]) .studio-page .meta-lbl{color:var(--ui-muted,#536173)}
</style>
