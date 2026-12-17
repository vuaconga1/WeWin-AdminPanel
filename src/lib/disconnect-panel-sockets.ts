import "server-only";
import type { Server } from "socket.io";

/** Drop existing subscriptions when a user's permissions change. */
export function disconnectPanelSockets(id: string) {
  const runtime = globalThis as typeof globalThis & {
    __wewinZaloIo?: Server;
    __wewinZaloDeskIo?: Server;
  };
  for (const namespace of [runtime.__wewinNotices, runtime.__wewinZaloIo?.of("/"), runtime.__wewinZaloDeskIo?.of("/")]) {
    if (!namespace) continue;
    for (const socket of namespace.sockets.values()) {
      if (socket.data.user?.id === id) socket.disconnect(true);
    }
  }
}
