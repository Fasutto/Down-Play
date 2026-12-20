import React, { useEffect, useRef, useState } from 'react';

interface SkeletonHandoffProps {
  isLoading: boolean;
  skeleton: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const SkeletonHandoff: React.FC<SkeletonHandoffProps> = ({
  isLoading,
  skeleton,
  children,
  className = '',
}) => {
  const wasLoadingRef = useRef(isLoading);
  const [phase, setPhase] = useState<'loading' | 'revealing' | 'done'>(
    isLoading ? 'loading' : 'done'
  );

  useEffect(() => {
    if (isLoading) {
      wasLoadingRef.current = true;
      setPhase('loading');
      return;
    }
    if (wasLoadingRef.current) {
      wasLoadingRef.current = false;
      setPhase('revealing');
    } else {
      setPhase('done');
    }
  }, [isLoading]);

  if (phase === 'loading') {
    return <div className={className}>{skeleton}</div>;
  }

  return (
    <div className={`relative ${className}`.trim()}>
      {children}
      {phase === 'revealing' && (
        <div
          aria-hidden="true"
          onAnimationEnd={() => setPhase('done')}
          className="skeleton-handoff-overlay absolute inset-0 z-20 pointer-events-none overflow-hidden rounded-[inherit]"
        >
          <div className="w-full h-full">{skeleton}</div>
        </div>
      )}
    </div>
  );
};
