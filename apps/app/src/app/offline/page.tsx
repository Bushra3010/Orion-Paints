import Image from 'next/image';
import Link from 'next/link';

export const metadata = { title: 'Offline · Orion Paints' };

/** Shown by the service worker when a screen is opened without a connection. */
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-navy p-8 text-center text-white">
      {/* A precached file: hashed images may be missing offline. */}
      <Image src="/icons/192.png" alt="Orion Paints" width={72} height={72} unoptimized className="rounded-2xl" />
      <h1 className="text-xl font-bold">You are offline</h1>
      <p className="max-w-xs text-white/70">Orion needs an internet connection to scan coupons and show your points. Check your mobile data or Wi-Fi.</p>
      <Link href="/" className="inline-flex min-h-12 items-center rounded-xl bg-mango px-6 font-bold text-navy">Try again</Link>
    </main>
  );
}
