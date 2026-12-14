<template>
  <aside class="ds-right">
    <section class="ds-outliner">
      <h3>场景对象 <small>{{ s.entries.length }}</small></h3>
      <div class="ds-list">
        <div v-for="o in s.entries" :key="o.id" class="ds-object" :class="{selected:s.selected===o.id}" :data-model-state="o.modelId?s.modelState[o.modelId]:undefined" :aria-busy="o.modelId && s.modelState[o.modelId]==='loading'">
          <button :aria-pressed="s.selected===o.id" :title="o.name" @click="s.pick(o.id)"><Icon :name="o.type==='camera'?'camera':o.type==='actor'?'actor':'shape'"/><span>{{ o.name }}</span></button>
          <button v-if="o.type!=='camera'" :aria-label="'聚焦 '+o.name" title="聚焦" @click="s.focus(o.id)"><Icon name="focus"/></button>
          <button v-if="o.type!=='camera'" :aria-label="(o.visible?'隐藏 ':'显示 ')+o.name" :title="o.visible?'隐藏':'显示'" @click="s.edit(()=>o.visible=!o.visible)"><Icon :name="o.visible?'visible':'hidden'"/></button>
          <button :aria-label="(o.locked?'解锁 ':'锁定 ')+o.name" :title="o.locked?'解锁':'锁定'" @click="s.edit(()=>o.locked=!o.locked)"><Icon :name="o.locked?'lock':'unlock'"/></button>
        </div>
      </div>
    </section>
    <div class="ds-inspect-tabs">
      <button v-if="s.item" :aria-pressed="s.inspect==='对象'" @click="s.inspect='对象'">{{ cam?'机位':'对象' }}</button>
      <button v-if="actor" :aria-pressed="s.inspect==='姿势'" @click="s.inspect='姿势'">{{ s.dynamic?'动作':'姿势' }}</button>
      <button :aria-pressed="!s.item || s.inspect==='环境'" @click="s.inspect='环境'">环境</button>
    </div>
    <div class="ds-fields" :key="s.inspect + s.selected">
      <fieldset v-if="!s.item || s.inspect==='环境'" :disabled="s.locked">
        <label>环境预设<select :value="env.name" @change="s.setLook(looks.find(l=>l.name===$event.target.value))"><option v-if="env.name==='自定义'">自定义</option><option v-for="l in looks" :key="l.name">{{ l.name }}</option></select></label>
        <label>背景色<input type="color" :value="env.background" @change="s.env('background',$event.target.value)" /></label>
        <label>地面色<input type="color" :value="env.ground" @change="s.env('ground',$event.target.value)" /></label>
        <label>显示地面<input type="checkbox" :checked="env.groundVisible" @change="s.env('groundVisible',!env.groundVisible)"/></label>
        <label v-if="env.groundVisible">地面透明度<input type="number" min="0" max="100" :value="Math.round((1-env.groundOpacity)*100)" @change="s.env('groundOpacity',1-clamp($event.target.value,0,100)/100)"/>%</label>
        <label>网格辅助线<input type="checkbox" :checked="env.gridVisible" @change="s.env('gridVisible',!env.gridVisible)"/></label>
        <label>曝光<input type="number" min="0.1" max="4" step="0.05" :value="env.exposure" @change="s.env('exposure',clamp($event.target.value,.1,4))"/></label>
        <template v-for="[field,name] in [['key','主光'],['fill','补光'],['rim','轮廓光']]" :key="field">
          <h4>{{name}}</h4>
          <label>强度<input type="color" :aria-label="name+'颜色'" :value="env[field+'Color']" @change="s.env(field+'Color',$event.target.value)"/><input :aria-label="name+'强度'" type="number" min="0" max="12" step="0.1" :value="env[field]" @change="s.env(field,clamp($event.target.value,0,12))"/></label>
          <template v-if="field==='key'">
            <label>水平角<input type="number" step="5" :value="env.azimuth" @change="s.env('azimuth',clamp($event.target.value,-180,180))"/>°</label>
            <label>仰角<input type="number" step="5" :value="env.elevation" @change="s.env('elevation',clamp($event.target.value,0,90))"/>°</label>
            <label>投射阴影<input type="checkbox" :checked="env.shadows" @change="s.env('shadows',!env.shadows)"/></label>
          </template>
        </template>
      </fieldset>
      <template v-else-if="s.evaluated">
        <div class="ds-row ds-name">
          <input aria-label="对象名称" :value="s.item.name" maxlength="60" :disabled="s.locked||s.item.locked" @change="rename" />
          <button title="复制对象" aria-label="复制对象" :disabled="s.locked" @click="s.duplicate"><Icon name="copy"/></button>
          <button title="删除对象" aria-label="删除对象" :disabled="s.locked||s.item.locked||(cam&&s.scene.cameras.length===1)" @click="s.remove"><Icon name="trash"/></button>
        </div>
        <template v-if="s.item.type==='local-model'">
          <p v-if="s.modelState[s.item.modelId]==='missing'" class="ds-model-warning">本机缺少这个模型，重新选择原文件可恢复场景。</p>
          <p v-else>{{s.item.format.toUpperCase()}} · {{s.item.vertices.toLocaleString()}} 个顶点</p>
          <input ref="relink" hidden type="file" accept=".glb,.gltf,.fbx" @change="s.importModel($event,s.item)"/>
          <button v-if="s.modelState[s.item.modelId]==='missing'" class="ds-wide" :disabled="s.locked" @click="relink.click()">重新关联模型</button>
        </template>
        <button v-if="s.dynamic && !cam" class="ds-wide" :disabled="s.locked||s.item.locked||!s.item.visible||!s.ready" @click="s.beginPath('object')"><Icon name="path"/>{{actor?'绘制走位路径':'绘制移动路径'}}</button>
        <fieldset v-if="actor && s.inspect==='姿势'" :disabled="s.locked||s.item.locked">
          <template v-if="s.dynamic">
            <h4>在第 {{ s.frame }} 帧添加动作</h4>
            <label>动作<select v-model="s.clip.name"><option v-for="a in actions" :key="a">{{a}}</option></select></label>
            <label>片段时长<input type="number" v-model.number="s.clip.seconds" min=".25" max="15" step=".25"/>秒</label>
            <label>速度<select v-model.number="s.clip.speed"><option v-for="v in [.5,1,1.5,2]" :key="v" :value="v">{{v}}×</option></select></label>
            <button class="ds-wide" @click="s.addAction"><Icon name="add"/>加入时间轴</button>
            <div v-for="c in s.tl.clips.filter(c=>c.objectId===s.item.id)" :key="c.id" class="ds-row"><button @click="s.seek(c.startFrame)">{{ c.name }} · {{ c.startFrame }}–{{ c.endFrame-1 }} 帧</button><button :aria-label="'移除动作 '+c.name" @click="s.edit(()=>s.tl.clips.splice(s.tl.clips.indexOf(c),1))"><Icon name="trash"/></button></div>
          </template>
          <h4>预设姿势</h4>
          <div class="ds-choices"><button v-for="(_,name) in poses" :key="name" @click="s.pose(name)">{{name}}</button></div>
          <h4>关节角度 · °</h4>
          <label v-for="(label,k) in joints" :key="k">{{label}}<input type="range" :aria-label="label" :min="k.endsWith('Knee')||k.endsWith('Elbow')?0:-90" :max="k.endsWith('Arm')?180:140" :value="s.item.pose[k] || 0" @change="s.change('pose',{...s.item.pose,[k]:Number($event.target.value)})"/><output>{{s.item.pose[k]||0}}</output></label>
        </fieldset>
        <fieldset v-else :disabled="s.locked||s.item.locked">
          <div v-for="field in cam?cameraFields:objectFields" :key="field" class="ds-prop">
            <div class="ds-prop-title">{{ names[field] }}
              <button v-if="s.dynamic" class="ds-key" :aria-label="names[field]+'关键帧'" :title="names[field]+'关键帧'" :aria-pressed="hasKey(s.tl,s.item.id,field,s.frame)" @click="s.key(field)"><Icon name="diamond"/></button>
            </div>
            <div v-if="typeof s.evaluated[field]==='object'" class="ds-axis">
              <label v-for="k in axes" :key="k">{{k.toUpperCase()}}<input type="number" :aria-label="names[field]+' '+k.toUpperCase()" :step="field==='rotation'?5:.1" :value="round(s.evaluated[field][k])" @change="s.setAxis(field,k,$event)"/></label>
            </div>
            <label v-else><input type="range" :aria-label="names[field]" :min="field==='fov'?10:-180" :max="field==='fov'?110:180" :value="s.evaluated[field]" @change="s.change(field,Number($event.target.value))"/><output>{{round(s.evaluated[field])}}°</output></label>
          </div>
          <template v-if="cam">
            <label>等效焦距<output>{{(12/Math.tan(s.evaluated.fov*Math.PI/360)).toFixed(1)}} mm</output></label>
            <button class="ds-wide" :disabled="s.view!=='free'" @click="s.applyView">应用当前视角</button>
          </template>
          <template v-else>
            <template v-if="s.item.dimensions"><h4>模型尺寸 · 米</h4>
              <div class="ds-axis"><label v-for="(k,i) in axes" :key="k">{{['宽','高','深'][i]}}<input type="number" min=".01" step=".1" :value="s.item.dimensions[k]" @change="s.setAxis('dimensions',k,$event)"/></label></div>
            </template>
            <h4>材质</h4><label>颜色<input type="color" :value="s.item.color" @change="s.change('color',$event.target.value)"/></label>
            <label>不透明度<input type="range" :value="s.item.opacity*100" @change="s.change('opacity',Number($event.target.value)/100)"/><output>{{Math.round(s.item.opacity*100)}}%</output></label>
          </template>
        </fieldset>
      </template>
    </div>
  </aside>
</template>
<script setup>
import {computed,ref} from 'vue'
const relink=ref()
import {actions,poses,joints,axes,looks,clamp,cameraFields,objectFields,hasKey} from './document.js'
import Icon from './Icon.vue'
const {s}=defineProps({s:Object})
const cam=computed(()=>s.item?.type==='camera'), actor=computed(()=>s.item?.type==='actor'), env=computed(()=>s.scene.environment)
const round = n => +n.toFixed(3)
const names={position:'位置 · 米',rotation:'旋转 · °',scale:'缩放',target:'注视点 · 米',fov:'视野',roll:'画面倾斜'}
function rename(e) {const name=e.target.value.trim()||s.item.name; e.target.value=name; s.change('name',name)}
</script>
