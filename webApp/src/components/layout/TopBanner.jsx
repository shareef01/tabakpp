import { useState, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { User, LogOut, LayoutGrid, Settings, ChevronDown, BarChart3 } from 'lucide-react';
import { cn } from '../../utils/utils';
import { Logo } from '../Common';

const NAV_TABS = [
  { id: 'track', icon: LayoutGrid, label: 'Track' },
  { id: 'history', icon: BarChart3, label: 'History' },
  { id: 'settings', icon: Settings, label: 'Settings' },
];

const initialsFrom = (name, email) => {
  const source = (name || email || '').trim();
  if (!source) return '';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
};

const AvatarFace = ({ user, size = 'md', className }) => {
  const dims = size === 'lg' ? 'w-9 h-9 text-xs' : 'w-7 h-7 text-[11px]';
  const initials = initialsFrom(user?.displayName, user?.email);
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative flex items-center justify-center overflow-hidden rounded-full bg-black ring-1 ring-inset ring-white/[0.12] shrink-0',
        dims,
        className
      )}
    >
      {user?.photoURL ? (
        <img src={user.photoURL} alt="" className="object-cover w-full h-full" />
      ) : initials ? (
        <span className="font-bold tracking-tight text-accent leading-none">{initials}</span>
      ) : (
        <User size={size === 'lg' ? 16 : 14} className="text-accent" strokeWidth={2.25} />
      )}
    </div>
  );
};

/**
 * TopBanner — grounded 56px navigation header.
 * Desktop (`showDesktopNav`) hosts primary Track / History / Settings tabs in the
 * center so there is no floating bottom dock covering desktop content.
 */
export const TopBanner = ({ user, activeTab = 'track', onNavigate, showDesktopNav = false, onRequestLogout }) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  const shortName = useMemo(() => {
    const raw = (user?.displayName || user?.email || '').trim();
    if (!raw) return null;
    if (raw.includes('@')) return raw.split('@')[0];
    return raw.split(/\s+/)[0];
  }, [user?.displayName, user?.email]);

  useEffect(() => {
    const clickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setIsOpen(false);
    };
    document.addEventListener('pointerdown', clickOutside);
    return () => document.removeEventListener('pointerdown', clickOutside);
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen]);

  return (
    <header className="w-full bg-bg-panel/95 backdrop-blur-md border-b border-white/[0.08]">
      <div className="max-w-5xl w-full h-14 flex items-center justify-between gap-3 px-4 md:px-6 mx-auto">
        {/* Brand wordmark — navigates to Track */}
        <button
          type="button"
          onClick={() => onNavigate('track')}
          aria-label="tabak++ home"
          className="inline-flex items-center min-h-11 pr-2 rounded-lg outline-hidden focus-visible:ring-2 focus-visible:ring-accent/60 transition-opacity hover:opacity-90"
        >
          <Logo size="sm" />
        </button>

        {/* Desktop primary navigation */}
        {showDesktopNav && (
          <nav
            aria-label="Main navigation"
            className="flex items-center p-1 gap-0.5 rounded-xl bg-white/[0.03] border border-white/[0.07]"
          >
            {NAV_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onNavigate(tab.id)}
                  aria-label={tab.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'relative inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-[13px] font-medium transition-colors duration-150 outline-hidden touch-manipulation',
                    'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-bg-panel',
                    isActive
                      ? 'text-white'
                      : 'text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.04]'
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="desktop-nav-active"
                      className="absolute inset-0 rounded-lg bg-white/[0.09] border border-white/[0.1]"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                    />
                  )}
                  <Icon
                    size={15}
                    strokeWidth={isActive ? 2.25 : 1.9}
                    className={cn('relative z-1 shrink-0', isActive ? 'text-accent' : 'text-neutral-400')}
                    aria-hidden="true"
                  />
                  <span className="relative z-1">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Account menu */}
        <div className="relative shrink-0" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setIsOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={isOpen}
            className={cn(
              'group relative flex items-center gap-2 min-h-11 h-11 pl-1.5 pr-2.5 rounded-full outline-hidden transition-colors duration-150 touch-manipulation',
              'bg-white/[0.04] border border-white/[0.08]',
              'hover:bg-white/[0.07] hover:border-white/[0.14]',
              'focus-visible:ring-2 focus-visible:ring-accent/60',
              isOpen && 'bg-white/[0.08] border-white/[0.16]'
            )}
          >
            <AvatarFace user={user} />
            {shortName && (
              <span className="hidden sm:block max-w-[7.5rem] text-xs font-medium text-neutral-200 truncate">
                {shortName}
              </span>
            )}
            <span className="sr-only">Account menu</span>
            <ChevronDown
              size={14}
              strokeWidth={2}
              className={cn(
                'text-neutral-400 transition-transform duration-150 shrink-0',
                isOpen && 'rotate-180 text-white'
              )}
              aria-hidden="true"
            />
          </button>

          <AnimatePresence>
            {isOpen && (
              <motion.div
                role="menu"
                initial={{ opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.98 }}
                transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
                className="absolute right-0 mt-2 w-60 rounded-xl bg-bg-elevated p-1.5 z-50 border border-white/[0.1] shadow-[0_18px_48px_rgba(0,0,0,0.75)]"
              >
                <div className="flex items-center gap-2.5 px-2.5 py-2 mb-1">
                  <AvatarFace user={user} size="lg" />
                  <div className="flex flex-col min-w-0">
                    <span className="text-[13px] font-semibold text-white truncate leading-tight">
                      {user?.displayName || shortName || 'Account'}
                    </span>
                    {user?.email && (
                      <span className="mt-0.5 text-[11px] text-neutral-400 truncate">
                        {user.email}
                      </span>
                    )}
                  </div>
                </div>

                <div className="h-px bg-white/[0.08] mx-1.5 mb-1" />

                <div className="space-y-0.5">
                  <DropdownItem icon={LayoutGrid} label="Track" onClick={() => { onNavigate('track'); setIsOpen(false); }} />
                  <DropdownItem icon={BarChart3} label="History" onClick={() => { onNavigate('history'); setIsOpen(false); }} />
                  <DropdownItem icon={Settings} label="Settings" onClick={() => { onNavigate('settings'); setIsOpen(false); }} />
                  <div className="h-px bg-white/[0.08] mx-1.5 my-1" />
                  <DropdownItem icon={LogOut} label="Sign out" onClick={() => { onRequestLogout(); setIsOpen(false); }} danger />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
};

const DropdownItem = ({ icon: Icon, label, onClick, danger }) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    className={cn(
      'w-full flex items-center gap-2.5 px-2.5 h-10 rounded-lg text-[13px] font-medium transition-colors duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-accent',
      danger
        ? 'text-rose-400 hover:bg-rose-500/10'
        : 'text-neutral-300 hover:text-white hover:bg-white/[0.06]'
    )}
  >
    <Icon size={15} strokeWidth={2} className="opacity-85 shrink-0" aria-hidden="true" />
    {label}
  </button>
);
