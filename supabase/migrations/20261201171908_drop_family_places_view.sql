-- 0.36 was the last version to read this view, and both phones now run 0.39, so its last reader is gone.
--
-- public.family_places(p_family_id) (migration 20261025091000) took over: the web app and the phone both call that
-- function, and it checks the caller still holds a current session, which the view never did. The view stayed only
-- so 0.36 kept working, and the advisor rated it an error throughout for being security definer. Nothing in the
-- repository reads it. No cascade: if anything still depends on it, this should fail rather than take that with it.
drop view if exists public.family_places;
