import { useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  addFriendByCode,
  claimFriendCode,
  fetchFriends,
  removeFriend,
  type Friend,
} from '@/supabase/friends';
import { useApp } from '@/store/AppContext';
import { levelFromXp } from '@/utils/levels';

type LoadState = 'loading' | 'ready' | 'error';

export default function FriendsScreen() {
  const theme = useTheme();
  const { profile, isBackendConfigured, saveFriendCode, setShareLocation } = useApp();

  const [friends, setFriends] = useState<Friend[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [code, setCode] = useState(profile?.friendCode ?? '');
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteInput, setInviteInput] = useState('');
  const [sending, setSending] = useState(false);
  const [toggling, setToggling] = useState(false);

  const shareLocation = Boolean(profile?.shareLocation);

  const reload = useCallback(async () => {
    setLoadState('loading');
    const list = await fetchFriends();
    if (list === null) {
      setLoadState('error');
      return;
    }
    setFriends(list);
    setLoadState('ready');
  }, []);

  const ensureCode = useCallback(async () => {
    if (code || !profile) return code;
    const claimed = await claimFriendCode(profile);
    if (claimed) {
      setCode(claimed);
      await saveFriendCode(claimed);
      return claimed;
    }
    return null;
  }, [code, profile, saveFriendCode]);

  useFocusEffect(
    useCallback(() => {
      // При открытии экрана подтягиваем свой код (если его ещё нет) и список друзей.
      void ensureCode();
      void reload();
    }, [ensureCode, reload]),
  );

  const onCopy = async () => {
    const myCode = code || (await ensureCode());
    if (!myCode) {
      setNotice('Не удалось получить код. Проверь соединение и синхронизацию.');
      return;
    }
    await Clipboard.setStringAsync(myCode);
    Alert.alert('Скопировано', 'Код друга скопирован в буфер обмена.');
  };

  const onShare = async () => {
    const myCode = code || (await ensureCode());
    if (!myCode) {
      setNotice('Не удалось получить код. Проверь соединение и синхронизацию.');
      return;
    }
    await Share.share({
      message: `Добавь меня в друзья в RANDOM! Мой код друга: ${myCode}`,
    });
  };

  const onSend = async () => {
    if (sending) return;
    setSending(true);
    setNotice(null);
    try {
      const result = await addFriendByCode(inviteInput);
      if (!result.ok) {
        setNotice(result.message);
        return;
      }
      setInviteInput('');
      Alert.alert('Готово', `${result.friend.emoji} ${result.friend.name} теперь твой друг!`);
      await reload();
    } finally {
      setSending(false);
    }
  };

  const onRemove = (friend: Friend) => {
    Alert.alert('Удалить друга?', `${friend.emoji} ${friend.name} исчезнет из твоего списка.`, [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: async () => {
          const ok = await removeFriend(friend.id);
          if (ok) {
            setFriends((prev) => prev.filter((item) => item.id !== friend.id));
          }
        },
      },
    ]);
  };

  const onToggleShare = async (value: boolean) => {
    if (toggling) return;
    setToggling(true);
    try {
      await setShareLocation(value);
    } finally {
      setToggling(false);
    }
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            bounces={false}>
            {!isBackendConfigured ? (
              <ThemedView type="backgroundElement" style={styles.card}>
                <ThemedText type="smallBold">Бэкенд не настроен</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Друзья работают через Supabase. Скопируй .env.example в .env, укажи данные
                  проекта и обнови приложение.
                </ThemedText>
              </ThemedView>
            ) : (
              <>
                <ThemedView type="backgroundElement" style={styles.card}>
                  <ThemedText type="smallBold">Твой код друга</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    Друг вводит этот код в своём телефоне — и вы становитесь друзьями
                  </ThemedText>
                  {code ? (
                    <View style={[styles.codeBox, { backgroundColor: theme.primarySoft }]}>
                      <ThemedText style={[styles.codeText, { color: theme.primary }]}>
                        {code}
                      </ThemedText>
                    </View>
                  ) : (
                    <ActivityIndicator color={theme.primary} />
                  )}
                  {notice && (
                    <ThemedText type="small" style={{ color: theme.danger }}>
                      {notice}
                    </ThemedText>
                  )}
                  <View style={styles.buttonRow}>
                    <Pressable
                      onPress={onCopy}
                      style={({ pressed }) => [
                        styles.button,
                        { backgroundColor: theme.primary },
                        pressed && styles.pressed,
                      ]}>
                      <ThemedText style={styles.buttonLabel}>Копировать</ThemedText>
                    </Pressable>
                    <Pressable
                      onPress={onShare}
                      style={({ pressed }) => [
                        styles.button,
                        { backgroundColor: theme.accent },
                        pressed && styles.pressed,
                      ]}>
                      <ThemedText style={styles.buttonLabel}>Поделиться</ThemedText>
                    </Pressable>
                  </View>
                </ThemedView>

                <ThemedView type="backgroundElement" style={styles.card}>
                  <ThemedText type="smallBold">Добавить друга по коду</ThemedText>
                  <TextInput
                    value={inviteInput}
                    onChangeText={(value) => {
                      setInviteInput(value.toUpperCase());
                      setNotice(null);
                    }}
                    placeholder="Код друга"
                    placeholderTextColor={theme.textSecondary}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={12}
                    style={[
                      styles.input,
                      { backgroundColor: theme.background, color: theme.text },
                    ]}
                  />
                  <Pressable
                    onPress={onSend}
                    disabled={sending || inviteInput.trim().length < 4}
                    style={({ pressed }) => [
                      styles.button,
                      styles.fullWidth,
                      { backgroundColor: theme.primary },
                      pressed && styles.pressed,
                      (sending || inviteInput.trim().length < 4) && styles.disabled,
                    ]}>
                    <ThemedText style={styles.buttonLabel}>
                      {sending ? 'Отправляем…' : 'Отправить запрос'}
                    </ThemedText>
                  </Pressable>
                </ThemedView>

                <ThemedView type="backgroundElement" style={styles.card}>
                  <ThemedText type="smallBold">Показывать меня на карте</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    Друзья увидят твою точку на карте. Видят её только те, у кого эта настройка
                    тоже включена.
                  </ThemedText>
                  <View style={styles.toggleRow}>
                    <ThemedText type="small" style={{ flex: 1 }}>
                      {shareLocation ? 'Включено' : 'Выключено'}
                    </ThemedText>
                    <Switch
                      value={shareLocation}
                      onValueChange={onToggleShare}
                      disabled={toggling}
                      trackColor={{ true: theme.primary, false: theme.backgroundSelected }}
                      thumbColor="#ffffff"
                    />
                  </View>
                </ThemedView>

                <ThemedText type="smallBold" style={styles.sectionLabel}>
                  Друзья · {friends.length}
                </ThemedText>

                {loadState === 'loading' && friends.length === 0 && (
                  <ActivityIndicator color={theme.primary} style={styles.spinner} />
                )}

                {loadState === 'error' && (
                  <ThemedView type="backgroundElement" style={styles.card}>
                    <ThemedText type="small" themeColor="textSecondary">
                      Не удалось загрузить друзей. Проверь соединение.
                    </ThemedText>
                    <Pressable
                      onPress={reload}
                      style={({ pressed }) => [
                        styles.button,
                        styles.fullWidth,
                        { backgroundColor: theme.primary },
                        pressed && styles.pressed,
                      ]}>
                      <ThemedText style={styles.buttonLabel}>Повторить</ThemedText>
                    </Pressable>
                  </ThemedView>
                )}

                {loadState === 'ready' && friends.length === 0 && (
                  <ThemedView type="backgroundElement" style={styles.card}>
                    <ThemedText type="small" themeColor="textSecondary">
                      Пока пусто. Отправь свой код другу или введи его код сверху — и
                      приключения станут общими!
                    </ThemedText>
                  </ThemedView>
                )}

                {friends.map((friend) => {
                  const { level } = levelFromXp(friend.xp);
                  return (
                    <ThemedView key={friend.id} type="backgroundElement" style={styles.friendRow}>
                      <View
                        style={[
                          styles.friendAvatar,
                          { backgroundColor: theme.primarySoft, borderColor: theme.primary },
                        ]}>
                        <ThemedText style={styles.friendEmoji}>{friend.emoji}</ThemedText>
                      </View>
                      <View style={styles.friendBody}>
                        <ThemedText type="smallBold">{friend.name}</ThemedText>
                        <ThemedText type="small" themeColor="textSecondary">
                          Уровень {level} · {friend.xp} XP
                        </ThemedText>
                      </View>
                      <Pressable
                        onPress={() => onRemove(friend)}
                        hitSlop={8}
                        style={({ pressed }) => [styles.removeButton, pressed && styles.pressed]}>
                        <ThemedText type="small" style={{ color: theme.danger }}>
                          Удалить
                        </ThemedText>
                      </Pressable>
                    </ThemedView>
                  );
                })}
              </>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  scroll: {
    padding: Spacing.four,
    gap: Spacing.three,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  card: {
    padding: Spacing.three,
    borderRadius: Spacing.four,
    gap: Spacing.two,
  },
  codeBox: {
    alignItems: 'center',
    paddingVertical: Spacing.two + Spacing.one,
    borderRadius: Spacing.three,
  },
  codeText: {
    fontSize: 28,
    lineHeight: 36,
    fontWeight: 800,
    letterSpacing: 4,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  button: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.two + Spacing.one,
    borderRadius: Spacing.three,
  },
  fullWidth: {
    marginTop: Spacing.one,
  },
  buttonLabel: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: 700,
  },
  pressed: {
    opacity: 0.8,
  },
  disabled: {
    opacity: 0.5,
  },
  input: {
    borderRadius: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + Spacing.one,
    fontSize: 18,
    fontWeight: 700,
    letterSpacing: 2,
  },
  sectionLabel: {
    marginTop: Spacing.one,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  spinner: {
    marginVertical: Spacing.three,
  },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + Spacing.one,
    padding: Spacing.three,
    borderRadius: Spacing.four,
  },
  friendAvatar: {
    width: 44,
    height: 44,
    borderRadius: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  friendEmoji: {
    fontSize: 24,
    lineHeight: 30,
  },
  friendBody: {
    flex: 1,
    gap: Spacing.half,
  },
  removeButton: {
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.two,
  },
});
