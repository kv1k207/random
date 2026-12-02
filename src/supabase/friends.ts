import { supabase } from '@/supabase/client';
import { getCurrentUserId } from '@/supabase/sync';

export type Friend = {
  id: string;
  name: string;
  emoji: string;
  xp: number;
};

export type AddFriendResult =
  | { ok: true; friend: { id: string; name: string; emoji: string } }
  | { ok: false; message: string };

/**
 * Получает (или создаёт) уникальный код друга для текущего пользователя.
 * Возвращает null, если бэкенд не настроен или что-то пошло не так.
 */
export async function claimFriendCode(profile: {
  name: string;
  emoji: string;
  interests: string[];
}): Promise<string | null> {
  if (!supabase) return null;

  const userId = await getCurrentUserId();
  if (!userId) return null;

  const { data, error } = await supabase.rpc('claim_friend_code', {
    p_name: profile.name,
    p_emoji: profile.emoji,
    p_interests: profile.interests,
  });

  if (error) return null;
  return typeof data === 'string' && data.length > 0 ? data : null;
}

/** Отправляет запрос дружбы по коду друга. */
export async function addFriendByCode(rawCode: string): Promise<AddFriendResult> {
  if (!supabase) {
    return { ok: false, message: 'Бэкенд не настроен. Друзья доступны после включения синхронизации.' };
  }

  const userId = await getCurrentUserId();
  if (!userId) {
    return { ok: false, message: 'Нет соединения с сервером. Попробуй позже.' };
  }

  const code = rawCode.trim().toUpperCase();
  if (code.length < 4) {
    return { ok: false, message: 'Код слишком короткий. Проверь ещё раз.' };
  }

  const { data, error } = await supabase.rpc('add_friend_by_code', { invite_code: code });

  if (error) {
    // Сообщения об ошибках приходят из SQL-функций на русском.
    const message = error.message?.trim();
    return { ok: false, message: message && !message.startsWith('function') ? message : 'Не получилось добавить друга. Попробуй позже.' };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.friend_id !== 'string') {
    return { ok: false, message: 'Не получилось добавить друга. Попробуй позже.' };
  }

  return {
    ok: true,
    friend: {
      id: row.friend_id,
      name: row.friend_name ?? 'Путник',
      emoji: row.friend_emoji ?? '🎲',
    },
  };
}

/** Удаляет друга (дружба удаляется в обе стороны на сервере). */
export async function removeFriend(friendId: string): Promise<boolean> {
  if (!supabase) return false;

  const userId = await getCurrentUserId();
  if (!userId) return false;

  const { error } = await supabase.rpc('remove_friend', { p_friend: friendId });
  return !error;
}

/** Загружает список друзей с их статистикой. */
export async function fetchFriends(): Promise<Friend[] | null> {
  if (!supabase) return null;

  const userId = await getCurrentUserId();
  if (!userId) return null;

  // RLS отдаёт только свои записи о дружбе, а профили/статистику — только друзей.
  const { data: links, error } = await supabase
    .from('friendships')
    .select('friend_id')
    .order('created_at', { ascending: false });

  if (error || !links) return null;

  const ids = links.map((link) => link.friend_id).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return [];

  const [{ data: profiles }, { data: stats }] = await Promise.all([
    supabase.from('profiles').select('id, name, emoji').in('id', ids),
    supabase.from('stats').select('user_id, xp').in('user_id', ids),
  ]);

  const xpByUser = new Map<string, number>((stats ?? []).map((row) => [row.user_id, row.xp ?? 0]));

  return (profiles ?? []).map((profile) => ({
    id: profile.id,
    name: profile.name ?? 'Путник',
    emoji: profile.emoji ?? '🎲',
    xp: xpByUser.get(profile.id) ?? 0,
  }));
}
