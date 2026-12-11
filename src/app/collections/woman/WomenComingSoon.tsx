"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";

type State = "idle" | "loading" | "done" | "error";

export default function WomenComingSoon() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<State>("idle");
  const [msg,   setMsg]   = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (state === "loading") return;
    setState("loading");
    setMsg("");
    try {
      const res = await fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, categories: ["Woman"], smsOptIn: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Something went wrong. Please try again.");
      setState("done");
    } catch (err) {
      setState("error");
      setMsg(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    }
  }

  return (
    <>
    {/* White strip under the fixed header, as on every other shop page */}
    <div className="h-[76px] md:h-[88px] bg-white" />
    <section className="relative w-full overflow-hidden bg-[#0d0d0d] font-serif" style={{ minHeight: "calc(100svh - 88px)" }}>
      <Image
        src="/images/women3.jpg" alt="Taylor Vade Woman" fill priority
        className="object-cover object-top opacity-60" sizes="100vw"
      />
      <div
        className="absolute inset-0"
        style={{ background: "linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.55) 45%, rgba(0,0,0,0.25) 100%)" }}
      />

      <div className="relative z-10 flex flex-col items-center justify-end text-center px-6 pt-24 pb-16 md:pb-24"
        style={{ minHeight: "calc(100svh - 88px)" }}>
        <p className="text-[11.5px] tracking-[0.4em] uppercase text-[#c9a66b]">Coming soon</p>

        <h1 className="mt-4 text-white leading-none"
          style={{ fontFamily: "var(--font-script), cursive", fontSize: "clamp(52px, 9vw, 112px)" }}>
          Woman
        </h1>

        <p className="mt-6 max-w-[440px] text-[16px] md:text-[17px] leading-[1.7] text-white/80">
          Our womenswear collection is in the making. Leave your email and you&rsquo;ll be the first to know
          when it drops, plus 30% off your first order.
        </p>

        {state === "done" ? (
          <p className="mt-8 text-[15px] tracking-[0.06em] text-white" role="status">
            You&rsquo;re on the list. Check your inbox for your code.
          </p>
        ) : (
          <form onSubmit={submit} className="mt-8 w-full max-w-[420px] flex flex-col sm:flex-row gap-2">
            <label htmlFor="woman-email" className="sr-only">Email address</label>
            <input
              id="woman-email" type="email" required autoComplete="email"
              value={email} onChange={e => setEmail(e.target.value)}
              placeholder="Your email address"
              className="flex-1 min-w-0 bg-transparent border border-white/40 px-4 py-3 text-[15px] text-white
                placeholder:text-white/50 outline-none focus:border-white transition-colors"
            />
            <button
              type="submit" disabled={state === "loading"}
              className="bg-[#f5efe6] text-[#111] px-6 py-3 text-[12.5px] tracking-[0.24em] uppercase
                hover:bg-white transition-colors disabled:opacity-60"
            >
              {state === "loading" ? "Joining…" : "Notify me"}
            </button>
          </form>
        )}
        {state === "error" && <p className="mt-3 text-[13.5px] text-[#f0a3a3]" role="alert">{msg}</p>}

        <Link href="/collections/man"
          className="mt-10 text-[13.5px] tracking-[0.18em] uppercase text-white border-b border-white/60 pb-1
            hover:border-white transition-colors">
          Shop Man now
        </Link>
      </div>
    </section>
    </>
  );
}
