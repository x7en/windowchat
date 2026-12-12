CREATE TABLE IF NOT EXISTS public.rooms (
  id TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT ALL ON public.rooms TO service_role;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;

INSERT INTO public.rooms (id, password_hash) VALUES ('default-room', 'secret123')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id TEXT NOT NULL DEFAULT 'default-room' REFERENCES public.rooms(id) ON DELETE CASCADE,
  sender_name TEXT NOT NULL,
  content TEXT,
  media_url TEXT,
  media_type TEXT NOT NULL DEFAULT 'text' CHECK (media_type IN ('text','image','video','document')),
  file_name TEXT,
  file_size INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_room_created_idx ON public.messages (room_id, created_at);

GRANT SELECT, INSERT ON public.messages TO anon, authenticated;
GRANT ALL ON public.messages TO service_role;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read messages" ON public.messages FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Anyone can post messages" ON public.messages FOR INSERT TO anon, authenticated WITH CHECK (true);

ALTER TABLE public.messages REPLICA IDENTITY FULL;
ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;

CREATE POLICY "Public read chat media" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'chat-media');
CREATE POLICY "Public upload chat media" ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = 'chat-media');