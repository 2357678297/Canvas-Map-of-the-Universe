/**
 * 自动生成：托管平台公开 schema（Replicate 模型页输入定义）
 * 抓取时间 2026-12-10。不要手改本文件——重新运行生成脚本覆盖。
 * 只收 enum / min-max 明确的字段；模糊值（match_input_image、custom、Not set）已剔除。
 */

const entry = (id, category, source, match, spec, note, releasedAt) => ({
  id, category, match, spec, source, note, releasedAt,
  verifiedAt: '2026-12-10',
  confidence: 'platform-schema',
})

export const PLATFORM_SCHEMA_RULES = [
  entry("veo-3.1", "video", "https://replicate.com/google/veo-3.1/api/schema", /veo[-_. ]?3[-_. ]?1/i, { ratios: ["16:9","9:16"], resolutions: ["720p","1080p"], duration: {"min":4,"max":8,"default":8} }, "Replicate schema · google/veo-3.1", ''),
  entry("kling-2.6", "video", "https://replicate.com/kwaivgi/kling-v2.6/api/schema", /kling[-_. ]?v?2[.\-_ ]?6/i, { ratios: ["16:9","9:16","1:1"], duration: {"min":5,"max":10,"default":5} }, "Replicate schema · kwaivgi/kling-v2.6", ''),
  entry("kling-3", "video", "https://replicate.com/kwaivgi/kling-v3-video/api/schema", /kling[-_. ]?v?3/i, { ratios: ["16:9","9:16","1:1"], duration: {"min":3,"max":15,"default":5} }, "Replicate schema · kwaivgi/kling-v3-video", ''),
  entry("hailuo-2.3", "video", "https://replicate.com/minimax/hailuo-2.3/api/schema", /hailuo[-_. ]?2[-_. ]?3|minimax[-_. ]?video/i, { resolutions: ["768p","1080p"], duration: {"min":6,"max":10,"default":6} }, "Replicate schema · minimax/hailuo-2.3", ''),
  entry("seedance-1.0", "video", "https://replicate.com/bytedance/seedance-1-pro/api/schema", /seedance[-_. ]?1[-_. ]?0/i, { ratios: ["16:9","4:3","1:1","3:4","9:16","21:9","9:21"], resolutions: ["480p","720p","1080p"], duration: {"min":2,"max":12,"default":5} }, "Replicate schema · bytedance/seedance-1-pro", ''),
  entry("grok-video", "video", "https://replicate.com/xai/grok-imagine-video/api/schema", /grok[-_. ]?imagine[-_. ]?video/i, { ratios: ["16:9","4:3","1:1","9:16","3:4","3:2","2:3"], resolutions: ["720p","480p"], duration: {"min":1,"max":15,"default":5} }, "Replicate schema · xai/grok-imagine-video", ''),
  entry("seedream-4", "image", "https://replicate.com/bytedance/seedream-4/api/schema", /seedream[-_. ]?4/i, { ratios: ["1:1","4:3","3:4","16:9","9:16","3:2","2:3","21:9"] }, "Replicate schema · bytedance/seedream-4", ''),
  entry("nano-banana", "image", "https://replicate.com/google/nano-banana/api/schema", /nano[-_. ]?banana/i, { ratios: ["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"] }, "Replicate schema · google/nano-banana", ''),
  entry("flux-1.1-pro", "image", "https://replicate.com/black-forest-labs/flux-1.1-pro/api/schema", /flux[-_. ]?1[-_. ]?1[-_. ]?pro/i, { ratios: ["1:1","16:9","3:2","2:3","4:5","5:4","9:16","3:4","4:3"] }, "Replicate schema · black-forest-labs/flux-1.1-pro", ''),
  entry("recraft-v3", "image", "https://replicate.com/recraft-ai/recraft-v3/api/schema", /recraft[-_. ]?v3/i, { ratios: ["1:1","4:3","3:4","3:2","2:3","16:9","9:16","1:2","2:1","7:5","5:7","4:5","5:4","3:5","5:3"] }, "Replicate schema · recraft-ai/recraft-v3", ''),
  entry("qwen-image", "image", "https://replicate.com/qwen/qwen-image/api/schema", /qwen[-_. ]?image/i, { ratios: ["1:1","16:9","9:16","4:3","3:4","3:2","2:3"] }, "Replicate schema · qwen/qwen-image", ''),
  entry("flux-2", "image", "https://replicate.com/black-forest-labs/flux-2-pro/api/schema", /flux[-_. ]?2/i, { ratios: ["1:1","16:9","3:2","2:3","4:5","5:4","9:16","3:4","4:3"], resolutions: ["0.5 MP","1 MP","2 MP","4 MP"] }, "Replicate schema · black-forest-labs/flux-2-pro", ''),
  entry("ideogram-3", "image", "https://replicate.com/ideogram-ai/ideogram-v3-quality/api/schema", /ideogram[-_. ]?3/i, { ratios: ["1:3","3:1","1:2","2:1","9:16","16:9","10:16","16:10","2:3","3:2","3:4","4:3","4:5","5:4","1:1"], resolutions: ["512x1536","576x1408","576x1472","576x1536","640x1344","640x1408","640x1472","640x1536","704x1152","704x1216","704x1280","704x1344","704x1408","704x1472","736x1312","768x1088","768x1216","768x1280","768x1344","800x1280","832x960","832x1024","832x1088","832x1152","832x1216","832x1248","864x1152","896x960","896x1024","896x1088","896x1120","896x1152","960x832","960x896","960x1024","960x1088","1024x832","1024x896","1024x960","1024x1024","1088x768","1088x832","1088x896","1088x960","1120x896","1152x704","1152x832","1152x864","1152x896","1216x704","1216x768","1216x832","1248x832","1280x704","1280x768","1280x800","1312x736","1344x640","1344x704","1344x768","1408x576","1408x640","1408x704","1472x576","1472x640","1472x704","1536x512","1536x576","1536x640"] }, "Replicate schema · ideogram-ai/ideogram-v3-quality", ''),
  entry("seedream-5", "image", "https://replicate.com/bytedance/seedream-5-lite/api/schema", /seedream[-_. ]?5/i, { ratios: ["1:1","4:3","3:4","16:9","9:16","3:2","2:3","21:9"] }, "Replicate schema · bytedance/seedream-5-lite", ''),
  entry("gpt-image-2", "image", "https://replicate.com/openai/gpt-image-2/api/schema", /gpt[-_. ]?image[-_. ]?2/i, { ratios: ["1:1","3:2","2:3","4:3","3:4","16:9","9:16"] }, "Replicate schema · openai/gpt-image-2", ''),
  entry("seedream-4.5", "image", "https://replicate.com/bytedance/seedream-4.5/api/schema", /seedream[-_. ]?4[.-_ ]?5/i, { ratios: ["1:1","4:3","3:4","4:5","5:4","16:9","9:16","3:2","2:3","21:9","9:21"] }, "Replicate schema · bytedance/seedream-4.5", ''),
]
