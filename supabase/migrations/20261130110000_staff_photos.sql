/*
migration: 20261130110000_staff_photos.sql
purpose: Add a profile photo to staff accounts.
         - staff_profiles.photo_url holds a public image URL (Supabase Storage)
           or a site-relative path such as /staff-photos/cashier.jpg.
         - Creates the public `staff-photos` Storage bucket. The Express API
           uploads with the secret key (bypasses RLS) through
           POST /api/staff/photos, so no storage.objects policies are needed.
author: Claude (staff photos thread)
created date: 2026-11-30
depends on: 20261122100100_staff_and_tables.sql
affected tables: public.staff_profiles, storage.buckets
*/

ALTER TABLE public.staff_profiles
  ADD COLUMN IF NOT EXISTS photo_url text;

COMMENT ON COLUMN public.staff_profiles.photo_url IS
  'Public URL or site-relative path of the staff profile photo. NULL shows initials.';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'staff-photos',
  'staff-photos',
  true,
  3145728, -- 3 MB, matches MENU_IMAGE_MAX_BYTES used by the shared image validator
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- DOWN (manual rollback)
-- Empty the bucket first (Storage > staff-photos > select all > delete), then:
-- DELETE FROM storage.buckets WHERE id = 'staff-photos';
-- ALTER TABLE public.staff_profiles DROP COLUMN IF EXISTS photo_url;
