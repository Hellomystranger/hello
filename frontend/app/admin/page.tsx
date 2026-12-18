"use client";

import { FormEvent, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { createBrowserSupabase } from "../../lib/supabase";

type Dashboard = {
  totalVisitors: number;
  connectedUsers: number;
  waitingUsers: number;
  activeRooms: number;
  totalConversations: number;
  reports: Array<{ id: string; reportedId: string; reporterId: string; category: string; status: string; createdAt: string }>;
  bannedUsers: Array<{ publicId: string; until: number }>;
};

export default function AdminPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState<Dashboard | null>(null);
  const [settings, setSettings] = useState({
    maxMessageLength: 1000,
    messageLimitWindowSeconds: 10,
    messageLimitCount: 20,
    matchingTimeoutSeconds: 60,
    maintenanceMode: false,
  });

  async function login(event: FormEvent) {
    event.preventDefault();
    setError("");
    const supabase = createBrowserSupabase();
    const response = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (response.error) {
      setError("Invalid administrator password.");
      return;
    }
    setAuthenticated(true);
    loadDashboard();
    loadSettings();
  }

  async function loadDashboard() {
    const supabase = createBrowserSupabase();
    const response = await supabase.rpc("get_admin_dashboard");
    if (response.error) {
      setError(response.error.message);
      return;
    }
    setData(response.data as Dashboard);
  }

  async function loadSettings() {
    const supabase = createBrowserSupabase();
    const response = await supabase.rpc("get_app_settings");
    const typedResponse = response as unknown as {
      error: unknown | null;
      data: typeof settings | null;
    };
    if (!typedResponse.error && typedResponse.data) {
      setSettings(typedResponse.data);
    }
  }

  async function saveSettings() {
    const supabase = createBrowserSupabase();
    const rpc = supabase.rpc as unknown as (
      functionName: string,
      args: Record<string, unknown>,
    ) => Promise<{ error: unknown | null }>;
    const response = await rpc("update_app_settings", {
      p_max_message_length: settings.maxMessageLength,
      p_message_limit_window_seconds: settings.messageLimitWindowSeconds,
      p_message_limit_count: settings.messageLimitCount,
      p_matching_timeout_seconds: settings.matchingTimeoutSeconds,
      p_maintenance_mode: settings.maintenanceMode,
    });
    if (response.error) setError((response.error as { message?: string }).message || "Could not save settings.");
  }

  async function banUser(publicId: string) {
    const supabase = createBrowserSupabase();
    const until = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const rpc = supabase.rpc as unknown as (
      functionName: string,
      args: Record<string, unknown>,
    ) => Promise<{ error: unknown | null }>;
    const response = await rpc("set_chat_ban", {
      p_public_id: publicId,
      p_ban_until: until,
    });
    if (response.error) setError((response.error as { message?: string }).message || "Could not ban user.");
    else await loadDashboard();
  }

  async function reviewReport(reportId: string) {
    const supabase = createBrowserSupabase();
    const rpc = supabase.rpc as unknown as (
      functionName: string,
      args: Record<string, unknown>,
    ) => Promise<{ error: unknown | null }>;
    await rpc("review_chat_report", { p_report_id: reportId });
    await loadDashboard();
  }

  if (!authenticated) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#F7F8F5] px-5">
        <form onSubmit={login} className="surface w-full max-w-sm rounded-3xl border border-[#E2E8E4] bg-white p-7 shadow-soft">
          <ShieldCheck className="text-[#5B9876]" />
          <h1 className="mt-5 text-2xl font-bold">Admin sign in</h1>
          <input
            type="email"
            value={email}
            onChange={event => setEmail(event.target.value)}
            className="mt-5 h-12 w-full rounded-xl border border-[#DDE5DF] px-4"
            placeholder="Administrator email"
            required
          />
          <input
            type="password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            className="mt-5 h-12 w-full rounded-xl border border-[#DDE5DF] px-4"
            placeholder="Administrator password"
            required
          />
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
          <button type="submit" className="mt-5 h-12 w-full rounded-xl bg-[#17211D] font-semibold text-white">Sign in</button>
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#F7F8F5] px-5 py-10">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-center justify-between">
          <h1 className="text-3xl font-bold">Moderation dashboard</h1>
          <button type="button" onClick={loadDashboard} className="rounded-full border border-[#DDE5DF] bg-white px-4 py-2 text-sm font-semibold">Refresh</button>
        </div>
        {data ? (
          <>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {[
                ["Visitors", data.totalVisitors],
                ["Connected", data.connectedUsers],
                ["Waiting", data.waitingUsers],
                ["Active rooms", data.activeRooms],
                ["Conversations", data.totalConversations],
              ].map(([label, value]) => (
                <article key={label as string} className="rounded-2xl border border-[#E2E8E4] bg-white p-5">
                  <p className="text-sm text-[#718078]">{label}</p>
                  <p className="mt-2 text-3xl font-bold">{value}</p>
                </article>
              ))}
            </div>
            <section className="mt-8 rounded-2xl border border-[#E2E8E4] bg-white p-5">
              <h2 className="text-xl font-bold">Reports</h2>
              {data.reports.length === 0 ? (
                <p className="mt-4 text-sm text-[#718078]">No reports.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead><tr className="border-b"><th className="py-3">Reported</th><th>Category</th><th>Status</th><th>Date</th><th>Actions</th></tr></thead>
                    <tbody>{data.reports.map(report => (
                      <tr key={report.id} className="border-b last:border-0">
                        <td className="py-3">{report.reportedId}</td><td>{report.category}</td><td>{report.status}</td><td>{new Date(report.createdAt).toLocaleString()}</td>
                        <td>
                          <div className="flex gap-2 py-2">
                            {report.status !== "reviewed" && (
                              <button type="button" onClick={() => reviewReport(report.id)} className="rounded-lg border border-[#DDE5DF] px-3 py-1.5 text-xs font-semibold">Review</button>
                            )}
                            <button type="button" onClick={() => banUser(report.reportedId)} className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600">Ban 24h</button>
                          </div>
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="mt-8 rounded-2xl border border-[#E2E8E4] bg-white p-5">
              <h2 className="text-xl font-bold">Settings</h2>
              <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ["Max message length", "maxMessageLength", 1000],
                  ["Rate window seconds", "messageLimitWindowSeconds", 10],
                  ["Messages per window", "messageLimitCount", 20],
                  ["Matching timeout seconds", "matchingTimeoutSeconds", 60],
                ].map(([label, key, fallback]) => (
                  <label key={key as string} className="text-sm font-semibold">
                    {label as string}
                    <input
                      type="number"
                      value={settings[key as keyof typeof settings] as number}
                      onChange={event => setSettings(current => ({
                        ...current,
                        [key as string]: Number(event.target.value || fallback),
                      }))}
                      className="mt-2 h-11 w-full rounded-xl border border-[#DDE5DF] px-3"
                    />
                  </label>
                ))}
              </div>
              <label className="mt-5 flex items-center gap-3 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={settings.maintenanceMode}
                  onChange={event => setSettings(current => ({ ...current, maintenanceMode: event.target.checked }))}
                />
                Maintenance mode
              </label>
              <button type="button" onClick={saveSettings} className="mt-5 rounded-xl bg-[#17211D] px-5 py-3 text-sm font-semibold text-white">Save settings</button>
            </section>
          </>
        ) : (
          <p className="mt-8 text-sm text-[#718078]">Loading dashboard...</p>
        )}
      </div>
    </main>
  );
}
