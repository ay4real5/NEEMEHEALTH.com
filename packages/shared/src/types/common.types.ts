/** Primitives shared by every domain type. */

export type UUID = string;
/** ISO-8601 instant, e.g. `2026-08-19T14:05:00.000Z`. */
export type ISODateTime = string;
/** ISO-8601 calendar date, e.g. `2026-08-19`. */
export type ISODate = string;
/** 24h wall-clock time in the agency's timezone, e.g. `09:30`. */
export type TimeOfDay = string;

export interface Address {
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  zip: string;
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface Timestamped {
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface PaginationQuery {
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface PaginatedResult<T> {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrevious: boolean;
  };
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  correlationId: string;
  timestamp: ISODateTime;
}

export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    /** Field-level validation detail. Never contains PHI. */
    details?: Record<string, string[]>;
  };
  correlationId: string;
  timestamp: ISODateTime;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

export interface DateRange {
  from: ISODate;
  to: ISODate;
}
