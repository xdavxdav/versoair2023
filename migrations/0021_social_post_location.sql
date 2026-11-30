-- Location on social posts: powers the location-filtered feed, trends and activity.
ALTER TABLE public.social_posts
  ADD COLUMN IF NOT EXISTS country_code VARCHAR(2),
  ADD COLUMN IF NOT EXISTS city_id INTEGER,
  ADD COLUMN IF NOT EXISTS neighbourhood_id INTEGER;
CREATE INDEX IF NOT EXISTS social_posts_city_idx ON public.social_posts (city_id, created_at DESC);
CREATE INDEX IF NOT EXISTS social_posts_country_idx ON public.social_posts (country_code, created_at DESC);
CREATE INDEX IF NOT EXISTS social_posts_neighbourhood_idx ON public.social_posts (neighbourhood_id, created_at DESC);
