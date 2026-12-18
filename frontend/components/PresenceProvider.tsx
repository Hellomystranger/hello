"use client";

import { useEffect, useRef } from "react";
import { createBrowserSupabase } from "../lib/supabase";

export default function PresenceProvider() {
  const connectionId = useRef<string>(crypto.randomUUID());

  useEffect(() => {
    let disposed = false;
    let heartbeatTimer: number | undefined;
    let statsChannel: ReturnType<ReturnType<typeof createBrowserSupabase>["channel"]> | null = null;

    async function startPresence() {
      try {
        const supabase = createBrowserSupabase();
        let session = await supabase.auth.getSession();
        if (!session.data.session) {
          const signIn = await supabase.auth.signInAnonymously();
          if (signIn.error) throw signIn.error;
        }

        const rpc = supabase.rpc as unknown as (
          functionName: string,
          args: Record<string, unknown>,
        ) => Promise<{ error: unknown | null }>;

        await rpc("heartbeat_chat_presence", {
          p_connection_id: connectionId.current,
        });

        statsChannel = supabase.channel("public:presence-stats", {
          config: { broadcast: { self: false } },
        });
        statsChannel.subscribe(async status => {
          if (status !== "SUBSCRIBED") return;
          await statsChannel?.send({
            type: "broadcast",
            event: "presence_changed",
            payload: { at: Date.now() },
          });
        });

        heartbeatTimer = window.setInterval(() => {
          if (!disposed && document.visibilityState === "visible") {
            void rpc("heartbeat_chat_presence", {
              p_connection_id: connectionId.current,
            }).then(() => {
              void statsChannel?.send({
                type: "broadcast",
                event: "presence_changed",
                payload: { at: Date.now() },
              });
            });
          }
        }, 5000);
      } catch {
        // Presence is optional; the page remains usable if Supabase is unavailable.
      }
    }

    void startPresence();

    const leavePresence = () => {
      disposed = true;
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      void statsChannel?.send({
        type: "broadcast",
        event: "presence_changed",
        payload: { at: Date.now() },
      });
      void createBrowserSupabase().rpc("leave_chat_presence");
    };

    window.addEventListener("pagehide", leavePresence);
    return () => {
      disposed = true;
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      window.removeEventListener("pagehide", leavePresence);
      void statsChannel?.unsubscribe();
    };
  }, []);

  return null;
}
