import { supabase } from '@/supabase/client';
import { getCurrentUserId } from '@/supabase/sync';
import type { GeoPoint } from '@/types';

export type FriendLocation = GeoPoint & {
  id: string;
  name: string;
  emoji: string;
  updatedAt: string;
};

/** Точки старше этого срока не показываем — вместо них может висеть «призрак». */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Отправляет текущую позицию пользователя на сервер.
 * Позиция видна только друзьям, у которых включён показ на карте (RLS).
 */
export async function pushMyLocation(point: GeoPoint): Promise<boolean> {
  if (!supabase) return false;

  const userId = await getCurrentUserId();
  if (!userId) return false;

  const { error } = await supabase.from('locations').upsert({
    user_id: userId,
    lat: point.lat,
    lng: point.lng,
    updated_at: new Date().toISOString(),
  });

  return !error;
}

/** Удаляет свою точку с карты (вызывается при выключении показа). */
export async function clearMyLocation(): Promise<boolean> {
  if (!supabase) return false;

  const userId = await getCurrentUserId();
  if (!userId) return false;

  const { error } = await supabase.from('locations').delete().eq('user_id', userId);
  return !error;
}

/**
 * Загружает позиции друзей. RLS сам отдаёт только тех друзей,
 * кто включил показ своего местоположения.
 */
export async function fetchFriendsLocations(): Promise<FriendLocation[] | null> {
  if (!supabase) return null;

  const userId = await getCurrentUserId();
  if (!userId) return null;

  const { data: rows, error } = await supabase
    .from('locations')
    .select('user_id, lat, lng, updated_at');

  if (error || !rows) return null;

  const fresh = rows.filter((row) => {
    const updated = Date.parse(row.updated_at);
    return Number.isFinite(updated) && Date.now() - updated < STALE_AFTER_MS;
  });
  if (fresh.length === 0) return [];

  // Имена и эмодзи подтягиваем из профилей (RLS разрешает видеть профили друзей).
  const ids = fresh.map((row) => row.user_id);
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, name, emoji')
    .in('id', ids);

  const byId = new Map((profiles ?? []).map((profile) => [profile.id, profile]));

  return fresh.map((row) => {
    const profile = byId.get(row.user_id);
    return {
      id: row.user_id,
      lat: row.lat,
      lng: row.lng,
      name: profile?.name ?? 'Друг',
      emoji: profile?.emoji ?? '🙂',
      updatedAt: row.updated_at,
    };
  });
}
