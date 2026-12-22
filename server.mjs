/**
 * Custom Node server: Next.js + Socket.IO for Zalo OA inbox + Zalo Desk realtime.
 * Must run with plain `node` (not tsx) so Next AsyncLocalStorage stays intact.
 */
import "./ws-env.mjs";
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { parse } from "node:url";
import { createRequire } from "node:module";
import { parse as parseCookie } from "cookie";
import next from "next";
import { PrismaClient } from "@prisma/client";
import { Server as SocketServer } from "socket.io";

// @next/env is CJS — load before Next/Socket handshake auth reads SESSION_SECRET.
const require = createRequire(import.meta.url);
require("@next/env").loadEnvConfig(process.cwd());

const ZALO_SOCKET_PATH = "/api/zalo/realtime";
const ZALO_DESK_SOCKET_PATH = "/api/zalo-desk/realtime";
const ZALO_ROOM_PANEL = "panel:zalo";
const COOKIE_NAME = "wewin_session";

const PANEL_ROLES = new Set([
  "ADMIN",
  "OFFICE",
  "ACA",
  "MARKETING",
  "ACCOUNTANT",
  "LEADER",
  "TEACHER",
  "TA",
]);

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "0.0.0.0";
const port = Number(process.env.PORT || (dev ? 3000 : 3002));

function sessionSecret() {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set in production");
  }
  return "wewin-dev-session-secret-change-me";
}

function decodeSession(token) {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", sessionSecret())
    .update(body)
    .digest("base64url");
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (data.exp && Date.now() > data.exp) return null;
    if (!data.id || !data.username || !data.role) return null;
    if (!PANEL_ROLES.has(data.role)) return null;
    return {
      id: data.id,
      email: data.email ?? null,
      username: data.username,
      fullName: data.fullName ?? null,
      role: data.role,
    };
  } catch {
    return null;
  }
}

// These transport keys mirror page-access.ts; the database supplies current exceptions.
function socketCanSee(account, key) {
  if (!PANEL_ROLES.has(account.role) || account.hiddenPages.includes(key)) return false;
  if (account.grantedPages.includes(key)) return true;
  if (key.startsWith("tickets.")) return account.role !== "ACCOUNTANT";
  if (key === "zalo.oa" || key === "zalo.personal" || key === "zalo.messenger") {
    return account.role === "ADMIN" || account.role === "OFFICE";
  }
  return account.role === "ADMIN" || (account.role === "OFFICE" &&
    key === "zalo." + account.campus?.toLowerCase());
}

function attachAuth(io, page) {
  io.use(async (socket, nextAuth) => {
    try {
      const raw = socket.request.headers.cookie || "";
      const cookies = parseCookie(raw);
      const token = cookies[COOKIE_NAME];
      if (!token) {
        nextAuth(new Error("UNAUTHORIZED"));
        return;
      }
      const user = decodeSession(token);
      if (!user) {
        nextAuth(new Error("UNAUTHORIZED"));
        return;
      }
      const db = globalThis.prisma ??= new PrismaClient();
      const account = await db.adminUser.findUnique({
        where: { id: user.id }, select: { role: true, campus: true, hiddenPages: true, grantedPages: true },
      });
      if (!account || !PANEL_ROLES.has(account.role)) {
        nextAuth(new Error("FORBIDDEN"));
        return;
      }
      Object.assign(user, account);
      const desk = ["zalo.xvnt", "zalo.ntl", "zalo.personal"].some(key => socketCanSee(account, key));
      if ((page === "zalo.oa" && !socketCanSee(account, page)) ||
          (page === "zalo.desk" && !desk)) {
        nextAuth(new Error("FORBIDDEN"));
        return;
      }
      socket.data.user = user;
      nextAuth();
    } catch {
      nextAuth(new Error("UNAUTHORIZED"));
    }
  });
}

// Separate namespace on the existing transport. Clients cannot select rooms,
// and this namespace never receives chat content or ticket details.
function attachSidebarNotices(io) {
  const notices = io.of("/notices");
  globalThis.__wewinNotices = notices;
  attachAuth(notices);
  notices.on("connection", socket => {
    const { id } = socket.data.user;
    void socket.join(`user:${id}`);
    if (["bugs", "features"].some(tab => socketCanSee(socket.data.user, "tickets." + tab))) void socket.join("tickets");
    if (socketCanSee(socket.data.user, "zalo.oa")) void socket.join("zalo");
  });
}

function attachZaloRealtime(io) {
  globalThis.__wewinZaloIo = io;
  attachAuth(io, "zalo.oa");

  io.on("connection", (socket) => {
    void socket.join(ZALO_ROOM_PANEL);

    socket.on("conversation:join", (conversationId) => {
      if (typeof conversationId !== "string" || !conversationId.trim()) return;
      const id = conversationId.trim().slice(0, 64);
      void socket.join(`conversation:${id}`);
    });

    socket.on("conversation:leave", (conversationId) => {
      if (typeof conversationId !== "string" || !conversationId.trim()) return;
      const id = conversationId.trim().slice(0, 64);
      void socket.leave(`conversation:${id}`);
    });
  });
}

function attachZaloDeskRealtime(io) {
  globalThis.__wewinZaloDeskIo = io;
  attachAuth(io, "zalo.desk");

  // Desk publishers deliver directly to sockets after checking current campus.
  // Client-selected account/conversation rooms never authorize data delivery.

}

function isSocketPath(url, socketPath) {
  return (
    url === socketPath ||
    url.startsWith(`${socketPath}?`) ||
    url.startsWith(`${socketPath}/`)
  );
}

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app
  .prepare()
  .then(() => {
    // Bare server first so Socket.IO can register its request listener before Next.
    const server = createServer();

    const io = new SocketServer(server, {
      path: ZALO_SOCKET_PATH,
      addTrailingSlash: false,
      cors: { origin: false },
      transports: ["polling", "websocket"],
    });
    attachZaloRealtime(io);
    attachSidebarNotices(io);

    const deskIo = new SocketServer(server, {
      path: ZALO_DESK_SOCKET_PATH,
      addTrailingSlash: false,
      cors: { origin: false },
      transports: ["polling", "websocket"],
    });
    attachZaloDeskRealtime(deskIo);

    server.on("request", (req, res) => {
      try {
        const url = req.url || "/";
        // Engine.IO already claimed these paths — do not let Next 404 them.
        if (
          isSocketPath(url, ZALO_SOCKET_PATH) ||
          isSocketPath(url, ZALO_DESK_SOCKET_PATH)
        ) {
          return;
        }
        const parsedUrl = parse(url, true);
        void handle(req, res, parsedUrl);
      } catch (err) {
        console.error("[server] request error", err);
        res.statusCode = 500;
        res.end("internal server error");
      }
    });

    server.listen(port, hostname, () => {
      console.log(
        `> Ready on http://${hostname}:${port} (Socket.IO ${ZALO_SOCKET_PATH}, ${ZALO_DESK_SOCKET_PATH})`,
      );
    });
  })
  .catch((err) => {
    console.error("[server] failed to start", err);
    process.exit(1);
  });
