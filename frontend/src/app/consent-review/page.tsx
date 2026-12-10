'use client';

import dynamic from 'next/dynamic';
import { WorkspaceLoading } from '@/components/workspace-frame';

const Review = dynamic(() => import('@/components/consent-review').then(module => module.ConsentReview), {
  ssr: false, loading: WorkspaceLoading,
});

export default function Page() { return <Review />; }
