import { Shell } from '@/components/Shell';
import { SessionProvider } from '@/components/session';

export default function PortalLayout({ children }: LayoutProps<'/'>) {
  return (
    <SessionProvider>
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
