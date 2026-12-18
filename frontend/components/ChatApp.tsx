"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Bookmark,
  Flag,
  LogOut,
  MessageCircle,
  Moon,
  MoreVertical,
  RotateCcw,
  Send,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { createBrowserSupabase } from "../lib/supabase";
import { applyTheme, getSavedTheme } from "../lib/theme";

type Message = {
  id: string;
  message: string;
  mine: boolean;
  timestamp: number;
  delivery?: "sending" | "sent" | "delivered";
};

type ChatSnapshot = {
  roomId: string;
  messages: Message[];
};

export default function ChatApp({ interests, onClose }: { interests: string[]; onClose: () => void }) {
  const [status, setStatus] = useState<"idle" | "connecting" | "searching" | "matched" | "chatting" | "reconnecting" | "disconnected" | "ended">("searching");
  const [messages, setMessages] = useState<Message[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const snapshot = JSON.parse(sessionStorage.getItem("hellostranger_chat_messages") || "null") as ChatSnapshot | null;
      return snapshot?.messages || [];
    } catch {
      return [];
    }
  });
  const [draft, setDraft] = useState("");
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const [category, setCategory] = useState("Harassment");
  const [menuOpen, setMenuOpen] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState(0);
  const [dark, setDark] = useState(() => getSavedTheme() === "dark");
  const [soundOn, setSoundOn] = useState(true);
  const [alertsOn, setAlertsOn] = useState(false);
  const [endedReason, setEndedReason] = useState<"left" | "ended">("left");
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"end" | "next">("end");
  const [strangerLeftOpen, setStrangerLeftOpen] = useState(false);
  const [partnerStatus, setPartnerStatus] = useState<"connected" | "reconnecting" | "disconnected">("connected");
  const bottomRef = useRef<HTMLDivElement>(null);
  const supabaseRef = useRef<SupabaseClient | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const roomRef = useRef<string | null>(null);
  const connectionIdRef = useRef<string>(crypto.randomUUID());
  const disconnectTonePlayedRef = useRef(false);
  const connectedTonePlayedRef = useRef(false);
  const incomingMessageRefs = useRef<Map<string, HTMLElement>>(new Map());
  const seenSentRef = useRef<Set<string>>(new Set());

  function playChatTone(kind: "connected" | "disconnected" | "outgoing" | "incoming") {
    if (!soundOn) return;
    if (kind === "disconnected" && disconnectTonePlayedRef.current) return;
    if (kind === "connected" && connectedTonePlayedRef.current) return;
    if (kind === "disconnected") disconnectTonePlayedRef.current = true;
    if (kind === "connected") connectedTonePlayedRef.current = true;
    try {
      const context = new AudioContext();
      const notes =
        kind === "connected"
          ? [740, 920]
          : kind === "disconnected"
            ? [520, 390, 260]
            : kind === "outgoing"
              ? [620]
              : [880, 1040];
      notes.forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const start = context.currentTime + index * (kind === "disconnected" ? 0.16 : 0.12);
        oscillator.type = kind === "disconnected" ? "triangle" : "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(kind === "disconnected" ? 0.18 : kind === "incoming" ? 0.09 : 0.055, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + (kind === "disconnected" ? 0.28 : 0.18));
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(start);
        oscillator.stop(start + (kind === "disconnected" ? 0.28 : 0.18));
      });
      window.setTimeout(() => void context.close(), kind === "disconnected" ? 900 : kind === "incoming" ? 400 : 300);
    } catch {
      // Browser audio policies may block sound until the user interacts.
    }
  }

  function emitEvent(event: string, payload: Record<string, unknown> = {}) {
    channelRef.current?.send({
      type: "broadcast",
      event,
      payload,
    });
  }

  useEffect(() => {
    let disposed = false;
    let pollTimer: number | undefined;
    let heartbeatTimer: number | undefined;
    let missingRoomPolls = 0;

    async function connectRoom(supabase: SupabaseClient) {
      supabaseRef.current = supabase;
      setStatus("searching");
      let session = await supabase.auth.getSession();
      if (!session.data.session) {
        const signIn = await supabase.auth.signInAnonymously();
        if (signIn.error) throw signIn.error;
      }
      await supabase.rpc("heartbeat_chat_presence", {
        p_connection_id: connectionIdRef.current,
      });
      heartbeatTimer = window.setInterval(() => {
        if (!disposed && document.visibilityState === "visible") {
          void supabase.rpc("heartbeat_chat_presence", {
            p_connection_id: connectionIdRef.current,
          });
        }
      }, 5000);
      const activeRoom = await supabase.rpc("get_active_room");
      const active = activeRoom.data as {
        status?: string;
        room_id?: string;
        stranger_id?: string;
      } | null;

      if (active?.status === "matched" && active.room_id) {
        await openRoom(supabase, active.room_id, active.stranger_id, true);
        setStatus("chatting");
      } else {
        setStatus("searching");
      }

      if (active?.status === "matched" && active.room_id) {
        // The existing room is restored; do not enqueue a duplicate search.
      } else {
      const join = await supabase.rpc("join_chat_queue", {
        p_interests: interests,
        p_connection_id: connectionIdRef.current,
      });
      if (join.error) throw join.error;
      const result = join.data as { status?: string; room_id?: string; stranger_id?: string; error?: string };
      if (result.error) throw new Error(result.error);

      if (result.status === "matched" && result.room_id) {
        await openRoom(supabase, result.room_id, result.stranger_id);
      }
      }

      pollTimer = window.setInterval(async () => {
        if (disposed) return;
        const active = await supabase.rpc("get_active_room");
        const room = active.data as { status?: string; room_id?: string; stranger_id?: string };
        if (!room || room.status !== "matched" || !room.room_id) {
          if (!roomRef.current) return;
          missingRoomPolls++;
          if (missingRoomPolls >= 3) {
            setPartnerStatus("reconnecting");
          }
          if (missingRoomPolls >= 25) {
            channelRef.current?.unsubscribe();
            channelRef.current = null;
            setEndedReason("left");
            setStrangerLeftOpen(true);
            setStatus("chatting");
            setPartnerStatus("disconnected");
            playChatTone("disconnected");
            setTyping(false);
          }
          return;
        }
        missingRoomPolls = 0;
        setPartnerStatus("connected");
        if (roomRef.current !== room.room_id) {
          await openRoom(supabase, room.room_id, room.stranger_id);
        }
      }, 800);
    }

    async function openRoom(
      supabase: SupabaseClient,
      roomId: string,
      _strangerId?: string,
      preserveMessages = false,
    ) {
      roomRef.current = roomId;
      disconnectTonePlayedRef.current = false;
      connectedTonePlayedRef.current = false;
      if (!preserveMessages) setMessages([]);
      setEndedReason("left");
      setStrangerLeftOpen(false);
      setPartnerStatus("connected");
      setStatus("chatting");
      setError("");
      playChatTone("connected");

      await channelRef.current?.unsubscribe();
      const channel = supabase.channel(`chat:${roomId}`, {
        config: { broadcast: { self: false } },
      });
      channelRef.current = channel;
      channel
        .on("broadcast", { event: "message" }, ({ payload }) => {
          const message = payload as Message;
          setMessages(current => current.some(item => item.id === message.id) ? current : [...current, { ...message, mine: false }]);
          playChatTone("incoming");
          if (alertsOn && "Notification" in window && Notification.permission === "granted") {
            new Notification("New stranger message", { body: message.message.slice(0, 80) });
          }
        })
        .on("broadcast", { event: "typing" }, ({ payload }) => setTyping(Boolean(payload.typing)))
        .on("broadcast", { event: "message_seen" }, ({ payload }) => {
          const id = String(payload.id || "");
          if (!id) return;
          setMessages(current => current.map(message =>
            message.id === id ? { ...message, delivery: "delivered" } : message,
          ));
        })
        .on("broadcast", { event: "ended" }, () => {
          setEndedReason("left");
          setStrangerLeftOpen(true);
          setStatus("chatting");
          setPartnerStatus("disconnected");
          playChatTone("disconnected");
          setTyping(false);
        })
        .subscribe(statusName => {
          if (statusName === "SUBSCRIBED") {
            setStatus("chatting");
          } else if (statusName === "CHANNEL_ERROR" || statusName === "TIMED_OUT" || statusName === "CLOSED") {
            setStatus("reconnecting");
          }
        });
    }

    async function connect() {
      try {
        await connectRoom(createBrowserSupabase());
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not connect.");
        setStatus("ended");
      }
    }

    connect();
    const handleOnline = () => {
      if (roomRef.current) setStatus("reconnecting");
      setPartnerStatus("reconnecting");
      void supabaseRef.current?.rpc("heartbeat_chat_presence", {
        p_connection_id: connectionIdRef.current,
      }).then(() => {
        if (roomRef.current) {
          setStatus("chatting");
          setPartnerStatus("connected");
        }
      });
    };
    const handleOffline = () => {
      setStatus(roomRef.current ? "reconnecting" : "disconnected");
      setPartnerStatus("reconnecting");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    const leaveOnPageHide = () => {
      if (!disposed) {
        emitEvent("ended", {});
        void supabaseRef.current?.rpc("leave_chat_presence");
      }
    };
    window.addEventListener("pagehide", leaveOnPageHide);
    return () => {
      disposed = true;
      window.removeEventListener("pagehide", leaveOnPageHide);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.clearInterval(heartbeatTimer);
      window.clearInterval(pollTimer);
      channelRef.current?.unsubscribe();
    };
  }, [interests]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, typing]);

  useEffect(() => {
    if (!roomRef.current) return;
    const snapshot: ChatSnapshot = {
      roomId: roomRef.current,
      messages,
    };
    sessionStorage.setItem("hellostranger_chat_messages", JSON.stringify(snapshot));
    sessionStorage.setItem("hellostranger_chat_room", roomRef.current);
  }, [messages]);

  useEffect(() => {
    const timers = new Map<string, number>();
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        const id = entry.target.getAttribute("data-message-id");
        if (!id || seenSentRef.current.has(id)) return;

        if (entry.isIntersecting && document.visibilityState === "visible") {
          const timer = window.setTimeout(() => {
            if (document.visibilityState !== "visible") return;
            if (seenSentRef.current.has(id)) return;
            seenSentRef.current.add(id);
            void channelRef.current?.send({
              type: "broadcast",
              event: "message_seen",
              payload: { id },
            });
          }, 600);
          timers.set(id, timer);
        } else {
          const timer = timers.get(id);
          if (timer) window.clearTimeout(timer);
          timers.delete(id);
        }
      });
    }, { threshold: 0.65 });

    incomingMessageRefs.current.forEach(element => observer.observe(element));
    return () => {
      observer.disconnect();
      timers.forEach(timer => window.clearTimeout(timer));
    };
  }, [messages]);

  useEffect(() => {
    if (status === "searching" || status === "chatting") {
      setMenuOpen(false);
    }
  }, [status]);

  useEffect(() => {
    applyTheme(dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    setDark(getSavedTheme() === "dark");
  }, []);

  useEffect(() => {
    let disposed = false;
    let statsChannel: RealtimeChannel | null = null;
    async function loadOnlineCount() {
      try {
        const supabase = createBrowserSupabase();
        const result = await supabase.rpc("get_chat_stats");
        const typedResult = result as unknown as { error: unknown | null; data: { connectedUsers?: number } | null };
        if (!typedResult.error && typedResult.data && !disposed) {
          const stats = typedResult.data;
          setOnlineUsers(Number(stats.connectedUsers || 0));
        }
      } catch {
        // Keep the previous real count when a refresh fails.
      }
    }
    loadOnlineCount();
    const timer = window.setInterval(loadOnlineCount, 5000);
    const supabase = createBrowserSupabase();
    statsChannel = supabase.channel("public:presence-stats", {
      config: { broadcast: { self: false } },
    });
    statsChannel
      .on("broadcast", { event: "presence_changed" }, () => void loadOnlineCount())
      .subscribe();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      void statsChannel?.unsubscribe();
    };
  }, []);

  async function sendMessage() {
    const text = draft.trim();
    if (!text || status !== "chatting" || strangerLeftOpen || !roomRef.current || !supabaseRef.current) return;
    const messageId = crypto.randomUUID();
    const validated = await supabaseRef.current.rpc("send_chat_message", {
      p_room_id: roomRef.current,
      p_message_id: messageId,
      p_message: text,
    });
    const result = validated.data as {
      ok?: boolean;
      duplicate?: boolean;
      cleanMessage?: string;
      error?: string;
      maxLength?: number;
    } | null;
    if (validated.error || !result?.ok) {
      if (result?.error === "rate_limited") setError("Message rate limit reached. Please slow down.");
      else if (result?.error === "blocked_content") setError("That message was blocked for safety.");
      else if (result?.error === "too_long") setError(`Messages can be up to ${result.maxLength || 1000} characters.`);
      else setError("Your message could not be sent.");
      return;
    }
    if (result.duplicate) return;
    const message: Message = {
      id: messageId,
      message: result.cleanMessage || text,
      mine: true,
      timestamp: Date.now(),
      delivery: "sending",
    };
    setMessages(current => [...current, message]);
    playChatTone("outgoing");
    const sendResult = await channelRef.current?.send({
      type: "broadcast",
      event: "message",
      payload: message,
    });
    setMessages(current => current.map(item =>
      item.id === messageId && sendResult === "ok"
        ? { ...item, delivery: "sent" }
        : item,
    ));
    setDraft("");
  }

  async function joinSearch() {
    if (!supabaseRef.current) return;
    setMessages([]);
    setStatus("searching");
    const join = await supabaseRef.current.rpc("join_chat_queue", {
      p_interests: interests,
      p_connection_id: connectionIdRef.current,
    });
    if (join.error) setError(join.error.message);
  }

  async function nextStranger() {
    disconnectTonePlayedRef.current = false;
    connectedTonePlayedRef.current = false;
    if (roomRef.current && supabaseRef.current) {
      emitEvent("ended", {});
      await supabaseRef.current.rpc("end_chat", { p_room_id: roomRef.current });
      await channelRef.current?.unsubscribe();
      channelRef.current = null;
      roomRef.current = null;
    }
    setMessages([]);
    setStrangerLeftOpen(false);
    setStatus("searching");
    await joinSearch();
  }

  async function disconnectChat() {
    if (roomRef.current && supabaseRef.current) {
      emitEvent("ended", {});
      await supabaseRef.current.rpc("end_chat", { p_room_id: roomRef.current });
    }
    await channelRef.current?.unsubscribe();
    onClose();
  }

  async function blockAndNext() {
    if (roomRef.current && supabaseRef.current) {
      await supabaseRef.current.rpc("block_chat_partner", { p_room_id: roomRef.current });
    }
    await nextStranger();
  }

  function saveChat() {
    const text = [
      "HelloStranger anonymous chat",
      ...messages.map(message =>
        `${message.mine ? "You" : "Stranger"}: ${message.message}`,
      ),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `hellostranger-chat-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function endChatFromMenu() {
    setMenuOpen(false);
    setConfirmAction("end");
    setConfirmEndOpen(true);
  }

  function requestNextStranger() {
    setConfirmAction("next");
    setConfirmEndOpen(true);
  }

  async function confirmEndChat() {
    setConfirmEndOpen(false);
    if (confirmAction === "next") {
      await nextStranger();
      return;
    }
    if (roomRef.current && supabaseRef.current) {
      emitEvent("ended", {});
      await supabaseRef.current.rpc("end_chat", { p_room_id: roomRef.current });
    }
    setEndedReason("ended");
    setStatus("ended");
  }

  async function toggleAlerts() {
    if (!alertsOn && "Notification" in window) {
      const permission = await Notification.requestPermission();
      setAlertsOn(permission === "granted");
      return;
    }
    setAlertsOn(false);
  }

  return (
    <main className="fixed inset-0 z-50 flex bg-[#F7F8F5] text-[#17211D] dark:bg-[#111713] dark:text-[#edf5f0] md:p-5">
      <section className="surface mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden bg-white dark:bg-[#19211d] md:h-[calc(100vh-40px)] md:rounded-[28px] md:border md:border-[#E1E7E3] md:shadow-soft">
        <header className="flex h-[72px] shrink-0 items-center gap-3 border-b border-[#E8ECE9] px-4 md:px-6">
          <button type="button" onClick={onClose} className="chat-back-button grid h-10 w-10 place-items-center rounded-full" aria-label="Go back">
            <ArrowLeft size={20} />
          </button>
          <div className="grid h-10 w-10 place-items-center rounded-full bg-[#17211D] text-white" aria-label="HelloStranger">
            <MessageCircle size={18} />
          </div>
          <div className="min-w-0">
            <p className="truncate font-bold">You&apos;re chatting with a stranger</p>
            <p className="mt-0.5 flex items-center gap-1 text-xs text-[#718078]">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#4DA66F] shadow-[0_0_0_3px_rgba(77,166,111,.12)]" />
                {onlineUsers} online
              </span>
              {status === "chatting" && (
                <>
                  <span aria-hidden="true">·</span>
                  {partnerStatus === "connected" && (
                    <>
                      <Wifi size={12} className="text-[#4DA66F]" />
                      <span className="text-[#4D8064]">Connected</span>
                    </>
                  )}
                  {partnerStatus === "reconnecting" && (
                    <>
                      <WifiOff size={12} className="text-[#A4761A]" />
                      <span className="text-[#A4761A]">Reconnecting</span>
                    </>
                  )}
                  {partnerStatus === "disconnected" && (
                    <>
                      <WifiOff size={12} className="text-[#A15A24]" />
                      <span className="text-[#A15A24]">Stranger left</span>
                    </>
                  )}
                </>
              )}
              {status === "reconnecting" && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#A4761A]">Reconnecting</span>
                </>
              )}
            </p>
          </div>
          <div className="relative ml-auto flex-shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen(value => !value)}
              className="chat-menu-button grid h-10 w-10 place-items-center rounded-full border"
              aria-label="Chat options"
              aria-expanded={menuOpen}
            >
              <MoreVertical size={18} />
            </button>
            {menuOpen && (
              <div className="chat-menu-panel surface absolute right-0 top-12 z-50 w-[min(240px,calc(100vw-32px))] rounded-2xl border p-2 shadow-soft">
                {status === "chatting" && (
                  <button type="button" onClick={endChatFromMenu} className="chat-menu-row flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium">
                    <LogOut size={17} /> End chat
                  </button>
                )}
                {status === "chatting" && (
                  <>
                      <button type="button" onClick={() => { setMenuOpen(false); setReportOpen(true); }} className="chat-menu-row flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-[#C55252]">
                      <Flag size={17} /> Report stranger
                    </button>
                      <button type="button" onClick={() => { setMenuOpen(false); void blockAndNext(); }} className="chat-menu-row flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-[#C55252]">
                      <Ban size={17} /> Block stranger
                    </button>
                  </>
                )}
                {status !== "searching" && (
                  <button type="button" onClick={() => { setMenuOpen(false); saveChat(); }} className="chat-menu-row flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium">
                    <Bookmark size={17} /> Save chat on this phone
                  </button>
                )}
                <button type="button" onClick={() => setSoundOn(value => !value)} className="chat-menu-row flex w-full items-center justify-between rounded-xl px-3 py-3 text-sm font-medium">
                  <span className="flex items-center gap-3">{soundOn ? <Volume2 size={17} /> : <VolumeX size={17} />} Sound</span>
                  <span className="text-xs text-[#718078]">{soundOn ? "On" : "Off"}</span>
                </button>
                <button type="button" onClick={() => { setDark(value => !value); setMenuOpen(false); }} className="chat-menu-row flex w-full items-center justify-between rounded-xl px-3 py-3 text-sm font-medium">
                  <span className="flex items-center gap-3">{dark ? <Sun size={17} /> : <Moon size={17} />} Dark mode</span>
                  <span className={`h-5 w-9 rounded-full p-0.5 transition ${dark ? "bg-[#17211D]" : "bg-[#CDD6D0]"}`}><span className={`block h-4 w-4 rounded-full bg-white transition ${dark ? "translate-x-4" : ""}`} /></span>
                </button>
                <button type="button" onClick={toggleAlerts} className="chat-menu-row flex w-full items-center justify-between rounded-xl px-3 py-3 text-sm font-medium">
                  <span className="flex items-center gap-3">{alertsOn ? <Bell size={17} /> : <BellOff size={17} />} Message alerts</span>
                  <span className={`h-5 w-9 rounded-full p-0.5 transition ${alertsOn ? "bg-[#17211D]" : "bg-[#CDD6D0]"}`}><span className={`block h-4 w-4 rounded-full bg-white transition ${alertsOn ? "translate-x-4" : ""}`} /></span>
                </button>
              </div>
            )}
          </div>
        </header>

        {status === "searching" ? (
          <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
            <div className="relative h-24 w-24">
              <span className="absolute inset-0 animate-ping rounded-full bg-[#DDEBE2]" />
              <span className="absolute inset-3 grid place-items-center rounded-full bg-[#17211D] text-white dark:bg-[#8ECDAA] dark:text-[#17211D]" aria-label="HelloStranger">
                <MessageCircle size={28} />
              </span>
            </div>
            <h2 className="mt-7 text-2xl font-bold">Finding someone to chat with...</h2>
            <p className="mt-2 text-sm text-[#718078]">We&apos;ll connect you as soon as someone is available.</p>
            <button
              type="button"
              onClick={async () => {
                if (supabaseRef.current) {
                  await supabaseRef.current.rpc("cancel_chat_search");
                }
                onClose();
              }}
              className="cancel-search mt-6 rounded-full border px-5 py-2.5 text-sm font-semibold"
            >
              Cancel Search
            </button>
          </div>
        ) : status === "ended" ? (
          <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#E2E8E4] bg-[#F4F7F5] px-4 py-2 text-sm font-semibold text-[#718078]">
              <Wifi size={14} />
              Conversation ended
            </div>
            <h2 className="text-2xl font-bold">Conversation ended</h2>
            <p className="mt-2 text-sm text-[#718078]">{endedReason === "left" ? "The stranger has disconnected." : "You ended this conversation."}</p>
            <div className="mt-6 flex gap-3">
              <button type="button" onClick={nextStranger} className="find-another-button rounded-full px-6 py-3 font-semibold">Find Another</button>
              <button type="button" onClick={onClose} className="rounded-full border border-[#DDE5DF] px-6 py-3 font-semibold">Home</button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-4 pb-5 pt-2 md:px-7">
              {status === "reconnecting" && (
                <div className="mb-1 flex justify-center">
                  <div className="rounded-full border border-[#F0D99A] bg-[#FFF8E6] px-4 py-2 text-xs font-semibold text-[#8A6817]">
                    Reconnecting to the conversation...
                  </div>
                </div>
              )}
              {!strangerLeftOpen && (
                <div className="mb-5 mt-10 flex justify-center">
                  <div className="rounded-full border border-[#DCE9E1] bg-[#F2F8F5] px-4 py-2 text-xs font-semibold text-[#4D8064]">
                    Connected
                  </div>
                </div>
              )}
              {messages.length === 0 && (
                <div className="mx-auto mt-2 max-w-sm text-center text-sm text-[#87938D]">
                  Say hello, to this stranger.
                </div>
              )}
              <div className="space-y-3">
                {messages.map(message => (
                  <div key={message.id} className={`flex ${message.mine ? "justify-end" : "justify-start"}`}>
                    <div
                      ref={element => {
                        if (message.mine) return;
                        if (element) incomingMessageRefs.current.set(message.id, element);
                        else incomingMessageRefs.current.delete(message.id);
                      }}
                      data-message-id={message.mine ? undefined : message.id}
                      className="max-w-[82%] md:max-w-[65%]"
                    >
                      <div className={`rounded-2xl px-4 py-3 text-[15px] leading-6 ${message.mine ? "outgoing-message rounded-tr-md" : "incoming-message rounded-tl-md"}`}>
                        <p className="whitespace-pre-wrap break-words">{message.message}</p>
                      </div>
                      {message.mine && (
                        <p
                          className="message-status mt-1 text-right text-[10px]"
                          aria-label={message.delivery === "delivered" ? "Seen" : "Sent"}
                        >
                          {message.delivery === "delivered" ? "Seen" : "Sent"}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
                {typing && <p className="text-xs text-[#7A877F]">Stranger is typing...</p>}
              </div>
              {strangerLeftOpen && (
                <div className="mt-6 flex justify-center">
                  <div className="w-full max-w-sm text-center">
                    <p className="stranger-left-label mb-3 text-xs font-bold !text-red-600">Stranger left the chat</p>
                    <div className="rounded-[24px] border border-[#E3E8E5] bg-white p-5 shadow-soft">
                      <div className="mt-5 grid grid-cols-2 gap-3">
                        <button type="button" onClick={onClose} className="stranger-card-button h-11 rounded-2xl border border-[#E2E8E4] bg-white font-semibold">
                          Home
                        </button>
                        <button type="button" onClick={nextStranger} className="new-chat-button stranger-card-button h-11 rounded-2xl bg-[#187F79] font-semibold !text-white">
                          New chat
                        </button>
                      </div>
                      <button type="button" onClick={saveChat} className="stranger-card-button mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-[#E2E8E4] font-semibold">
                        <Bookmark size={18} /> Save chat on this phone
                      </button>
                    </div>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            <footer className="shrink-0 border-t border-[#E8ECE9] p-3 md:p-4">
              {error && <p className="mb-2 text-center text-xs text-red-600">{error}</p>}
              <div className="mx-auto flex max-w-4xl items-end gap-2">
                <textarea
                  value={draft}
                  onChange={event => {
                    setDraft(event.target.value.slice(0, 1000));
                    emitEvent("typing", { typing: true });
                    window.clearTimeout((window as typeof window & { typingTimer?: number }).typingTimer);
                    (window as typeof window & { typingTimer?: number }).typingTimer = window.setTimeout(() => emitEvent("typing", { typing: false }), 700);
                  }}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      sendMessage();
                    }
                  }}
                  rows={1}
                  maxLength={1000}
                  disabled={status !== "chatting" || strangerLeftOpen}
                  placeholder="Type a message..."
                  className="max-h-32 min-h-12 flex-1 resize-none rounded-2xl border border-[#DDE5DF] px-4 py-3 outline-none focus:border-[#7BA48F]"
                />
                <button type="button" onClick={sendMessage} className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#17211D] text-white dark:bg-[#8ECDAA] dark:text-[#17211D]" aria-label="Send message">
                  <Send size={19} />
                </button>
                <button type="button" onClick={requestNextStranger} className="chat-footer-next hidden h-12 items-center gap-2 rounded-full border px-4 font-semibold md:flex">
                  <RotateCcw size={17} /> Next
                </button>
              </div>
              <div className="mt-2 flex justify-between md:hidden">
                <button type="button" onClick={requestNextStranger} className="chat-footer-next flex h-10 items-center gap-1 rounded-full border px-3 text-sm font-semibold"><RotateCcw size={16} /> Next</button>
                <button type="button" onClick={disconnectChat} className="chat-footer-next h-10 rounded-full border px-3 text-sm font-semibold">Disconnect</button>
              </div>
            </footer>
          </>
        )}
      </section>

      {reportOpen && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/30 p-5" role="dialog" aria-modal="true">
          <div
            className="confirm-dialog-card w-full max-w-sm rounded-3xl p-6 shadow-soft"
            style={{
              backgroundColor: "#19211D",
              border: "2px solid #6B7B72",
              boxShadow: dark
                ? "0 24px 70px rgba(0,0,0,.65)"
                : "0 24px 70px rgba(23,33,29,.20)",
            }}
          >
            <h2 className="text-xl font-bold">Report stranger</h2>
            <label className="mt-5 block text-sm font-semibold" htmlFor="report-category">Category</label>
            <select id="report-category" value={category} onChange={event => setCategory(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#DDE5DF] px-3">
              <option>Harassment</option>
              <option>Spam</option>
              <option>Sexual content</option>
              <option>Threatening behavior</option>
              <option>Other</option>
            </select>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setReportOpen(false)} className="rounded-full px-4 py-2.5 text-sm font-semibold">Cancel</button>
              <button
                type="button"
                onClick={async () => {
                  if (!roomRef.current || !supabaseRef.current) return;
                  const report = await supabaseRef.current.rpc("report_chat_partner", {
                    p_room_id: roomRef.current,
                    p_category: category,
                  });
                  if (!report.error) setReportOpen(false);
                  else setError(report.error.message);
                }}
                className="rounded-full bg-[#17211D] px-5 py-2.5 text-sm font-semibold text-white"
              >
                Submit Report
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmEndOpen && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-black/30 p-5" role="dialog" aria-modal="true">
          <div
            className="confirm-dialog-card w-full max-w-sm rounded-3xl p-6 shadow-soft"
            style={{
              backgroundColor: dark ? "#19211D" : "#FFFFFF",
              border: `1px solid ${dark ? "#4A5951" : "#DDE5DF"}`,
            }}
          >
            <h2 className="confirm-dialog-text text-xl font-bold">{confirmAction === "next" ? "Find a new stranger?" : "End this conversation?"}</h2>
            <p className="confirm-dialog-text mt-2 text-sm leading-6">
              {confirmAction === "next" ? "Your current conversation will end and matching will restart." : "This will disconnect you from the current stranger."}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmEndOpen(false)} className="confirm-dialog-cancel rounded-full px-4 py-2.5 text-sm font-semibold">Cancel</button>
              <button
                type="button"
                onClick={confirmEndChat}
                style={{ color: "#ffffff" }}
                className="confirm-next-button rounded-full bg-[#17211D] px-5 py-2.5 text-sm font-semibold"
              >
                {confirmAction === "next" ? "Find Next" : "End Chat"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
