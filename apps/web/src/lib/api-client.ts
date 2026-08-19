import axios, { AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import type { ApiResponse, AuthTokens } from '@alora/shared';

/**
 * API client for the admin dashboard.
 *
 * Two decisions worth knowing about:
 *
 *  1. **Tokens live in memory, not localStorage.** A dashboard that renders
 *     PHI is a high-value XSS target, and anything in localStorage is readable
 *     by injected script. The refresh token is held in an httpOnly cookie set
 *     by the API; the access token is kept in a module-scoped variable and
 *     re-acquired on reload.
 *
 *  2. **One refresh at a time.** When several queries 401 simultaneously
 *     (which is the normal case on a dashboard with a dozen widgets), they
 *     queue behind a single refresh rather than each firing their own and
 *     invalidating each other's rotated token.
 */

let accessToken: string | null = null;
let refreshPromise: Promise<string> | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

const baseURL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export const api: AxiosInstance = axios.create({
  baseURL,
  timeout: 30_000,
  // Carries the httpOnly refresh cookie.
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as InternalAxiosRequestConfig & { _retried?: boolean };

    // Only retry once, and never for the refresh call itself.
    if (
      error.response?.status !== 401 ||
      original?._retried ||
      original?.url?.includes('/auth/refresh')
    ) {
      return Promise.reject(error);
    }

    original._retried = true;

    try {
      const token = await refreshAccessToken();
      original.headers.Authorization = `Bearer ${token}`;
      return api(original);
    } catch (refreshError) {
      // The session is genuinely over: idle timeout, revocation, or a replayed
      // token. Clear state and let the app route to login.
      setAccessToken(null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('alora:session-expired'));
      }
      return Promise.reject(refreshError);
    }
  },
);

async function refreshAccessToken(): Promise<string> {
  // Collapse concurrent refreshes onto one in-flight request.
  if (!refreshPromise) {
    refreshPromise = axios
      .post<ApiResponse<{ tokens: AuthTokens }>>(
        `${baseURL}/auth/refresh`,
        {},
        { withCredentials: true },
      )
      .then((response) => {
        if (!response.data.success) throw new Error('Refresh failed.');
        const token = response.data.data.tokens.accessToken;
        setAccessToken(token);
        return token;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

/** Unwraps the API envelope so callers work with the payload directly. */
export async function request<T>(
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  url: string,
  data?: unknown,
  params?: Record<string, unknown>,
): Promise<T> {
  const response = await api.request<ApiResponse<T>>({ method, url, data, params });
  if (!response.data.success) {
    throw new ApiRequestError(response.data.error.message, response.data.error.code);
  }
  return response.data.data;
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly details?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** Turns an axios failure into the API's error shape, for display. */
export function toApiError(error: unknown): ApiRequestError {
  if (error instanceof ApiRequestError) return error;

  if (axios.isAxiosError(error)) {
    const body = error.response?.data as
      | { error?: { message: string; code: string; details?: Record<string, string[]> } }
      | undefined;
    if (body?.error) {
      return new ApiRequestError(body.error.message, body.error.code, body.error.details);
    }
    if (error.code === 'ECONNABORTED') {
      return new ApiRequestError('The request timed out. Please try again.', 'TIMEOUT');
    }
    return new ApiRequestError('Could not reach the server.', 'NETWORK_ERROR');
  }

  return new ApiRequestError('An unexpected error occurred.', 'UNKNOWN');
}
