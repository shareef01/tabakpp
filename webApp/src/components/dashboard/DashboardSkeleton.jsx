import React from 'react';
import { cn } from '../../utils/utils';

/**
 * DashboardSkeleton — matches the card radius and grid rhythm to prevent layout shift.
 */
export const DashboardSkeleton = React.memo(({ widgetSize }) => {
  const heights = {
    SMALL: 'min-h-[11rem]',
    MEDIUM: 'min-h-[13rem]',
    LARGE: 'min-h-[15rem]',
  };

  return (
    <div role="status" aria-label="Loading screen" className="space-y-4 animate-pulse">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
        {[0, 1].map((i) => (
          <div
            key={i}
            className={cn(
              'bg-bg-card border border-white/[0.06] rounded-card',
              heights[widgetSize] || heights.MEDIUM
            )}
          />
        ))}
      </div>
      <div className="w-full h-44 bg-bg-card border border-white/[0.06] rounded-card" />
    </div>
  );
});
