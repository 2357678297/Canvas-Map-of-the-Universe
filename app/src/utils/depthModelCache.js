// Depth Studio 模型实例缓存（模块级单例）
//
// 为什么需要它：transformers.js 的 WebGPU 会话首次初始化要 40~170s
// （ORT Web 为整个 ViT 图编译 shader，实测 RTX 2060 约 43s，负载高时更久），
// 而 <script setup> 里的变量随组件实例销毁，导致每次关闭再打开面板都要重来一次。
// 放到模块作用域后，一次浏览器会话内只初始化一次，之后重开面板秒进。
export const depthModelCache = {
  TF: null,
  depthPipe: null,
  MPmod: null,
  poseLm: null,
  faceLm: null,
  posePairs: [],
  hostPick: null,
  depthAttempt: 0,
}

export function resetDepthModel() {
  try { depthModelCache.depthPipe?.dispose?.() } catch { /* ignore */ }
  depthModelCache.depthPipe = null
  depthModelCache.hostPick = null
}
