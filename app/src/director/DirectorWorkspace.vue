<template>
  <Teleport to="body">
    <dialog ref="dialog" class="ds-shell" :data-skin="theme" aria-label="3D 导演台" @cancel.prevent="s.requestClose" @keydown="s.handleKey" @keyup.stop @paste.stop @drop.stop.prevent @contextmenu.prevent>
      <header class="ds-bar">
        <button aria-label="返回画布" title="返回画布 · Esc" :disabled="!!s.busy" @click="s.requestClose"><Icon name="back"/><b>导演台</b></button>
        <span class="ds-status" role="status">{{s.busy || (s.changed?'未保存':'已保存')}}</span>
        <button aria-label="撤销" title="撤销 · Ctrl Z" :disabled="s.locked||!s.past.length" @click="s.undo()"><Icon name="undo"/></button>
        <button aria-label="重做" title="重做 · Ctrl Shift Z" :disabled="s.locked||!s.future.length" @click="s.undo(true)"><Icon name="redo"/></button>
        <div class="ds-modes"><button v-for="(label,mode) in {staging:'静态预演',performance:'动态预演'}" :key="mode" :aria-pressed="s.doc.workspace===mode" :disabled="!!s.move||!!s.busy" @click="s.doc.workspace!==mode && s.show('bridge')">{{label}}</button></div>
        <button title="快捷键" aria-label="快捷键" @click="s.show('help')"><Icon name="help"/></button>
        <button :title="s.sequence.audition?'请先确认加入动作，再保存导演台':'保存 · Ctrl S'" :disabled="!!s.busy||!!s.move" @click="s.save()">保存</button>
        <button :disabled="s.locked" title="场景快照与本机历史" @click="s.show('scenes')">场景快照</button>
        <button @click="s.show('media')">镜头素材{{s.media.length?' '+s.media.length:''}}</button>
        <button v-if="s.dynamic" class="ds-secondary" :disabled="!s.ready||!!s.move||!!s.busy||!!s.pendingMedia" @click="s.show('export')"><Icon name="export"/>导出视频</button>
        <button class="ds-primary" :disabled="!s.ready||!!s.move||!!s.busy||!!s.pendingMedia" @click="s.makeMedia()"><Icon name="capture"/>拍摄</button>
      </header>
      <main class="ds-editor" :class="{'ds-cinema':cinema && !s.path,'ds-path-editor':!!s.path}">
        <aside v-show="!cinema && !s.path" class="ds-assets">
          <h3>资产</h3>
          <nav aria-label="资产分类">
            <button v-for="(glyph,label) in tabs" :key="label" :aria-pressed="s.tab===label" @click="s.tab=label;s.filter='' "><Icon :name="glyph"/>{{label}}</button>
          </nav>
          <div v-if="s.tab==='机位' && s.dynamic" class="ds-inspect-tabs"><button :aria-pressed="!movesTab" @click="movesTab=false">机位</button><button :aria-pressed="movesTab" @click="movesTab=true">运镜</button></div>
          <input v-if="s.tab!=='背景'" v-model="s.filter" type="search" :placeholder="'搜索'+(motions?'运镜':s.tab)" :aria-label="'搜索'+s.tab"/>
          <template v-if="s.tab==='物体'">
            <input ref="modelInput" type="file" accept=".glb,.gltf,.fbx" hidden @change="s.importModel($event)"/>
            <button class="ds-wide ds-import" :disabled="s.locked||!s.ready" @click="modelInput.click()"><Icon name="add"/>导入模型</button>
            <p class="ds-model-note">GLB、内嵌 glTF、二进制 FBX · 最大 100 MB。保存在本机，换设备需重新关联。</p>
          </template>
          <template v-if="s.tab==='角色'">
            <input ref="rigFile" type="file" accept=".fbx" hidden @change="s.catalog.loadFile($event,'rig')"/>
            <button class="ds-wide ds-import" :disabled="s.locked||!s.ready" @click="rigFile.click()"><Icon name="add"/>导入角色</button>
            <p class="ds-model-note">Mixamo 蒙皮 FBX · 最大 100 MB</p>
          </template>
          <div class="ds-library">
            <template v-if="s.tab==='背景'">
              <div class="ds-choices ds-looks">
                <button v-for="look in looks" :key="look.name" :aria-pressed="env.name===look.name" @click="s.setLook(look);s.inspect='环境'"><i :style="{background:`radial-gradient(ellipse at 30% 15%,${look.keyColor},${look.background} 72%)`}"></i>{{look.name}}</button>
              </div>
              <h4>背景图片</h4>
              <input ref="fileInput" type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" @change="s.uploadBackground"/>
              <button class="ds-wide" :disabled="s.locked" @click="fileInput.click()"><Icon name="add"/>从本机选择</button>
              <template v-if="env.backgroundId">
                <img class="ds-backdrop" alt="当前背景" :src="assetUrl(env.backgroundId)"/>
                <label>全景背景<input type="checkbox" :checked="env.panorama" @change="s.env('panorama',!env.panorama)"/></label>
                <label v-if="env.panorama">水平旋转<input type="range" min="-180" max="180" :value="env.angle||0" @change="s.env('angle',Number($event.target.value))"/></label>
                <button class="ds-wide" @click="s.env('backgroundId','')">移除背景</button>
              </template>
              <h4 v-if="images.length">画布图片</h4>
              <div class="ds-choices"><button v-for="(image,i) in images" :key="i" :title="image.title" @click="s.env('backgroundId',image.id)"><img :src="image.url" :alt="image.title"/></button></div>
            </template>
            <template v-else-if="s.tab==='机位'">
              <template v-if="motions">
                <button v-for="m in pathModes.filter(m=>m.name.includes(s.filter.trim()))" :key="m.id" :disabled="s.locked||!s.ready" class="ds-path-mode" :aria-label="m.name" @click="s.beginPath(m.id)">
                  <Icon name="path"/><span>{{m.name}}<small>{{m.hint}}</small></span>
                </button>
                <h4>运镜预设</h4>
              </template>
              <p v-else class="ds-hint">选中主体，再添加构图机位。</p>
              <div class="ds-choices"><button v-for="label in (motions?moves:framing).filter(v=>v.includes(s.filter))" :key="label" :disabled="s.locked||!s.ready" @click="motions?s.previewMove(label):s.addCamera(label)">{{label}}</button></div>
            </template>
            <div v-else class="ds-choices ds-models">
              <button v-for="asset in filtered" :key="asset.label" :disabled="s.locked||!s.ready" @click="s.add(asset)"><img v-if="s.thumbs[asset.label]" :src="s.thumbs[asset.label]" alt=""/><span>{{asset.label}}</span></button>
            </div>
            <p v-if="s.filter&&!filtered.length&&s.tab!=='机位'" class="ds-hint">没有匹配的资产</p>
          </div>
        </aside>
        <section class="ds-view" :class="{'ds-split':split}" :style="{'--split':splitWidth+'%'}">
          <ViewDivider v-if="split" v-model="splitWidth"/>
          <canvas ref="canvas" class="ds-stage" tabindex="0" aria-label="3D 导演视口"/>
          <div v-if="s.path && !s.movePlan" class="ds-float ds-path-tools">
            <button @click="s.overhead"><Icon name="focus"/>俯视</button><button @click="s.resetView">透视</button>
          </div>
          <div class="ds-float ds-tools" v-if="s.view!=='shot' && !s.path">
            <button v-for="(label,k) in tools" :key="k" :aria-label="label" :title="k==='rotate' && s.facing?'关闭沿路径自动转向后可手动旋转':label" :disabled="k==='rotate' && s.facing" :aria-pressed="s.tool===k && !(k==='rotate' && s.facing)" @click="s.tool=k"><Icon :name="k"/></button>
            <button aria-label="落到地面" title="落到地面 · G" :disabled="!s.item||s.item.type==='camera'||s.item.locked||s.locked" @click="s.change('position',{...s.evaluated.position,y:0})"><Icon name="ground"/></button>
            <button aria-label="重置视角" title="重置视角" @click="s.resetView"><Icon name="focus"/></button>
          </div>
          <section v-show="s.view!=='shot' && (!s.path || s.movePlan)" class="ds-monitor" :class="{collapsed}">
            <div class="ds-row"><select aria-label="监看机位" :value="s.source==='cuts'?'cuts':s.preview.cameraId" :disabled="s.locked" @change="s.setCamera($event.target.value)"><option v-if="s.tl?.cameraCutTrack.length" value="cuts">分镜编排</option><option v-for="cam in s.preview.cameras" :key="cam.id" :value="cam.id">{{cam.name}}</option></select>
              <button v-if="!split" :aria-label="collapsed?'展开监看':'收起监看'" :title="collapsed?'展开监看':'收起监看'" @click="collapsed=!collapsed">{{collapsed?'+':'−'}}</button>
            </div>
            <button v-show="!collapsed||split" class="ds-feed" aria-label="放大机位画面" @click="s.view='shot'"><canvas ref="monitor"/></button>
          </section>
          <div v-if="!s.path && !s.scene.objects.length && s.view==='free' && s.ready && !env.backgroundId" class="ds-start"><b>从一个主体开始</b><span>在左侧添加角色或物体，拖动视口调整构图</span></div>
          <div class="ds-foot" v-if="!s.path || s.movePlan">
            <div class="ds-float"><button :aria-pressed="s.view==='free'" @click="s.view='free'">导演视角</button><button v-if="!s.path" :aria-pressed="split" @click="s.view='split'">分屏</button><button :aria-pressed="s.view==='shot'" @click="s.view='shot'">机位画面</button></div>
            <div class="ds-float"><select aria-label="画幅比例" :value="s.scene.aspectRatio" :disabled="s.locked" @change="setRatio"><option v-for="ratio in ratios" :key="ratio">{{ratio}}</option></select>
              <button v-if="!s.path" :aria-label="cinema?'显示面板':'隐藏面板'" :title="cinema?'显示面板':'隐藏面板'" @click="cinema=!cinema"><Icon name="scale"/></button>
            </div>
          </div>
          <div v-if="s.sequence.audition" class="ds-move ds-float ds-action-preview" aria-label="动作预览">
            <strong :title="s.sequence.audition.name">{{s.sequence.audition.name}}</strong>
            <output>{{s.sequence.audition.startFrame}}–{{s.sequence.audition.endFrame-1}} 帧</output>
            <button :disabled="!!s.keyDrag" @click="s.play">{{s.playing?'暂停预览':'播放预览'}}</button><button :disabled="!!s.keyDrag" @click="s.finishMove(false)">取消预览</button><button class="ds-primary" :disabled="!!s.keyDrag" @click="s.finishMove(true)">确认加入</button>
          </div>
          <div v-else-if="s.move && !s.path" class="ds-move ds-float">
            <strong>{{s.move.label}} · {{s.move.start}}–{{s.move.end}} 帧</strong>
            <label>幅度<select v-model.number="s.move.strength" @change="s.previewMove(s.move.label)"><option v-for="n in [.5,1,1.5]" :key="n" :value="n">{{n}}×</option></select></label>
            <label>结束帧<input type="number" :min="s.move.start+1" :max="s.tl.durationFrames-1" :value="s.move.end" @change="setEnd"/></label>
            <span v-if="s.movePlan.replaced">将替换 {{s.movePlan.replaced}} 个通道键</span>
            <button @click="s.finishMove(false)">取消</button><button class="ds-primary" @click="s.finishMove(true)">写入时间轴</button>
          </div>
          <div v-if="!s.popup && (s.info||s.error||s.pendingMedia||missing||s.busy==='正在导入模型')" class="ds-message" role="status">{{s.error||s.info||(missing?'本机缺少模型，请在对象属性中重新关联。':s.busy)}}
            <button v-if="missing && !s.move && !s.busy" @click="s.pick(missing.id);cinema=false">选择模型</button>
            <button v-if="s.pendingMedia && !s.busy" @click="s.makeMedia(false,true)">重试保存</button>
            <button v-if="s.error && !s.pendingMedia" aria-label="关闭提示" @click="s.error='' "><Icon name="close"/></button>
          </div>
        </section>
        <PathEditor v-if="s.path" :s="s"/>
        <Inspector v-else v-show="!cinema" :s="s"/>
      </main>
      <Timeline v-if="s.dynamic" :s="s"/>
      <dialog ref="panel" class="ds-dialog" :class="{'ds-gallery':s.popup==='media'}" :aria-label="title" @cancel.prevent.stop="s.dismiss">
        <header class="ds-row"><h2>{{title}}</h2><button v-if="s.popup!=='restore'" aria-label="关闭弹窗" :disabled="!!s.busy" @click="s.dismiss"><Icon name="close"/></button></header>
        <template v-if="s.popup==='character' && s.catalog.pendingRig">
          <label>角色名称<input v-model="s.catalog.pendingRig.label" maxlength="60"/></label>
          <label>身高（米）<input type="number" v-model.number="s.catalog.pendingRig.targetHeight" min=".1" max="100" step=".01"/></label>
          <p>{{s.catalog.pendingRig.rig.root}} · {{s.catalog.pendingRig.rig.bones}} 根骨骼 · {{s.catalog.pendingRig.rig.meshes}} 个蒙皮网格 · {{s.catalog.pendingRig.rig.materials}} 个材质</p>
          <p>按身高等比缩放并贴地。模型保存在本机，换设备需重新关联。</p>
          <footer><button @click="s.dismiss">取消</button><button class="ds-primary" @click="s.catalog.acceptRig">添加角色</button></footer>
        </template>
        <template v-if="s.popup==='animation'">
          <label>动作片段<select v-model.number="s.catalog.stackIndex"><option v-for="(m,i) in s.catalog.animationFiles" :key="i" :value="i">{{m.name}} · {{m.duration.toFixed(2)}} 秒</option></select></label>
          <p>动作数据保存在本机。将动作加入时间轴后，可选择是否保留原始走位。</p>
          <footer><button @click="s.dismiss">取消</button><button class="ds-primary" :disabled="!!s.busy" @click="s.catalog.acceptMotion">加入我的动作</button></footer>
        </template>
        <SceneSnapshots v-if="s.popup==='scenes'" :s="s"/>
        <template v-if="s.popup==='bridge'">
          <p>{{s.dynamic?'定格当前帧会替换静态场景、姿势和机位，保留动态时间轴。':'复制场景会替换动态场景、灯光和机位，保留已有时间轴。静态姿势留在本页。'}}</p>
          <p v-if="!s.dynamic">新建空白预演会先保存原动态场景快照，已拍摄素材保留。</p>
          <footer><button v-if="!s.dynamic" @click="s.switchMode('empty')">新建空白预演</button><button @click="s.switchMode(false)">不同步，直接切换</button><button class="ds-primary" @click="s.switchMode(true)">{{s.dynamic?'定格当前帧':'复制场景'}}</button></footer>
        </template>
        <template v-if="s.popup==='exit'">
          <p>{{s.pendingMedia?'还有未入库的镜头。请返回重试，放弃后将丢失本次未保存的内容。':'保存后，下次打开这个节点可继续编辑。'}}</p>
          <footer><button @click="s.discard" :disabled="!!s.busy">放弃更改</button><button @click="s.dismiss" :disabled="!!s.busy">继续编辑</button><button v-if="!s.pendingMedia" class="ds-primary" :disabled="!!s.busy" @click="s.save(true)">保存并返回</button></footer>
        </template>
        <template v-if="s.popup==='restore'">
          <p v-if="bridge.draftConflict">此草稿基于较早的画布版本。恢复后可先比较，再决定是否保存。保存会替换当前节点，撤销可回到打开时的内容。</p>
          <p v-else>发现此节点上次未保存的编辑。恢复后可继续修改，保存时会更新画布。</p>
          <footer><button @click="s.recover(false)">丢弃草稿</button><button class="ds-primary" @click="s.recover(true)">恢复草稿</button></footer>
        </template>
        <template v-if="s.popup==='export'">
          <fieldset :disabled="!!s.busy">
            <label>镜头来源<select v-model="s.exportOptions.source"><option value="camera">{{s.scene.cameras.find(c=>c.id===s.scene.cameraId)?.name}}</option><option value="cuts" :disabled="!s.tl.cameraCutTrack.length">分镜编排</option></select></label>
            <label>清晰度<select v-model.number="s.exportOptions.longEdge"><option :value="1280">标准 · 长边 1280 px</option><option :value="1920">高清 · 长边 1920 px</option></select></label>
            <label>帧率<select v-model.number="s.exportOptions.fps"><option v-for="v in [24,25,30,50,60]" :key="v" :value="v">{{v}} FPS</option></select></label>
            <label>简化角色外形<input v-model="s.exportOptions.simple" type="checkbox"/></label>
          </fieldset>
          <p>H.264 / MP4 · {{s.shotSize.width}} × {{s.shotSize.height}} · {{s.duration.toFixed(2)}} 秒<br/>仅导出机位画面，隐藏网格和控制点。</p>
          <progress v-if="s.busy" :value="s.progress" max="100"/>
          <footer><button v-if="s.busy==='正在编码'" @click="s.cancelExport">取消导出</button><button v-if="s.pendingMedia && !s.busy" class="ds-primary" @click="s.makeMedia(true,true)">重试保存</button><button v-else class="ds-primary" :disabled="!!s.busy" @click="s.makeMedia(true)">{{s.busy ? `${s.busy} ${s.progress}%`:'开始导出'}}</button></footer>
        </template>
        <ShotGallery v-if="s.popup==='media'" :s="s" :bridge="bridge"/>
        <template v-if="s.popup==='help'">
          <p>拖动旋转视角，右键平移，滚轮缩放。点选对象后，用手柄或右侧数值精调。</p>
          <dl><template v-for="(v,k) in shortcuts" :key="k"><dt>{{k}}</dt><dd>{{v}}</dd></template></dl>
        </template>
        <p v-if="s.popup && s.error" class="ds-error" role="alert">{{s.error}}</p>
      </dialog>
    </dialog>
  </Teleport>
</template>
<script setup>
import { reactive, ref, computed, watch } from 'vue'
import { useDirector } from './useDirector.js'
import { actors, shapes, looks, moves, framing, ratios, clamp } from './document.js'
import Icon from './Icon.vue'
import Inspector from './Inspector.vue'
import Timeline from './Timeline.vue'
import PathEditor from './PathEditor.vue'
import SceneSnapshots from './SceneSnapshots.vue'
import ShotGallery from './ShotGallery.vue'
import ViewDivider from './ViewDivider.vue'
import { pathModes } from './paths.js'
import './director.css'
const rigFile=ref()
const {bridge,theme}=defineProps({bridge:Object,theme:String})
const emit=defineEmits(['close'])
const session=useDirector(bridge,()=>emit('close'))
const {dialog,panel,canvas,monitor}=session
const s=reactive(session), cinema=ref(false), collapsed=ref(false), movesTab=ref(false), fileInput=ref(), modelInput=ref()
const splitWidth=ref(52), split=computed(()=>s.view==='split'&&!s.path)
const tabs={角色:'actor',物体:'shape',背景:'image',机位:'camera'}
const tools={select:'选择 · 0',translate:'移动 · 1',rotate:'旋转 · 2',scale:'缩放 · 3'}
const shortcuts={'选择 / 移动 / 旋转 / 缩放':'0 / 1 / 2 / 3','移动 / 升降':'W A S D / E Q','转动 / 视野':'I J K L / − +','落地 / 复制 / 删除':'G / Ctrl D / Del','播放 / 逐帧':'空格 / ← →','撤销 / 重做':'Ctrl Z / Ctrl Shift Z','时间轴多选':'Shift + 单击或框选','移动选区':'Alt + ← / →','吸附播放头或切点':'拖动时按 Alt','复制 / 粘贴 / 副本':'Ctrl C / V / D','保存 / 返回':'Ctrl S / Esc'}
const motions=computed(()=>s.dynamic && movesTab.value)
const title=computed(()=>({character:'导入角色',animation:'导入骨骼动作',scenes:'场景快照',bridge:s.dynamic?'切换到静态预演':'切换到动态预演',media:'镜头素材',exit:'保存导演台更改？',restore:'恢复本地草稿？',help:'视口与快捷键',export:'导出视频'})[s.popup]||'导演台')
const env=computed(()=>s.scene.environment), images=computed(()=>bridge.images())
const missing=computed(()=>s.scene.objects.find(o=>o.modelId && o.visible && s.modelState[o.modelId]==='missing'))
const filtered=computed(()=>(s.tab==='角色'?actors:shapes).filter(asset=>asset.label.includes(s.filter.trim())))
watch(()=>[s.ready,s.tab],()=>{ if(s.ready && ['角色','物体'].includes(s.tab)) s.drawThumbs(s.tab==='角色'?actors:shapes) },{flush:'post'})
function setRatio(e) {const value=e.target.value;s.edit(()=>s.scene.aspectRatio=value)}
function setEnd(e) {s.move.end=Math.round(clamp(e.target.value,s.move.start+1,s.tl.durationFrames-1));s.previewMove(s.move.label)}
const assetUrl=id=>`/api/canvas/images/${encodeURIComponent(id)}`
</script>
