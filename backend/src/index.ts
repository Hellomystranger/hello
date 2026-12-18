import express from "express";
import http from "node:http";
import crypto from "node:crypto";
import cors from "cors";
import helmet from "helmet";
import cookie from "cookie";
import { Server } from "socket.io";
import { MatchingQueue } from "./matching";

type Session = { userId: string; publicId: string; socketId?: string };
type Room = { id: string; participants: Map<string, string>; createdAt: number };
type Report = { id: string; reporterId: string; reportedId: string; category: string; status: string; createdAt: string };

const app = express();
const server = http.createServer(app);
const port = Number(process.env.PORT || 4000);
const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";

app.use(helmet());
app.use(cors({ origin: frontendUrl, credentials: true }));
app.use(express.json({ limit: "32kb" }));

const io = new Server(server, {
  cors: { origin: frontendUrl, credentials: true },
});

const sessions = new Map<string, Session>();
const sockets = new Map<string, Session>();
const rooms = new Map<string, Room>();
const queue = new MatchingQueue();
const reports: Report[] = [];
const bans = new Map<string, number>();
const blocked = new Set<string>();
const messageWindows = new Map<string, number[]>();
const conversationCount = { total: 0 };

function publicId() {
  return `Stranger-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function getCookieToken(raw: string | undefined) {
  if (!raw) return undefined;
  const parsed = cookie.parse(raw);
  return parsed.hellostranger_session;
}

function sessionFromSocket(socket: { handshake: { headers: { cookie?: string }; auth?: Record<string, unknown> } }) {
  const token = getCookieToken(socket.handshake.headers.cookie) || String(socket.handshake.auth?.sessionToken || "");
  return token ? sessions.get(token) : undefined;
}

function findRoomBySocket(socketId: string) {
  for (const room of rooms.values()) {
    if (room.participants.has(socketId)) return room;
  }
  return undefined;
}

function getPartner(room: Room, socketId: string) {
  for (const [participantSocket, participantUser] of room.participants) {
    if (participantSocket !== socketId) return { socketId: participantSocket, userId: participantUser };
  }
  return undefined;
}

function endRoom(room: Room, notifyPartner = true) {
  for (const [socketId] of room.participants) {
    if (notifyPartner) io.to(socketId).emit("chat_ended", { reason: "partner_disconnected" });
    const socket = io.sockets.sockets.get(socketId);
    if (socket) socket.data.roomId = undefined;
  }
  rooms.delete(room.id);
}

function canSend(socketId: string) {
  const now = Date.now();
  const timestamps = (messageWindows.get(socketId) || []).filter(time => now - time < 10_000);
  if (timestamps.length >= 20) return false;
  timestamps.push(now);
  messageWindows.set(socketId, timestamps);
  return true;
}

app.get("/api/health", (_req, res) => res.json({ ok: true }));

app.get("/api/stats", (_req, res) => {
  res.json({
    connectedUsers: io.engine.clientsCount,
    waitingUsers: queue.size,
    activeRooms: rooms.size,
  });
});

app.post("/api/session", (req, res) => {
  const existing = getCookieToken(req.headers.cookie);
  if (existing && sessions.has(existing)) {
    const session = sessions.get(existing)!;
    res.json({ publicId: session.publicId });
    return;
  }

  const token = crypto.randomBytes(32).toString("hex");
  const userId = crypto.randomUUID();
  const session = { userId, publicId: publicId() };
  sessions.set(token, session);
  res.setHeader(
    "Set-Cookie",
    cookie.serialize("hellostranger_session", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    }),
  );
  res.json({ publicId: session.publicId });
});

app.post("/api/admin/login", (req, res) => {
  if (!process.env.ADMIN_PASSWORD) {
    res.status(503).json({ error: "Admin password is not configured" });
    return;
  }
  if (req.body?.password !== process.env.ADMIN_PASSWORD) {
    res.status(401).json({ error: "Invalid password" });
    return;
  }
  const token = crypto.randomBytes(24).toString("hex");
  res.setHeader("Set-Cookie", cookie.serialize("hellostranger_admin", token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 8,
  }));
  res.json({ ok: true });
});

app.get("/api/admin/dashboard", (req, res) => {
  if (!req.headers.cookie?.includes("hellostranger_admin=")) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  res.json({
    totalVisitors: sessions.size,
    connectedUsers: io.engine.clientsCount,
    waitingUsers: queue.size,
    activeRooms: rooms.size,
    totalConversations: conversationCount.total,
    reports,
    bannedUsers: [...bans.entries()].map(([publicId, until]) => ({ publicId, until })),
  });
});

io.on("connection", socket => {
  const session = sessionFromSocket(socket);
  if (!session) {
    socket.emit("error", { code: "INVALID_SESSION", message: "Create a session before chatting." });
    socket.disconnect(true);
    return;
  }
  if (bans.get(session.userId) && bans.get(session.userId)! > Date.now()) {
    socket.emit("error", { code: "BANNED", message: "This session is temporarily banned." });
    socket.disconnect(true);
    return;
  }

  sockets.set(socket.id, session);

  socket.on("join_queue", (payload: { interests?: unknown } = {}) => {
    if (findRoomBySocket(socket.id)) {
      socket.emit("error", { code: "ALREADY_IN_ROOM", message: "Disconnect before joining the queue." });
      return;
    }
    if (typeof payload !== "object") return;
    const rawInterests = Array.isArray(payload.interests) ? payload.interests : [];
    const interests = rawInterests
      .filter((item): item is string => typeof item === "string")
      .map(item => item.slice(0, 32))
      .slice(0, 10);

    const entry = { socketId: socket.id, userId: session.userId, publicId: session.publicId, interests };
    const match = queue.findFor(entry);
    if (!match) {
      queue.add(entry);
      socket.emit("queue_joined");
      socket.emit("searching");
      return;
    }

    queue.remove(match.socketId);
    const roomId = crypto.randomUUID();
    const room: Room = {
      id: roomId,
      participants: new Map([[socket.id, session.userId], [match.socketId, match.userId]]),
      createdAt: Date.now(),
    };
    rooms.set(roomId, room);
    socket.data.roomId = roomId;
    const matchSocket = io.sockets.sockets.get(match.socketId);
    if (matchSocket) matchSocket.data.roomId = roomId;
    conversationCount.total++;

    socket.emit("match_found", { roomId, strangerId: match.publicId });
    matchSocket?.emit("match_found", { roomId, strangerId: session.publicId });
  });

  socket.on("cancel_search", () => queue.remove(socket.id));

  socket.on("send_message", (payload: { message?: unknown } = {}) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return socket.emit("error", { code: "NOT_IN_ROOM", message: "You are not in a chat." });
    if (!canSend(socket.id)) return socket.emit("error", { code: "RATE_LIMITED", message: "Slow down." });
    if (typeof payload.message !== "string") return;
    const message = payload.message.trim().slice(0, 1000);
    if (!message) return;
    const partner = getPartner(room, socket.id);
    if (!partner) return;
    const data = { id: crypto.randomUUID(), message, timestamp: Date.now(), senderId: session.publicId };
    socket.emit("receive_message", { ...data, mine: true });
    io.to(partner.socketId).emit("receive_message", { ...data, mine: false });
  });

  socket.on("typing_start", () => {
    const room = findRoomBySocket(socket.id);
    const partner = room && getPartner(room, socket.id);
    if (partner) io.to(partner.socketId).emit("typing", { typing: true });
  });

  socket.on("typing_stop", () => {
    const room = findRoomBySocket(socket.id);
    const partner = room && getPartner(room, socket.id);
    if (partner) io.to(partner.socketId).emit("typing", { typing: false });
  });

  socket.on("next_stranger", () => {
    const room = findRoomBySocket(socket.id);
    if (room) {
      const partner = getPartner(room, socket.id);
      rooms.delete(room.id);
      socket.data.roomId = undefined;
      if (partner) {
        const partnerSocket = io.sockets.sockets.get(partner.socketId);
        if (partnerSocket) partnerSocket.data.roomId = undefined;
        io.to(partner.socketId).emit("chat_ended", { reason: "stranger_next" });
      }
    }
    socket.emit("chat_ended", { reason: "next" });
  });

  socket.on("disconnect_chat", () => {
    const room = findRoomBySocket(socket.id);
    if (room) endRoom(room);
  });

  socket.on("report_user", (payload: { category?: unknown } = {}) => {
    const room = findRoomBySocket(socket.id);
    const partner = room && getPartner(room, socket.id);
    if (!partner) return socket.emit("error", { code: "NO_PARTNER", message: "No stranger to report." });
    const category = typeof payload.category === "string" ? payload.category.slice(0, 64) : "Other";
    reports.push({
      id: crypto.randomUUID(),
      reporterId: session.publicId,
      reportedId: [...sessions.values()].find(item => item.userId === partner.userId)?.publicId || "Unknown",
      category,
      status: "open",
      createdAt: new Date().toISOString(),
    });
    socket.emit("report_submitted");
  });

  socket.on("block_user", () => {
    const room = findRoomBySocket(socket.id);
    const partner = room && getPartner(room, socket.id);
    if (!partner) return;
    blocked.add(`${session.userId}:${partner.userId}`);
    queue.setBlock(session.userId, partner.userId);
  });

  socket.on("disconnect", () => {
    queue.remove(socket.id);
    sockets.delete(socket.id);
    const room = findRoomBySocket(socket.id);
    if (room) endRoom(room);
  });
});

server.listen(port, () => {
  console.log(`HelloStranger backend listening on http://localhost:${port}`);
});
