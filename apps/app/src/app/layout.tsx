import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { ServiceWorker } from '@/components/ServiceWorker';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({ variable: '--font-jakarta', subsets: ['latin'] });
const jetbrains = JetBrains_Mono({ variable: '--font-jetbrains', subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'Orion Paints',
  description: 'Orion Paints painter rewards, Life Store and Suraksha Kawach',
  applicationName: 'Orion Paints',
  appleWebApp: { capable: true, title: 'Orion Paints', statusBarStyle: 'black-translucent' },
  robots: { index: false, follow: false },
  icons: { apple: '/icons/apple-180.png' },
};

export const viewport: Viewport = {
  themeColor: '#0b0b0f',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${jakarta.variable} ${jetbrains.variable} h-full antialiased`}>
      <body className="min-h-full bg-slate-200 font-sans text-[15px]">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
