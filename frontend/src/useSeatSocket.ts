import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { API_URL, getToken } from './api';
import type { AppNotification, SeatState } from './types';

export type SeatSocketHandlers = {
  onSeatUpdated?: (seatId: string, state: SeatState) => void;
  /** reason is set on session:force-ended: 'staff', 'usage_limit' (2h) or 'away_limit' (30min away). */
  onSessionEvent?: (event: string, sessionId: string, reason?: string) => void;
  onReconnect?: () => void;
  /** An admin added, moved or removed seats in this store: reload the seat map. */
  onLayoutChanged?: (storeId: string) => void;
  /** A notice for the signed-in user (e.g. 10 minutes left), pushed the moment the server creates it. */
  onNotification?: (notification: AppNotification) => void;
  onConnectionChange?: (connected: boolean) => void;
};

const SESSION_EVENTS = [
  'session:started',
  'session:away-started',
  'session:away-ended',
  'session:ended',
  'session:force-ended',
  'session:extended',
] as const;

/** Subscribes to the backend's Socket.IO broadcasts for the lifetime of the component. */
export function useSeatSocket(handlers: SeatSocketHandlers, enabled = true): void {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });

  useEffect(() => {
    if (!enabled) return;
    // The token puts this connection in the user's own room so personal notices reach it.
    const socket = io(API_URL, { transports: ['websocket', 'polling'], auth: { token: getToken() ?? undefined } });
    let connectedOnce = false;

    socket.on('connect', () => {
      ref.current.onConnectionChange?.(true);
      // Anything could have changed while we were offline, so resync.
      if (connectedOnce) ref.current.onReconnect?.();
      connectedOnce = true;
    });
    socket.on('disconnect', () => ref.current.onConnectionChange?.(false));
    socket.on('seat:updated', (p: { seatId: string; state: SeatState }) => ref.current.onSeatUpdated?.(p.seatId, p.state));
    socket.on('notification', (n: AppNotification) => ref.current.onNotification?.(n));
    socket.on('store:layout-changed', (p: { storeId: string }) => ref.current.onLayoutChanged?.(p.storeId));
    for (const event of SESSION_EVENTS) {
      socket.on(event, (p: { sessionId: string; reason?: string }) =>
        ref.current.onSessionEvent?.(event, p.sessionId, p.reason),
      );
    }

    return () => {
      socket.disconnect();
    };
  }, [enabled]);
}
