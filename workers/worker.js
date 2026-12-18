const corsHeaders = origin => ({
  "Access-Control-Allow-Origin": origin || "*",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
});

async function sign(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function createSessionToken(secret) {
  const random = crypto.randomUUID();
  const publicId = `Stranger-${random.replaceAll("-", "").slice(0, 6).toUpperCase()}`;
  const payload = `${random}:${publicId}`;
  const signature = await sign(secret, payload);
  return { token: `${payload}:${signature}`, publicId };
}

async function verifySessionToken(secret, token) {
  if (!token) return null;
  const parts = token.split(":");
  if (parts.length !== 3) return null;
  const [id, publicId, signature] = parts;
  const expected = await sign(secret, `${id}:${publicId}`);
  if (signature !== expected) return null;
  return { id, publicId };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(env.FRONTEND_URL) });
    }

    if (url.pathname === "/api/health") {
      return Response.json({ ok: true }, { headers: corsHeaders(env.FRONTEND_URL) });
    }

    if (url.pathname === "/api/session" && request.method === "POST") {
      const secret = env.SESSION_SECRET || "development-only-change-me";
      const existing = request.headers.get("Cookie")?.match(/hellostranger_session=([^;]+)/)?.[1];
      const verified = await verifySessionToken(secret, existing);
      if (verified) {
        return Response.json({ publicId: verified.publicId, token: existing }, {
          headers: corsHeaders(env.FRONTEND_URL),
        });
      }
      const session = await createSessionToken(secret);
      const headers = new Headers(corsHeaders(env.FRONTEND_URL));
      headers.append("Set-Cookie", `hellostranger_session=${encodeURIComponent(session.token)}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${60 * 60 * 24 * 30}`);
      return Response.json({ publicId: session.publicId, token: session.token }, { headers });
    }

    if (url.pathname === "/api/ws") {
      const upgrade = request.headers.get("Upgrade");
      if (upgrade !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      const token = url.searchParams.get("token") || "";
      const session = await verifySessionToken(env.SESSION_SECRET || "development-only-change-me", decodeURIComponent(token));
      if (!session) return new Response("Invalid session", { status: 401 });
      const id = env.CHAT_COORDINATOR.idFromName("global");
      const coordinator = env.CHAT_COORDINATOR.get(id);
      return coordinator.fetch(new Request(`${url.origin}/socket?session=${encodeURIComponent(JSON.stringify(session))}`, request));
    }

    if (url.pathname === "/api/stats") {
      const id = env.CHAT_COORDINATOR.idFromName("global");
      const coordinator = env.CHAT_COORDINATOR.get(id);
      return coordinator.fetch(new Request(`${url.origin}/stats`));
    }

    if (url.pathname === "/api/admin/login" && request.method === "POST") {
      const body = await request.json();
      if (body.password !== env.ADMIN_PASSWORD) {
        return Response.json({ error: "Invalid password" }, { status: 401, headers: corsHeaders(env.FRONTEND_URL) });
      }
      const token = crypto.randomUUID();
      const headers = new Headers(corsHeaders(env.FRONTEND_URL));
      headers.append("Set-Cookie", `hellostranger_admin=${token}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=28800`);
      return Response.json({ ok: true }, { headers });
    }

    if (url.pathname === "/api/admin/dashboard") {
      const cookie = request.headers.get("Cookie") || "";
      if (!cookie.includes("hellostranger_admin=")) {
        return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders(env.FRONTEND_URL) });
      }
      const id = env.CHAT_COORDINATOR.idFromName("global");
      const coordinator = env.CHAT_COORDINATOR.get(id);
      return coordinator.fetch(new Request(`${url.origin}/admin`));
    }

    return new Response("Not found", { status: 404, headers: corsHeaders(env.FRONTEND_URL) });
  },
};

export class ChatCoordinator {
  constructor(state) {
    this.state = state;
    this.clients = new Map();
    this.queue = [];
    this.rooms = new Map();
    this.reports = [];
    this.conversations = 0;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/stats") {
      return Response.json({
        connectedUsers: this.clients.size,
        waitingUsers: this.queue.length,
        activeRooms: this.rooms.size,
      });
    }
    if (url.pathname === "/admin") {
      return Response.json({
        totalVisitors: this.clients.size,
        connectedUsers: this.clients.size,
        waitingUsers: this.queue.length,
        activeRooms: this.rooms.size,
        totalConversations: this.conversations,
        reports: this.reports,
        bannedUsers: [],
      });
    }
    if (url.pathname !== "/socket") return new Response("Not found", { status: 404 });

    const pair = new WebSocketPair();
    const [client, server] = pair;
    const session = JSON.parse(url.searchParams.get("session"));
    const socketId = crypto.randomUUID();
    this.clients.set(socketId, { server, session, roomId: null });
    server.accept();
    server.addEventListener("close", () => this.disconnect(socketId));
    server.addEventListener("error", () => this.disconnect(socketId));
    server.addEventListener("message", event => this.handleMessage(socketId, event.data));
    return new Response(null, { status: 101, webSocket: client });
  }

  send(socketId, event, payload = {}) {
    const client = this.clients.get(socketId);
    if (client?.server.readyState === 1) client.server.send(JSON.stringify({ event, payload }));
  }

  findRoom(socketId) {
    const client = this.clients.get(socketId);
    if (!client?.roomId) return null;
    return this.rooms.get(client.roomId) || null;
  }

  handleMessage(socketId, raw) {
    let data;
    try { data = JSON.parse(raw); } catch { return; }
    const client = this.clients.get(socketId);
    if (!client || typeof data.event !== "string") return;
    const payload = data.payload && typeof data.payload === "object" ? data.payload : {};

    if (data.event === "join_queue") {
      if (client.roomId) return;
      const interests = Array.isArray(payload.interests)
        ? payload.interests.filter(i => typeof i === "string").slice(0, 10)
        : [];
      const waiting = this.queue.find(entry =>
        entry.socketId !== socketId &&
        entry.session.id !== client.session.id,
      );
      if (!waiting) {
        this.queue.push({ socketId, session: client.session, interests });
        this.send(socketId, "searching");
        return;
      }
      this.queue = this.queue.filter(entry => entry.socketId !== waiting.socketId);
      const roomId = crypto.randomUUID();
      const room = { id: roomId, participants: [socketId, waiting.socketId] };
      this.rooms.set(roomId, room);
      client.roomId = roomId;
      const waitingClient = this.clients.get(waiting.socketId);
      if (waitingClient) waitingClient.roomId = roomId;
      this.conversations++;
      this.send(socketId, "match_found", { strangerId: waiting.session.publicId });
      this.send(waiting.socketId, "match_found", { strangerId: client.session.publicId });
    }

    if (data.event === "cancel_search") {
      this.queue = this.queue.filter(entry => entry.socketId !== socketId);
    }

    if (data.event === "send_message") {
      const room = this.findRoom(socketId);
      const message = typeof payload.message === "string" ? payload.message.trim().slice(0, 1000) : "";
      if (!room || !message) return;
      const partnerId = room.participants.find(id => id !== socketId);
      if (!partnerId) return;
      const messagePayload = { id: crypto.randomUUID(), message, timestamp: Date.now(), mine: true };
      this.send(socketId, "receive_message", messagePayload);
      this.send(partnerId, "receive_message", { ...messagePayload, mine: false });
    }

    if (data.event === "typing_start" || data.event === "typing_stop") {
      const room = this.findRoom(socketId);
      if (!room) return;
      const partnerId = room.participants.find(id => id !== socketId);
      if (partnerId) this.send(partnerId, "typing", { typing: data.event === "typing_start" });
    }

    if (data.event === "next_stranger") this.next(socketId);
    if (data.event === "disconnect_chat") this.endRoom(socketId, "partner_disconnected");
    if (data.event === "report_user") {
      const room = this.findRoom(socketId);
      if (!room) return;
      const partnerId = room.participants.find(id => id !== socketId);
      const partner = partnerId ? this.clients.get(partnerId) : null;
      this.reports.push({
        id: crypto.randomUUID(),
        reporterId: client.session.publicId,
        reportedId: partner?.session.publicId || "Unknown",
        category: typeof payload.category === "string" ? payload.category.slice(0, 64) : "Other",
        status: "open",
        createdAt: new Date().toISOString(),
      });
      this.send(socketId, "report_submitted");
    }
  }

  next(socketId) {
    const room = this.findRoom(socketId);
    if (room) {
      for (const participantId of room.participants) {
        const participant = this.clients.get(participantId);
        if (participant) participant.roomId = null;
        if (participantId !== socketId) this.send(participantId, "chat_ended", { reason: "stranger_next" });
      }
      this.rooms.delete(room.id);
    }
    this.send(socketId, "chat_ended", { reason: "next" });
  }

  endRoom(socketId, reason) {
    const room = this.findRoom(socketId);
    if (!room) return;
    for (const participantId of room.participants) {
      const participant = this.clients.get(participantId);
      if (participant) participant.roomId = null;
      this.send(participantId, "chat_ended", { reason });
    }
    this.rooms.delete(room.id);
  }

  disconnect(socketId) {
    this.queue = this.queue.filter(entry => entry.socketId !== socketId);
    const room = this.findRoom(socketId);
    if (room) this.endRoom(socketId, "partner_disconnected");
    this.clients.delete(socketId);
  }
}
