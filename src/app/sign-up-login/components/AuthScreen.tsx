'use client';

import React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, BarChart3, CheckCircle2, ShieldCheck, Wifi, LockKeyhole, Sparkles } from 'lucide-react';
import LoginForm from './LoginForm';
import SignupForm from './SignupForm';

const authFeatures = [
  {
    title: 'Counter-ready checkout',
    text: 'Barcode sales, payments, discounts, refunds, and receipts.',
    icon: CheckCircle2,
  },
  {
    title: 'Inventory confidence',
    text: 'Stock levels, vendor records, batches, expiry dates, and alerts.',
    icon: BarChart3,
  },
  {
    title: 'Controlled access',
    text: 'Roles for owners, managers, stock officers, and cashiers.',
    icon: ShieldCheck,
  },
  {
    title: 'Resilient during outages',
    text: 'Keep selling during short internet interruptions and update automatically afterward.',
    icon: Wifi,
  },
];

const authStats = [
  { value: 'Fast', label: 'Checkout' },
  { value: 'Ready', label: 'During outages' },
  { value: 'Strict', label: 'Access control' },
];

interface AuthScreenProps {
  initialTab?: 'login' | 'signup';
  initialError?: string;
  initialReferralCode?: string;
}

export default function AuthScreen({
  initialTab = 'login',
  initialError = '',
  initialReferralCode = '',
}: AuthScreenProps) {
  const tab = initialTab;

  const formWidth = tab === 'signup' ? 'max-w-[620px]' : 'max-w-[480px] lg:self-center';
  return (
    <main className="auth-page min-h-screen overflow-x-hidden bg-[#f6faf9] text-[#071412]">
      <div className="mx-auto flex min-h-screen w-full max-w-[1440px] flex-col px-4 py-4 sm:px-7 lg:px-10 lg:py-6">
        <header className="flex shrink-0 items-center justify-between">
          <Link href="/" className="group flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
            <Image
              src="/assets/brand/tovapos-mark.svg"
              alt="TOVAPOS logo"
              width={40}
              height={40}
              priority
              unoptimized
              className="h-10 w-10"
            />
            <div>
              <p className="text-sm font-bold tracking-[0.18em] text-[#071412]">TOVAPOS</p>
              <p className="mt-0.5 text-[10px] font-medium tracking-wide text-[#7a8985]">RETAIL OPERATIONS</p>
            </div>
          </Link>

          <Link
            href="/"
            className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-[#66736f] transition-colors hover:bg-white hover:text-[#071412] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            <ArrowLeft size={15} />
            <span className="hidden sm:inline">Back to home</span>
            <span className="sm:hidden">Home</span>
          </Link>
        </header>

        <div className="grid flex-1 items-start gap-7 py-8 lg:grid-cols-[minmax(0,1fr)_minmax(420px,0.92fr)] lg:items-center lg:gap-16 lg:py-12">
          <aside className="hidden lg:block">
            <div className="max-w-xl">
              <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1.5 text-xs font-bold uppercase tracking-[0.14em] text-primary">
                <Sparkles size={14} />
                Built for busy teams
              </div>
              <h1 className="max-w-2xl text-5xl font-bold leading-[1.06] tracking-[-0.04em] text-[#071412] xl:text-6xl">
                Run the day with confidence.
              </h1>
              <p className="mt-6 max-w-lg text-base leading-8 text-[#66736f]">
                TOVAPOS keeps checkout, stock, people, and performance in one calm workspace built for real retail operations.
              </p>
              <div className="mt-10 overflow-hidden rounded-2xl border border-[#d7e2df] bg-[#071412] shadow-[0_24px_70px_rgba(7,20,18,0.16)]">
              <div className="border-b border-white/10 px-7 py-6">
                <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold uppercase tracking-[0.12em] text-[#8ee8df]">
                  <LockKeyhole size={14} />
                  Secure business access
                </div>
                <p className="mt-4 max-w-xl text-sm leading-6 text-white/70">Secure sessions, role-based access, and audit-ready activity help your team move quickly without losing control.</p>
              </div>

              <div className="grid gap-0 divide-y divide-white/10">
                {authFeatures.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.title} className="flex gap-4 px-7 py-4">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#19b8a6]/20 text-[#19b8a6]">
                        <Icon size={19} />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-white">{item.title}</p>
                        <p className="mt-1 text-xs leading-5 text-white/60">{item.text}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-3 divide-x divide-white/10 border-t border-white/10">
                {authStats.map((stat) => (
                  <div key={stat.label} className="px-7 py-5">
                    <p className="text-xl font-bold text-white">{stat.value}</p>
                    <p className="mt-1 text-xs text-white/50">{stat.label}</p>
                  </div>
                ))}
              </div>
              </div>
            </div>
          </aside>

          <section className="flex justify-center">
            <div className={`w-full ${formWidth} rounded-2xl border border-[#d7e2df] bg-white p-5 shadow-[0_20px_70px_rgba(7,20,18,0.09)] sm:p-7 lg:p-9`}>
              <div className="mb-7">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">{tab === 'login' ? 'Welcome back' : 'Get started'}</p>
                <div className="mt-2 flex items-end justify-between gap-4">
                  <h2 className="text-2xl font-bold tracking-[-0.025em] text-[#071412]">{tab === 'login' ? 'Sign in to TOVAPOS' : 'Create your workspace'}</h2>
                  <span className="hidden text-xs text-[#8a9894] sm:block">Step 1 of 1</span>
                </div>
              </div>
              <div className="mb-6 grid grid-cols-2 gap-1 rounded-xl border border-[#e2ebe8] bg-[#f4f8f7] p-1">
                <Link
                  href="/sign-up-login?tab=login"
                  className={`h-11 rounded-md text-sm font-bold transition-colors ${
                    tab === 'login'
                    ? 'bg-[#071412] text-white shadow-card'
                      : 'text-[#66736f] hover:bg-white hover:text-[#071412]'
                  } flex items-center justify-center`}
                >
                  Sign In
                </Link>
                <Link
                  href="/sign-up-login?tab=signup"
                  className={`h-11 rounded-md text-sm font-bold transition-colors ${
                    tab === 'signup'
                    ? 'bg-[#071412] text-white shadow-card'
                      : 'text-[#66736f] hover:bg-white hover:text-[#071412]'
                  } flex items-center justify-center`}
                >
                  Register
                </Link>
              </div>

              {tab === 'login' ? (
                <LoginForm initialError={initialTab === 'login' ? initialError : ''} />
              ) : (
                <SignupForm
                  initialError={initialTab === 'signup' ? initialError : ''}
                  initialReferralCode={initialReferralCode}
                />
              )}
            </div>
          </section>
        </div>

        <footer className="flex shrink-0 items-center justify-between border-t border-[#dbe5e2] py-4 text-[11px] text-[#66736f]">
          <span>&copy; 2026 TOVAPOS. All rights reserved.</span>
          <a
            href="https://daikot.com.ng"
            target="_blank"
            rel="noreferrer"
            className="font-bold text-[#128174] hover:text-[#071412]"
          >
            POWERED BY DAIKOT
          </a>
        </footer>
      </div>
    </main>
  );
}
