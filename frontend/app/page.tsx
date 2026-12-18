"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import {
  ArrowRight,
  Moon,
  Sun,
  MessageCircle,
  ShieldCheck,
  Users,
  Zap,
  Globe2,
  Wifi,
} from "lucide-react";
import ChatApp from "../components/ChatApp";
import { createBrowserSupabase } from "../lib/supabase";
import { applyTheme, getSavedTheme } from "../lib/theme";

const interests = ["Music", "Movies", "Gaming", "Technology", "Sports", "Travel", "Friendship", "Life"];

export default function Home() {
  const [dark, setDark] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [stats, setStats] = useState({ connectedUsers: 0, waitingUsers: 0, activeRooms: 0 });
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);

  useEffect(() => {
    applyTheme(dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    setDark(getSavedTheme() === "dark");
  }, []);

  useLayoutEffect(() => {
    if (sessionStorage.getItem("hellostranger_chat_open") === "true") {
      setChatOpen(true);
    }
  }, []);

  useEffect(() => {
    sessionStorage.setItem("hellostranger_chat_open", chatOpen ? "true" : "false");
  }, [chatOpen]);

  useEffect(() => {
    let active = true;
    let statsChannel: ReturnType<ReturnType<typeof createBrowserSupabase>["channel"]> | null = null;
    async function loadStats() {
      try {
        const supabase = createBrowserSupabase();
        const response = await supabase.rpc("get_chat_stats");
        if (!response.error && active) setStats(response.data);
      } catch {
        // The backend is unavailable; do not invent live statistics.
      }
    }
    loadStats();
    const timer = window.setInterval(loadStats, 5000);
    const supabase = createBrowserSupabase();
    statsChannel = supabase.channel("public:presence-stats", {
      config: { broadcast: { self: false } },
    });
    statsChannel
      .on("broadcast", { event: "presence_changed" }, () => void loadStats())
      .subscribe();
    return () => {
      active = false;
      window.clearInterval(timer);
      void statsChannel?.unsubscribe();
    };
  }, []);

  if (chatOpen) {
    return (
      <ChatApp
        interests={selectedInterests}
        onClose={() => {
          sessionStorage.removeItem("hellostranger_chat_open");
          sessionStorage.removeItem("hellostranger_chat_messages");
          sessionStorage.removeItem("hellostranger_chat_room");
          setChatOpen(false);
        }}
      />
    );
  }

  const online = stats.connectedUsers > 0;

  return (
    <main className="min-h-screen overflow-hidden">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 lg:px-8">
        <a href="#" className="flex items-center gap-2 font-bold text-xl" aria-label="HelloStranger home">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-[#17211D] text-white">
            <MessageCircle size={20} />
          </span>
          <span>HelloStranger</span>
        </a>
        <nav className="hidden items-center gap-7 text-sm font-medium md:flex" aria-label="Primary navigation">
          <a href="#how">How It Works</a>
          <a href="#safety">Safety</a>
          <a href="#faq">FAQ</a>
        </nav>
        <button
          type="button"
          onClick={() => setDark(value => !value)}
          className="surface grid h-10 w-10 place-items-center rounded-full border border-[#DDE5DF] bg-white"
          aria-label={dark ? "Use light theme" : "Use dark theme"}
        >
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </header>

      <section className="mx-auto grid max-w-7xl items-center gap-12 px-5 pb-20 pt-10 lg:grid-cols-[1.05fr_.95fr] lg:px-8 lg:pb-28 lg:pt-16">
        <div>
          <h1 className="max-w-3xl text-5xl font-bold leading-[1.02] tracking-tight sm:text-6xl lg:text-[72px]">
            Meet Someone New.
            <br />
            <span className="text-[#5B9876]">Start a Conversation.</span>
          </h1>
          <p className="mt-7 max-w-xl text-lg leading-8 text-[#66736D] muted">
            Connect with random people around the world. No registration, no pressure. Just real conversations.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => setChatOpen(true)}
              style={{
                backgroundColor: "#17211D",
                borderColor: "#8ECDAA",
                borderWidth: "2px",
                borderStyle: "solid",
                color: "#FFFFFF",
              }}
              className="start-chat-button flex h-14 items-center justify-center gap-2 rounded-full bg-[#17211D] px-7 text-base font-semibold text-white shadow-soft transition hover:-translate-y-0.5"
            >
              <span style={{ color: "#FFFFFF" }}>Start Chatting</span>
              <ArrowRight size={18} style={{ color: "#FFFFFF" }} />
            </button>
            <a
              href="#how"
              className="surface flex h-14 items-center justify-center rounded-full border border-[#DCE5DF] bg-white px-7 text-base font-semibold"
            >
              How It Works
            </a>
          </div>
          <div className="mt-5 flex flex-wrap gap-2" aria-label="Optional interest filters">
            {interests.map(interest => (
              <button
                key={interest}
                type="button"
                onClick={() =>
                  setSelectedInterests(values =>
                    values.includes(interest) ? values.filter(value => value !== interest) : [...values, interest],
                  )
                }
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  selectedInterests.includes(interest)
                    ? "border-[#79A68F] bg-[#DDEBE2] text-[#315B45]"
                    : "border-[#DEE5E0] bg-transparent text-[#6E7973]"
                }`}
              >
                {interest}
              </button>
            ))}
          </div>
        </div>

        <div className="relative mx-auto w-full max-w-lg">
          <div className="mb-3 inline-flex min-h-10 items-center gap-2 rounded-full border border-[#D8E6DE] bg-[#EFF7F2] px-4 py-2 text-sm font-semibold tabular-nums text-[#35664B]">
            <span className="h-2 w-2 rounded-full bg-[#42A96F]" />
            <span className="font-black text-[#17211D]">{stats.connectedUsers}</span>
            <span>Strangers Active Now</span>
          </div>
          <div className="absolute -left-10 bottom-20 z-0 h-20 w-20 rounded-full border-4 border-white bg-[#BFD8C9] opacity-100 shadow-soft" />
          <div className="surface relative z-10 rounded-[32px] border border-[#E2E8E4] bg-white p-5 shadow-soft">
            <div className="mb-5 flex items-center justify-between border-b border-[#EDF1EE] pb-4">
              <div>
                <p className="preview-card-title">Chatting with a stranger</p>
              </div>
              <span className="flex items-center gap-1.5 rounded-full bg-[#EDF7F1] px-3 py-1 text-xs font-bold text-[#4B8664]">
                <Wifi size={12} /> Connected
              </span>
            </div>
            <div className="space-y-3">
              <div className="max-w-[78%] rounded-2xl rounded-tl-md bg-[#EEF2EF] px-4 py-3 text-sm text-[#17211D]">Hi! Where are you joining from?</div>
              <div className="ml-auto max-w-[78%] rounded-2xl rounded-tr-md bg-[#17211D] px-4 py-3 text-sm text-white">Hello! I&apos;m chatting from across the world.</div>
              <div className="max-w-[60%] rounded-2xl rounded-tl-md bg-[#EEF2EF] px-4 py-3 text-sm text-[#17211D]">Nice to meet you!</div>
            </div>
            <div className="mt-5 flex items-center gap-2 rounded-full border border-[#E2E8E4] px-4 py-3 text-sm text-[#98A39D]">
              Type a message
              <ArrowRight className="ml-auto" size={18} />
            </div>
          </div>
        </div>
      </section>

      <section id="how" className="site-section-alt border-y border-[#E6ECE8] bg-white/60 px-5 py-20">
        <div className="mx-auto max-w-7xl">
          <p className="text-sm font-bold uppercase tracking-[0.18em] text-[#75907F]">Simple by design</p>
          <h2 className="mt-3 text-4xl font-bold">How it works</h2>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {[
              ["1", "Start Chat", "Choose an optional interest or begin with a completely random match."],
              ["2", "Meet a Stranger", "Our system privately connects you with another available person."],
              ["3", "Start Talking", "Send text messages instantly, then next or disconnect at any time."],
            ].map(([number, title, text]) => (
              <article key={title} className="surface rounded-3xl border border-[#E2E8E4] bg-white p-7">
                <span className="how-step-number grid h-10 w-10 place-items-center rounded-full text-sm font-bold">{number}</span>
                <h3 className="mt-6 text-xl font-bold">{title}</h3>
                <p className="mt-3 leading-7 text-[#6D7972] muted">{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-20 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-2">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-[#75907F]">Why HelloStranger?</p>
            <h2 className="mt-3 max-w-lg text-4xl font-bold">A little curiosity can open a whole new conversation.</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {[
              [Globe2, "Global connections", "Meet people beyond your usual circle."],
              [ShieldCheck, "Privacy focused", "No registration or public profile required."],
              [Zap, "Instant matching", "Real-time pairing with available strangers."],
              [Users, "Flexible choices", "Chat randomly or prioritize shared interests."],
            ].map(([Icon, title, text]) => {
              const FeatureIcon = Icon as typeof Globe2;
              return (
                <article key={title as string} className="surface rounded-3xl border border-[#E2E8E4] bg-white p-6">
                  <FeatureIcon className="text-[#658C75]" size={24} />
                  <h3 className="mt-5 font-bold">{title as string}</h3>
                  <p className="mt-2 text-sm leading-6 text-[#718078] muted">{text as string}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section id="safety" className="px-5 pb-20">
        <div className="surface mx-auto max-w-7xl rounded-[32px] bg-[#17211D] px-7 py-12 text-white lg:px-12">
          <ShieldCheck size={32} />
          <h2 className="mt-6 text-3xl font-bold">Stay kind. Stay private.</h2>
          <p className="mt-4 max-w-2xl leading-7 text-[#C7D2CC]">
            Never share passwords, financial details, addresses, or private photos. Use Report and Block whenever a conversation is inappropriate.
          </p>
        </div>
      </section>

      <section id="faq" className="mx-auto max-w-7xl px-5 pb-20">
        <h2 className="text-4xl font-bold">Frequently asked questions</h2>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {[
            ["Do I need an account?", "No. Chatting uses an anonymous session cookie."],
            ["Are messages saved?", "Private chat messages are not stored by the application."],
            ["Can I report someone?", "Yes. Reports include a category and are reviewed in the moderation dashboard."],
            ["Does it work on mobile?", "Yes. The chat experience is designed for mobile keyboards and small screens."],
          ].map(([q, a]) => (
            <details key={q} className="surface rounded-2xl border border-[#E2E8E4] bg-white px-5 py-4">
              <summary className="cursor-pointer font-bold">{q}</summary>
              <p className="mt-3 text-sm leading-6 text-[#718078]">{a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="px-5 pb-16 text-center">
        <h2 className="text-4xl font-bold">Ready to meet someone new?</h2>
        <button
          type="button"
          onClick={() => setChatOpen(true)}
          className="mt-7 h-14 rounded-full bg-[#17211D] px-8 font-semibold text-white"
        >
          Start Chatting
        </button>
      </section>

      <footer className="border-t border-[#E4EAE6] px-5 py-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 text-sm text-[#748078] sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} HelloStranger</p>
          <nav className="flex gap-5">
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
            <a href="/guidelines">Guidelines</a>
          </nav>
        </div>
      </footer>
    </main>
  );
}
