-- ============================================
-- walangx.cn 会员免费次数差异化 — Supabase 迁移
-- 在 Supabase SQL Editor 中执行此脚本
-- https://supabase.com/dashboard/project/wxjslgslnekixvkoyadm/sql/new
-- ============================================

-- user_profiles 添加 per-user 免费轮次覆盖字段
ALTER TABLE user_profiles 
ADD COLUMN IF NOT EXISTS daily_free_rounds INTEGER DEFAULT NULL;
