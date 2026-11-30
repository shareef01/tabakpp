import React from 'react';
import { LayoutGrid, BarChart3, Settings } from 'lucide-react';
import { cn } from '../../utils/utils';

/**
 * Mobile Bottom Tab Bar — grounded full-width translucent bar.
 * Replaces the floating pill that hovered over cards and rows.
 */
export const BottomNav = React.memo(({ activeTab, onTabChange }) => {
  const tabs = [
    { id: 'track', icon: LayoutGrid, label: 'Track' },
    { id: 'history', icon: BarChart3, label: 'History' },
    { id: 'settings', icon: Settings, label: 'Settings' },
  ];

  return (
    <nav
      aria-label="Main navigation"
      className="fixed bottom-0 inset-x-0 z-100 bg-bg-panel/95 backdrop-blur-xl border-t border-white/[0.08] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="max-w-lg mx-auto h-[60px] px-2 grid grid-cols-3 items-stretch">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const Icon = tab.icon;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={cn(
                'relative flex flex-col items-center justify-center gap-1 min-h-11 rounded-lg transition-colors duration-150 active:scale-[0.97] touch-manipulation outline-hidden',
                'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset',
                isActive ? 'text-white' : 'text-neutral-400 hover:text-neutral-200'
              )}
              aria-label={tab.label}
              aria-current={isActive ? 'page' : undefined}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[2px] rounded-full bg-accent"
                />
              )}
              <Icon
                size={20}
                strokeWidth={isActive ? 2.25 : 1.85}
                className={cn('shrink-0 transition-colors', isActive ? 'text-accent' : 'text-neutral-400')}
                aria-hidden="true"
              />
              <span
                className={cn(
                  'text-[11px] leading-none select-none',
                  isActive ? 'text-white font-semibold' : 'text-neutral-400 font-medium'
                )}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
