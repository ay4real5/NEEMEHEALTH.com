'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { getAccessToken } from '@/lib/api-client';

export interface LiveEvent {
  type:
    | 'visit:started'
    | 'visit:completed'
    | 'visit:late'
    | 'visit:noshow'
    | 'evv:exception'
    | 'shift:assigned'
    | 'shift:open';
  payload: Record<string, unknown>;
  receivedAt: number;
}

const EVENT_NAMES: LiveEvent['type'][] = [
  'visit:started',
  'visit:completed',
  'visit:late',
  'visit:noshow',
  'evv:exception',
  'shift:assigned',
  'shift:open',
];

/**
 * Connects to the live-monitor namespace.
 *
 * The socket is authenticated with the same access token as the REST API,
 * passed in the handshake. Because that token expires every fifteen minutes,
 * a disconnect is expected rather than exceptional - the hook reconnects with
 * whatever token is current instead of holding a stale one.
 */
export function useLiveSocket() {
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<LiveEvent | null>(null);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_WS_URL ?? 'http://localhost:4000';

    const socket = io(`${url}/live`, {
      // Read lazily so each reconnect attempt picks up a refreshed token.
      auth: (cb) => cb({ token: getAccessToken() ?? '' }),
      transports: ['websocket'],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 15_000,
    });

    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));

    for (const name of EVENT_NAMES) {
      socket.on(name, (payload: Record<string, unknown>) => {
        setLastEvent({ type: name, payload, receivedAt: Date.now() });
      });
    }

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  return { connected, lastEvent, socket: socketRef.current };
}
