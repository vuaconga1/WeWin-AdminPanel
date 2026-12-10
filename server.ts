/**
 * Custom Node server: Next.js + Socket.IO for Zalo OA inbox realtime.
 * Use `npm run dev` / `npm start` (not plain `next start`) so the hub shares process memory.
 */
import { createServer } from "node:http";
import { parse } from "node:url";
import next from "next";
import { Server as SocketServer } from "socket.io";
import { attachZaloRealtime } from "./src/lib/zalo/realtime";
import { ZALO_SOCKET_PATH } from "./src/lib/zalo/realtime-events";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "0.0.0.0";
const port = Number(process.env.PORT || (dev ? 3000 : 3002));

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app
  .prepare()
  .then(() => {
    const server = createServer((req, res) => {
      try {
        const parsedUrl = parse(req.url || "/", true);
        void handle(req, res, parsedUrl);
      } catch (err) {
        console.error("[server] request error", err);
        res.statusCode = 500;
        res.end("internal server error");
      }
    });

    const io = new SocketServer(server, {
      path: ZALO_SOCKET_PATH,
      addTrailingSlash: false,
      cors: {
        origin: false,
      },
      transports: ["websocket", "polling"],
    });

    attachZaloRealtime(io);

    server.listen(port, hostname, () => {
      console.log(
        `> Ready on http://${hostname}:${port} (Socket.IO ${ZALO_SOCKET_PATH})`,
      );
    });
  })
  .catch((err) => {
    console.error("[server] failed to start", err);
    process.exit(1);
  });
