import { Suspense } from 'react';
import { LoginForm } from './LoginForm';

export default function LoginPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_480px]">
      <div className="relative hidden overflow-hidden bg-navy p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-lg bg-mango text-lg font-black text-navy">O</div>
          <span className="text-lg font-bold">Orion Paints</span>
        </div>
        <div className="max-w-md">
          <h1 className="text-3xl font-bold leading-tight">Loyalty &amp; Supply Chain<br /><span className="text-mango">HQ Control Centre</span></h1>
          <p className="mt-4 text-slate-300">QR coupon production, counter redemptions, dealer credit notes and painter rewards — in one place.</p>
        </div>
        <div className="text-xs text-slate-500">Authorised Orion Paints staff only. All actions are logged.</div>
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-amber-brand/20 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-32 left-1/3 h-96 w-96 rounded-full bg-mango/10 blur-3xl" />
      </div>
      <div className="flex items-center justify-center bg-white px-6 py-12">
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </div>
  );
}
