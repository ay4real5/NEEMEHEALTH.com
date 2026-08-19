import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';

/**
 * Minimal HTTP client for the caregiver app.
 *
 * Tokens live in the OS keychain via expo-secure-store, not AsyncStorage:
 * AsyncStorage is plain files readable on a rooted or jailbroken device, and
 * this token opens a patient's chart.
 *
 * A shared agency phone is the normal deployment, so sign-out must genuinely
 * clear credentials rather than merely navigate away.
 */

const ACCESS_TOKEN_KEY = 'alora.accessToken';
const REFRESH_TOKEN_KEY = 'alora.refreshToken';

const baseUrl =
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  process.env.EXPO_PUBLIC_API_URL ??
  'http://localhost:4000/api/v1';

let cachedAccessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export async function setTokens(accessToken: string, refreshToken: string): Promise<void> {
  cachedAccessToken = accessToken;
  await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken);
  await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
}

export async function clearTokens(): Promise<void> {
  cachedAccessToken = null;
  await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
  await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
}

async function getAccessToken(): Promise<string | null> {
  if (cachedAccessToken) return cachedAccessToken;
  cachedAccessToken = await SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
  return cachedAccessToken;
}

class HttpError extends Error {
  constructor(
    message: string,
    public readonly response: { status: number; body: unknown },
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  isRetry = false,
): Promise<T> {
  const token = await getAccessToken();

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (response.status === 401 && !isRetry) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return call<T>(method, path, body, true);
  }

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      (payload as { error?: { message?: string } } | null)?.error?.message ??
      `Request failed with status ${response.status}`;
    // The status travels with the error so the sync queue can tell a
    // permanent rejection from a transient one.
    throw new HttpError(message, { status: response.status, body: payload });
  }

  return (payload as { data: T }).data;
}

async function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
      if (!refreshToken) return null;

      try {
        const response = await fetch(`${baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        if (!response.ok) {
          await clearTokens();
          return null;
        }
        const payload = (await response.json()) as {
          data: { tokens: { accessToken: string; refreshToken: string } };
        };
        await setTokens(payload.data.tokens.accessToken, payload.data.tokens.refreshToken);
        return payload.data.tokens.accessToken;
      } catch {
        // Offline: keep the tokens. The queue will retry when there is signal.
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T>(path: string, body?: unknown) => call<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => call<T>('PATCH', path, body),
  delete: <T>(path: string) => call<T>('DELETE', path),
};

export { HttpError };
