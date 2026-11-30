import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Noto_Sans_Devanagari, Plus_Jakarta_Sans } from 'next/font/google';
import { I18nProvider } from '@/lib/i18n';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({ variable: '--font-jakarta', subsets: ['latin'] });
const deva = Noto_Sans_Devanagari({ variable: '--font-deva', subsets: ['devanagari'], weight: ['400', '500', '600', '700'] });
const jetbrains = JetBrains_Mono({ variable: '--font-jetbrains', subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'Orion Paints',
  description: 'Orion Paints painter rewards, Life Store and Suraksha Kawach',
  applicationName: 'Orion Paints',
  appleWebApp: { capable: true, title: 'Orion Paints', statusBarStyle: 'black-translucent' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0a192f',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="hi" className={`${jakarta.variable} ${deva.variable} ${jetbrains.variable} h-full antialiased`}>
      <body className="min-h-full font-sans text-[15px]">
        <I18nProvider>{children}</I18nProvider>
      </body>
    </html>
  );
}
