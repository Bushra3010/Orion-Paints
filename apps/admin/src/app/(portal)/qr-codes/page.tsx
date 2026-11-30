import { Suspense } from 'react';
import { Spinner } from '@/components/ui';
import { Registry } from './Registry';

export default function QrCodesPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Registry />
    </Suspense>
  );
}
