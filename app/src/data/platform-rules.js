export const PLATFORM_RULES = {
  taobao: {
    name: '淘宝', nameEn: 'Taobao',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '800x800 或更高', notes: '主图尺寸为正方形，宽高不小于800px；第一张主图为纯白底实拍图', prohibitions: ['建议第一张白底简洁', '不得使用拼接图作为第一张主图'] },
    detailPage: { count: { min: 8, max: 15 }, resolution: '750px宽（建议790px）' },
    sku: { notes: 'SKU图片建议使用白底或浅色背景', prohibitions: ['SKU图不得与主图完全一致'] },
    languages: ['zh-CN'], styleGuide: '电商促销风，色彩鲜艳饱和，红橙黄等暖色为主，价格/卖点文字醒目，商品主体突出，背景白底或纯色'
  },
  tmall: {
    name: '天猫', nameEn: 'Tmall',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '800x800 或更高', notes: '5张主图建议分别为正面、侧面、背面、细节、场景图', prohibitions: ['建议第一张纯白底实拍', '避免大幅水印遮挡商品主体'] },
    detailPage: { count: { min: 8, max: 15 }, resolution: '750px宽（建议790px）' },
    sku: { notes: 'SKU图片需清晰展示颜色/款式差异', prohibitions: ['SKU图不可与主图完全相同'] },
    languages: ['zh-CN'], styleGuide: '精致白底风，光影柔和高级，商品细节锐利，品牌Logo清晰，排版干净有呼吸感'
  },
  pdd: {
    name: '拼多多', nameEn: 'Pinduoduo',
    mainImage: { count: 10, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '800x800', notes: '最多10张图片（3张主图+7张轮播图）', prohibitions: ['建议第一张白底', '百亿补贴商品主图建议纯白底'] },
    detailPage: { count: { min: 5, max: 20 }, resolution: '750px宽' },
    sku: { notes: 'SKU图需与实际商品一致', prohibitions: ['不得使用虚假低价SKU引流'] },
    languages: ['zh-CN'], styleGuide: '大促红黄配色，价格标签醒目，爆款秒杀感强，画面信息密度高'
  },
  jd: {
    name: '京东', nameEn: 'JD.com',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '800x800 或更高', notes: '图片分辨率72dpi；文件大小不超过10MB', prohibitions: ['第一张主图必须为纯白底', '不得出现价格、日期、其他网站LOGO'] },
    detailPage: { count: { min: 5, max: 15 }, resolution: '750-790px宽' },
    sku: { notes: 'SKU图片需展示不同颜色/规格', prohibitions: ['SKU图不得出现价格信息'] },
    languages: ['zh-CN'], styleGuide: '专业产品摄影风，纯白底，多角度展示商品细节，科技感冷色调背景可选'
  },
  douyin: {
    name: '抖音电商', nameEn: 'Douyin',
    mainImage: { count: 5, ratios: [{ ratio: '3:4', width: 750, height: 1000 }, { ratio: '1:1', width: 800, height: 800 }], resolution: '3:4比例750x1000；推荐1080x1440', notes: '第一张主图必须为商品正面实拍图', prohibitions: ['第一张主图必须是商品正面实拍图', '不得出现文字、水印'] },
    detailPage: { count: { min: 5, max: 20 }, resolution: '750px宽（推荐790px）' },
    sku: { notes: 'SKU图需展示真实商品颜色/款式', prohibitions: ['SKU图不得与主图完全相同'] },
    languages: ['zh-CN'], styleGuide: '竖版3:4构图，视觉冲击力强，生活化场景实拍感，色彩明快高饱和'
  },
  xiaohongshu: {
    name: '小红书', nameEn: 'Xiaohongshu',
    mainImage: { count: 9, ratios: [{ ratio: '3:4', width: 1080, height: 1440 }], resolution: '1080x1440（3:4比例）', notes: '小红书以3:4竖版为主；图片风格偏向生活化、场景化', prohibitions: ['不得使用过度修图', '不得出现明显广告痕迹'] },
    detailPage: { count: { min: 5, max: 20 }, resolution: '1080px宽' },
    sku: { notes: 'SKU图建议场景化展示', prohibitions: ['不得出现其他平台水印'] },
    languages: ['zh-CN'], styleGuide: '氛围感场景风，低饱和莫兰迪色系，自然光线，治愈感，排版干净留白'
  },
  kuaishou: {
    name: '快手电商', nameEn: 'Kuaishou',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }, { ratio: '3:4', width: 750, height: 1000 }], resolution: '≥800x800px', notes: '快手以直播带货为主，主图建议真实感强', prohibitions: ['不得使用过度精修图'] },
    detailPage: { count: { min: 5, max: 15 }, resolution: '750px宽' },
    sku: { notes: 'SKU图需体现商品实际效果', prohibitions: [] },
    languages: ['zh-CN'], styleGuide: '真实感强，类似直播截图效果，自然光不加修饰，接地气场景'
  },
  vipshop: {
    name: '唯品会', nameEn: 'Vipshop',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '≥800x800px', notes: '品牌特卖定位，图片需体现品牌感和折扣感', prohibitions: ['不得使用低分辨率图片'] },
    detailPage: { count: { min: 5, max: 15 }, resolution: '750px宽' },
    sku: { notes: 'SKU图需展示品牌商品细节', prohibitions: [] },
    languages: ['zh-CN'], styleGuide: '简洁白底品牌风，折扣信息醒目但克制，排版整齐，商品质感突出'
  },
  dew: {
    name: '得物', nameEn: 'DeWu',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }, { ratio: '3:4', width: 750, height: 1000 }], resolution: '≥800x800px', notes: '潮牌定位，面向年轻潮流人群', prohibitions: ['不得使用低质量图片'] },
    detailPage: { count: { min: 5, max: 15 }, resolution: '750px宽' },
    sku: { notes: 'SKU图需区分不同配色/尺码', prohibitions: [] },
    languages: ['zh-CN'], styleGuide: '潮牌感，高级质感，暗调或中性色背景，突出材质细节，视觉年轻化'
  },
  alibaba: {
    name: '1688', nameEn: 'Alibaba 1688',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '≥800x800px', notes: 'B2B批发平台，图片需清晰展示商品全貌和细节', prohibitions: ['不得使用与实物不符的图片'] },
    detailPage: { count: { min: 5, max: 20 }, resolution: '750px宽' },
    sku: { notes: 'SKU图需标注规格参数', prohibitions: [] },
    languages: ['zh-CN'], styleGuide: '实用批发风，多角度展示商品全貌，标注规格参数，背景简单，信息直接'
  },
  smzdm: {
    name: '什么值得买', nameEn: 'Smzdm',
    mainImage: { count: 3, ratios: [{ ratio: '1:1', width: 800, height: 800 }, { ratio: '16:9', width: 1920, height: 1080 }], resolution: '≥800x800px', notes: '种草测评社区风格，图片需真实自然', prohibitions: ['不得使用过度修图'] },
    detailPage: { count: { min: 3, max: 10 }, resolution: '750px宽' },
    sku: { notes: 'SKU图需展示商品实物', prohibitions: [] },
    languages: ['zh-CN'], styleGuide: '真实测评风，生活化场景，类似用户实拍，可信度高，不修图'
  },
  amazon: {
    name: '亚马逊', nameEn: 'Amazon',
    mainImage: { count: 7, ratios: [{ ratio: '1:1', width: 2000, height: 2000 }], resolution: '≥2000x2000px', notes: '主图必须为纯白底RGB 255,255,255；图片需支持缩放功能', prohibitions: ['主图必须为纯白底', '不得出现文字、水印、Logo、配件、道具'] },
    detailPage: { count: { min: 6, max: 9 }, resolution: '≥1000x1000px' },
    sku: { notes: '每种变体需独立图片', prohibitions: ['主图不得使用实物拍摄以外的图片'] },
    languages: ['en'], styleGuide: 'Pure white background (RGB 255), professional studio lighting, minimal composition, no text/logo on main image, supports zoom'
  },
  shopify: {
    name: 'Shopify', nameEn: 'Shopify',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 2048, height: 2048 }], resolution: '2048x2048px（推荐）', notes: '建议大尺寸图片以支持缩放；白底或场景图均可', prohibitions: ['不得使用低分辨率图片'] },
    detailPage: { count: { min: 3, max: 10 }, resolution: '≥1024px宽' },
    sku: { notes: '每种变体需独立图片', prohibitions: [] },
    languages: ['en'], styleGuide: 'Clean lifestyle photography, modern minimalist aesthetic, branded visuals, neutral backgrounds, social-media-ready'
  },
  shopee: {
    name: 'Shopee', nameEn: 'Shopee',
    mainImage: { count: 9, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '≥800x800px', notes: '东南亚最大电商平台；主图建议白底或纯色背景', prohibitions: ['不得出现中文文字', '不得使用牛皮癣图片'] },
    detailPage: { count: { min: 5, max: 20 }, resolution: '≥800x800px' },
    sku: { notes: '需为每种变体提供图片', prohibitions: ['不得出现中文文字'] },
    languages: ['id', 'ms', 'th', 'vi', 'en'], styleGuide: 'Bright colorful, clean white/solid backgrounds, price tags visible, optimistic youthful tone'
  },
  lazada: {
    name: 'Lazada', nameEn: 'Lazada',
    mainImage: { count: 8, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '≥800x800px', notes: '阿里旗下东南亚平台；辅图遵循3秒原则', prohibitions: ['不得使用中文', '不得使用牛皮癣图片'] },
    detailPage: { count: { min: 5, max: 15 }, resolution: '≥800x800px' },
    sku: { notes: '需为每种变体提供清晰图片', prohibitions: ['不得出现中文文字'] },
    languages: ['id', 'ms', 'th', 'vi', 'en'], styleGuide: '3-second attention rule, clean product images, professional but approachable'
  },
  tiktok_shop: {
    name: 'TikTok Shop', nameEn: 'TikTok Shop',
    mainImage: { count: 9, ratios: [{ ratio: '1:1', width: 800, height: 800 }, { ratio: '3:4', width: 750, height: 1000 }], resolution: '≥800x800px', notes: '描述文字≥30字符；一个listing一个商品', prohibitions: ['一个listing只能包含一个商品', '不得出现中文（跨境版本）'] },
    detailPage: { count: { min: 3, max: 9 }, resolution: '≥800x800px' },
    sku: { notes: '每种变体需独立SKU和图片', prohibitions: [] },
    languages: ['en', 'id', 'ms', 'th', 'vi', 'ko'], styleGuide: 'Vertical 3:4, viral aesthetic, trendy youth-oriented, bright colors, UGC-style feel'
  },
  aliexpress: {
    name: '速卖通', nameEn: 'AliExpress',
    mainImage: { count: 6, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '≥800x800px', notes: '阿里旗下跨境平台，面向全球买家', prohibitions: ['主图建议白底', '不得使用中文'] },
    detailPage: { count: { min: 5, max: 16 }, resolution: '≥800x800px' },
    sku: { notes: '需为每种变体提供独立图片', prohibitions: [] },
    languages: ['en', 'es', 'fr', 'pt', 'ru'], styleGuide: 'Competitive pricing style, clean white backgrounds, multi-language friendly, global appeal'
  },
  ebay: {
    name: 'eBay', nameEn: 'eBay',
    mainImage: { count: 12, ratios: [{ ratio: '1:1', width: 1600, height: 1600 }], resolution: '≥1600x1600px', notes: '最大图片数量24张；第一张主图为白底', prohibitions: ['主图不得包含文字、水印、边框', '不得使用库存图片替代实拍'] },
    detailPage: { count: { min: 5, max: 12 }, resolution: '≥1600x1600px' },
    sku: { notes: '每种变体需独立图片', prohibitions: [] },
    languages: ['en', 'de', 'fr', 'es', 'it'], styleGuide: 'Clear product shots on white, detailed multiple angles, auction marketplace feel'
  },
  walmart: {
    name: 'Walmart', nameEn: 'Walmart',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 2000, height: 2000 }], resolution: '≥2000x2000px', notes: '主图必须为纯白底RGB 255,255,255，不得超过3%的彩色区域', prohibitions: ['主图必须纯白底', '不得出现文字、水印、Logo'] },
    detailPage: { count: { min: 3, max: 8 }, resolution: '≥2000x2000px' },
    sku: { notes: '每种变体需独立图片', prohibitions: [] },
    languages: ['en', 'es'], styleGuide: 'Ultra-clean white background, professional photography, family-oriented trustworthy, conservative'
  },
  mercado_libre: {
    name: 'Mercado Libre', nameEn: 'Mercado Libre',
    mainImage: { count: 6, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '≥800x800px', notes: '拉美最大电商平台，支持西班牙语/葡萄牙语', prohibitions: ['不得使用中文', '建议白底或纯色背景'] },
    detailPage: { count: { min: 3, max: 10 }, resolution: '≥800x800px' },
    sku: { notes: '需为每种变体提供图片', prohibitions: [] },
    languages: ['es', 'pt'], styleGuide: 'Bright colorful, price-prominent, trust-building visuals, warm tones'
  },
  rakuten: {
    name: 'Rakuten 乐天', nameEn: 'Rakuten',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '≥800x800px', notes: '日本最大电商平台；图片风格精致细腻', prohibitions: ['不得使用中文', '建议高清晰度图片'] },
    detailPage: { count: { min: 3, max: 10 }, resolution: '≥800x800px' },
    sku: { notes: 'SKU图需展示商品细节', prohibitions: [] },
    languages: ['ja'], styleGuide: 'Meticulous detailed Japanese aesthetic, high quality, clean organized, soft lighting'
  },
  coupang: {
    name: 'Coupang', nameEn: 'Coupang',
    mainImage: { count: 5, ratios: [{ ratio: '1:1', width: 800, height: 800 }], resolution: '≥800x800px', notes: '韩国最大电商平台；火箭配送为核心卖点', prohibitions: ['不得使用中文', '建议韩文标注'] },
    detailPage: { count: { min: 3, max: 10 }, resolution: '≥800x800px' },
    sku: { notes: '每种变体需独立图片', prohibitions: [] },
    languages: ['ko'], styleGuide: 'Sleek K-beauty aesthetic, clean minimalist, trendy youthful, high production value'
  },
}

export const PLATFORM_LANGUAGES = [
  { code: 'zh-CN', name: '中文简体' }, { code: 'zh-TW', name: '中文繁体' },
  { code: 'en', name: '英语' }, { code: 'ja', name: '日语' }, { code: 'ko', name: '韩语' },
  { code: 'de', name: '德语' }, { code: 'fr', name: '法语' }, { code: 'es', name: '西班牙语' },
  { code: 'ar', name: '阿拉伯语' }, { code: 'ru', name: '俄语' }, { code: 'th', name: '泰语' },
  { code: 'id', name: '印尼语' }, { code: 'vi', name: '越南语' }, { code: 'ms', name: '马来语' },
  { code: 'pt', name: '葡萄牙语' }, { code: 'it', name: '意大利语' }, { code: 'hi', name: '印地语' }
]

export const DEFAULT_STYLE_GUIDES = {
  taobao: '电商促销风，色彩鲜艳饱和，红橙黄等暖色为主，价格/卖点文字醒目，商品主体突出，背景白底或纯色',
  tmall: '精致白底风，光影柔和高级，商品细节锐利，品牌Logo清晰，排版干净有呼吸感',
  pdd: '大促红黄配色，价格标签醒目，爆款秒杀感强，画面信息密度高',
  jd: '专业产品摄影风，纯白底，多角度展示商品细节，科技感冷色调背景可选',
  douyin: '竖版3:4构图，视觉冲击力强，生活化场景实拍感，色彩明快高饱和',
  xiaohongshu: '氛围感场景风，低饱和莫兰迪色系，自然光线，治愈感，排版干净留白',
  kuaishou: '真实感强，类似直播截图效果，自然光不加修饰，接地气场景',
  vipshop: '简洁白底品牌风，折扣信息醒目但克制，排版整齐，商品质感突出',
  dew: '潮牌感，高级质感，暗调或中性色背景，突出材质细节，视觉年轻化',
  alibaba: '实用批发风，多角度展示商品全貌，标注规格参数，背景简单，信息直接',
  smzdm: '真实测评风，生活化场景，类似用户实拍，可信度高，不修图',
  amazon: 'Pure white background (RGB 255), professional studio lighting, minimal composition, no text/logo on main image, supports zoom',
  shopify: 'Clean lifestyle photography, modern minimalist aesthetic, branded visuals, neutral backgrounds, social-media-ready',
  shopee: 'Bright colorful, clean white/solid backgrounds, price tags visible, optimistic youthful tone',
  lazada: '3-second attention rule, clean product images, professional but approachable',
  tiktok_shop: 'Vertical 3:4, viral aesthetic, trendy youth-oriented, bright colors, UGC-style feel',
  aliexpress: 'Competitive pricing style, clean white backgrounds, multi-language friendly, global appeal',
  ebay: 'Clear product shots on white, detailed multiple angles, auction marketplace feel',
  walmart: 'Ultra-clean white background, professional photography, family-oriented trustworthy, conservative',
  mercado_libre: 'Bright colorful, price-prominent, trust-building visuals, warm tones',
  rakuten: 'Meticulous detailed Japanese aesthetic, high quality, clean organized, soft lighting',
  coupang: 'Sleek K-beauty aesthetic, clean minimalist, trendy youthful, high production value',
}
