GRANT SELECT (id, name, admin_user_id, created_by, created_at, is_site_admin, encryption_enabled, was_ever_encrypted)
  ON public.rooms TO authenticated;