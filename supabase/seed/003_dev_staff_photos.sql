/*
seed: 003_dev_staff_photos.sql
purpose: DEV ONLY. Give the demo staff accounts their profile photos.
         The images ship with the client in client/public/staff-photos/, so
         photo_url is a site-relative path and no Storage upload is needed.
         - admin   -> /staff-photos/bojelador.jpg (Bojelador, owner)
         - cashier -> /staff-photos/cashier.jpg
         - kitchen -> /staff-photos/kitchen.jpg
         Each role prefers the seeded login (admin@gmail.com, cashier@gmail.com,
         kitchen@gmail.com) and otherwise uses that role's oldest active account.
         Names are not changed. Safe to re-run.
depends on: migration 20261130110000_staff_photos.sql
*/

WITH photos(role, email, photo_url) AS (
  VALUES
    ('admin'::public.user_role,   'admin@gmail.com',   '/staff-photos/bojelador.jpg'),
    ('cashier'::public.user_role, 'cashier@gmail.com', '/staff-photos/cashier.jpg'),
    ('kitchen'::public.user_role, 'kitchen@gmail.com', '/staff-photos/kitchen.jpg')
),
picked AS (
  SELECT DISTINCT ON (p.role) sp.id, p.photo_url
  FROM photos p
  JOIN public.staff_profiles sp ON sp.role = p.role AND sp.is_active
  LEFT JOIN auth.users u ON u.id = sp.id
  ORDER BY p.role, (lower(u.email) = p.email) DESC NULLS LAST, sp.created_at
)
UPDATE public.staff_profiles sp
SET photo_url = picked.photo_url
FROM picked
WHERE sp.id = picked.id;

-- Check:
-- SELECT sp.full_name, sp.role, u.email, sp.photo_url
-- FROM public.staff_profiles sp LEFT JOIN auth.users u ON u.id = sp.id
-- ORDER BY sp.role;
