/*
migration: 20261130100000_menu_images_bucket.sql
purpose: Create the public Supabase Storage bucket that holds menu item photos.
         The Express API uploads with the secret key (bypasses RLS) through
         POST /api/menu/images and saves the returned public URL in
         menu_items.image_url. Customers read photos through public URLs,
         so no SELECT policy is needed on storage.objects.
author: Claude (UI thread)
created date: 2026-11-30
depends on: 20261122100200_menu.sql
affected tables: storage.buckets
*/

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'menu-images',
  'menu-images',
  true,
  3145728, -- 3 MB, matches MENU_IMAGE_MAX_BYTES in menu.validators.js
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- DOWN (manual rollback)
-- Empty the bucket first (Storage > menu-images > select all > delete), then:
-- DELETE FROM storage.buckets WHERE id = 'menu-images';
-- Optionally clear saved URLs:
-- UPDATE public.menu_items SET image_url = NULL WHERE image_url LIKE '%/storage/v1/object/public/menu-images/%';
