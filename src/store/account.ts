import * as Crypto from 'expo-crypto';

import { loadJSON, removeJSON, saveJSON, StorageKeys } from '@/store/storage';

export const LOGIN_MIN_LENGTH = 3;
export const LOGIN_MAX_LENGTH = 20;
export const PASSWORD_MIN_LENGTH = 6;

/** Латиница, цифры и символы `. _ -`. */
const LOGIN_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9])?$/;

/**
 * Локальный аккаунт: живёт только на этом устройстве, в сеть ничего не уходит.
 * Пароль хранится хэшированным (SHA-256 + персональная соль), открытым текстом его нет.
 */
export type Account = {
  login: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
};

/** Активная сессия: пользователь вошёл на этом устройстве. */
export type Session = {
  login: string;
  signedInAt: string;
};

export type AuthResult = { ok: true } | { ok: false; error: string };

export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}

/** Текст ошибки на русском или null, если логин в порядке. */
export function validateLogin(login: string): string | null {
  const value = normalizeLogin(login);
  if (value.length < LOGIN_MIN_LENGTH) return `Логин — минимум ${LOGIN_MIN_LENGTH} символа`;
  if (value.length > LOGIN_MAX_LENGTH) return `Логин — максимум ${LOGIN_MAX_LENGTH} символов`;
  if (!LOGIN_PATTERN.test(value)) return 'Логин: латиница, цифры и символы . _ -';
  return null;
}

/** Текст ошибки на русском или null, если пароль в порядке. */
export function validatePassword(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Пароль — минимум ${PASSWORD_MIN_LENGTH} символов`;
  return null;
}

function randomSalt(): string {
  const bytes = Crypto.getRandomBytes(16);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hashPassword(password: string, salt: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${password}`);
}

async function startSession(login: string): Promise<void> {
  const session: Session = { login, signedInAt: new Date().toISOString() };
  await saveJSON(StorageKeys.session, session);
}

/** Активная сессия или null, если на устройстве никто не входил. */
export async function loadSession(): Promise<Session | null> {
  return loadJSON<Session>(StorageKeys.session);
}

/** Сохранённый на устройстве аккаунт или null, если регистрации ещё не было. */
export async function loadAccount(): Promise<Account | null> {
  return loadJSON<Account>(StorageKeys.account);
}

export async function endSession(): Promise<void> {
  await removeJSON(StorageKeys.session);
}

/** Регистрация: сохраняет логин с хэшем пароля и сразу «входит». */
export async function registerAccount(login: string, password: string): Promise<AuthResult> {
  const normalized = normalizeLogin(login);

  const loginError = validateLogin(normalized);
  if (loginError) return { ok: false, error: loginError };
  const passwordError = validatePassword(password);
  if (passwordError) return { ok: false, error: passwordError };

  const existing = await loadJSON<Account>(StorageKeys.account);
  if (existing && existing.login === normalized) {
    return { ok: false, error: 'Этот логин уже занят. Попробуй войти.' };
  }

  const salt = randomSalt();
  const passwordHash = await hashPassword(password, salt);
  const account: Account = {
    login: normalized,
    salt,
    passwordHash,
    createdAt: new Date().toISOString(),
  };

  await saveJSON(StorageKeys.account, account);
  await startSession(normalized);
  return { ok: true };
}

/** Вход: сверяет пароль с сохранённым хэшем. */
export async function signInWithLogin(login: string, password: string): Promise<AuthResult> {
  const normalized = normalizeLogin(login);

  const loginError = validateLogin(normalized);
  if (loginError) return { ok: false, error: loginError };
  const passwordError = validatePassword(password);
  if (passwordError) return { ok: false, error: passwordError };

  const account = await loadJSON<Account>(StorageKeys.account);
  if (!account || account.login !== normalized) {
    return { ok: false, error: 'Неверный логин или пароль.' };
  }

  const passwordHash = await hashPassword(password, account.salt);
  if (passwordHash !== account.passwordHash) {
    return { ok: false, error: 'Неверный логин или пароль.' };
  }

  await startSession(normalized);
  return { ok: true };
}
