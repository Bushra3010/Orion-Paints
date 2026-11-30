import { Suspense } from 'react';
import { PaintersHub } from './PaintersHub';

export default function PaintersPage() {
  return (
    <Suspense>
      <PaintersHub />
    </Suspense>
  );
}
