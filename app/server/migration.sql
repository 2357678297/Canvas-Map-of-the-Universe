-- ============================================================
-- Phase B: walangx.cn 数据迁移到 Supabase — 建表脚本
-- 执行方式: Supabase Dashboard → SQL Editor → 粘贴 → Run
-- ============================================================

-- ⚠️ user_profiles 和 credit_transactions 已存在，仅补充缺失列

-- 1. 补充 user_profiles 缺失列（原表只有 id, credits, roles, email_verified, updated_at）
ALTER TABLE public.user_profiles 
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS last_checkin date,
  ADD COLUMN IF NOT EXISTS checkin_streak integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invite_code text,
  ADD COLUMN IF NOT EXISTS invite_count integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invite_rewards integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS features jsonb DEFAULT '{}'::jsonb;

-- 2. 补充 credit_transactions 缺失列（原表只有 user_id, amount, type, description, related_id, created_at）
ALTER TABLE public.credit_transactions 
  ADD COLUMN IF NOT EXISTS meta jsonb DEFAULT '{}'::jsonb;

-- 3. 新建: 每日免费聊天使用量
CREATE TABLE IF NOT EXISTS public.daily_chat_usage (
  id text PRIMARY KEY,          -- "userId:YYYY-MM-DD"
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  usage_date date NOT NULL,
  count integer DEFAULT 0,
  updated_at timestamptz DEFAULT now()
);

-- 4. 新建: 站点统一配置
CREATE TABLE IF NOT EXISTS public.site_config (
  key text PRIMARY KEY,         -- 'invite_config', 'smtp_config', 'sell_point_prompts'
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz DEFAULT now()
);

-- 5. 新建: 用户提示词设置
CREATE TABLE IF NOT EXISTS public.user_prompt_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- 6. 新建: AI 模型配置
CREATE TABLE IF NOT EXISTS public.ai_models (
  id text PRIMARY KEY,          -- model key name
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean DEFAULT true,
  visible boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- 7. 新建: 模型预设
CREATE TABLE IF NOT EXISTS public.model_presets (
  id serial PRIMARY KEY,
  key text NOT NULL,
  label text,
  model text NOT NULL,
  cost integer DEFAULT 0,
  sort_order integer DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

-- 8. 新建: AI 提示词模板
CREATE TABLE IF NOT EXISTS public.prompt_templates (
  key text PRIMARY KEY,         -- 'systemExtract', 'systemEdit', etc.
  content text NOT NULL,
  updated_at timestamptz DEFAULT now()
);

-- 9. 新建: 公告
CREATE TABLE IF NOT EXISTS public.announcements (
  id serial PRIMARY KEY,
  text text,
  align text DEFAULT 'center',
  height text DEFAULT 'auto',
  is_active boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- 10. 新建: 帮助气泡
CREATE TABLE IF NOT EXISTS public.help_bubbles (
  id text PRIMARY KEY,
  title text,
  content text,
  image_url text,
  conditions jsonb DEFAULT '{}'::jsonb,
  position text DEFAULT 'right',
  enabled boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- 11. 新建: 站点内容/教程
CREATE TABLE IF NOT EXISTS public.site_contents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text,
  content text,
  tags text[] DEFAULT '{}',
  images text[] DEFAULT '{}',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- 12. 新建: API 密钥
CREATE TABLE IF NOT EXISTS public.api_keys (
  id uuid PRIMARY KEY,
  key_hash text NOT NULL,
  name text,
  credits integer DEFAULT 0,
  total_used integer DEFAULT 0,
  key_version text DEFAULT 'v1',
  bound_ip text,
  models text[] DEFAULT '{}',
  expires_at timestamptz,
  last_rotated_at timestamptz,
  created_at timestamptz DEFAULT now()
);

-- ============================================================
-- RLS 策略（所有表允许 service_role 完全访问）
-- ============================================================
DO $$ 
DECLARE
  t text;
BEGIN
  FOR t IN 
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY IF NOT EXISTS "service_role_full_access" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;

-- ============================================================
-- 迁移说明
-- ============================================================
-- 执行后，运行以下 SQL 验证:
--   SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename;
-- 预期看到 14 张表
