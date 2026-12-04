import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, ShieldCheck, LockKeyhole } from 'lucide-react';

export default function PasswordPageShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <main className="auth-page flex min-h-screen items-center justify-center bg-[#f6faf9] px-4 py-6 text-[#071412] sm:px-6 sm:py-10">
      <div className="w-full max-w-[980px]">
        <div className="mb-5 flex items-center justify-between px-1">
          <Link href="/" className="flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <Image src="/assets/brand/tovapos-mark.svg" alt="TOVAPOS" width={38} height={38} />
            <div>
              <span className="block text-sm font-bold tracking-[0.18em]">TOVAPOS</span>
              <span className="block text-[10px] tracking-wide text-[#7a8985]">RETAIL OPERATIONS</span>
            </div>
          </Link>
          <span className="hidden items-center gap-2 text-xs font-medium text-[#7a8985] sm:flex"><LockKeyhole size={14} /> Protected account access</span>
        </div>
        <section className="mx-auto w-full max-w-md rounded-2xl border border-[#d7e2df] bg-white p-5 shadow-[0_20px_70px_rgba(7,20,18,0.09)] sm:p-8">
        <div className="mb-7 flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <ShieldCheck size={21} />
        </div>
        <div className="mb-7">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Account security</p>
          <h1 className="mt-2 text-2xl font-bold tracking-[-0.025em]">{title}</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
        </div>
        <div className="mt-6">{children}</div>
        <Link
          href="/sign-up-login?tab=login"
          className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline"
        >
          <ArrowLeft size={15} />
          Back to sign in
        </Link>
      </section>
      </div>
    </main>
  );
}
