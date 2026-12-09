-- Run in Supabase SQL editor (optional cloud mirror for canvas drag-drop images)
-- Bucket: create Storage bucket user-canvas (private preferred)

create table if not exists public.user_canvas_images (
  id uuid primary key,
  user_id text not null,
  path text not null,
  name text,
  mime text,
  size bigint,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists user_canvas_images_user_id_idx on public.user_canvas_images (user_id);
create index if not exists user_canvas_images_expires_at_idx on public.user_canvas_images (expires_at);
