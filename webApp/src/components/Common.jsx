import React from 'react';
import { motion } from 'framer-motion';
import { cn } from '../utils/utils';

/**
 * Refined Semantic Design Primitives
 * Consistent 4/8/12/16/24 spacing scale, crisp hairline borders, disciplined typography.
 */
export const UI = {
  CARD: "bg-bg-card border border-white/[0.08] rounded-card transition-colors duration-200",
  INPUT: "h-11 px-3.5 rounded-[10px] border bg-bg-elevated border-white/[0.1] text-white placeholder:text-neutral-500 font-normal text-sm focus:border-accent/70 focus:ring-2 focus:ring-accent/25 outline-hidden transition-all duration-150",
  BUTTON_BASE: "min-h-11 px-4 rounded-[10px] font-semibold text-sm tracking-[-0.01em] inline-flex items-center justify-center gap-2 outline-hidden focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-black transition-all duration-150 ease-out active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none select-none touch-manipulation",
  LABEL: "block mb-1.5 text-xs font-medium text-neutral-400 antialiased",
  EYEBROW: "text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400 antialiased",
  GLASS_ACTION: "flex items-center justify-center min-h-11 min-w-11 rounded-[10px] bg-white/[0.04] border border-white/[0.08] text-neutral-400 hover:text-white hover:bg-white/[0.08] outline-hidden focus-visible:ring-2 focus-visible:ring-accent active:scale-95 transition-all duration-150",
  /** Compact / comfortable / spacious — used by TrackerCard, skeleton, track grid. */
  DENSITY: {
    SMALL: {
      pad: 'p-3.5',
      stack: 'gap-2.5',
      count: 'text-[2.25rem]',
      btn: 'w-11 h-11 min-w-11 min-h-11',
      icon: 18,
      gauge: 'sm',
      gaugeMax: 'max-w-[10rem]',
      controlGap: 'gap-3',
    },
    MEDIUM: {
      pad: 'p-4 sm:p-5',
      stack: 'gap-3',
      count: 'text-[2.75rem] sm:text-5xl',
      btn: 'w-12 h-12 min-w-12 min-h-12',
      icon: 20,
      gauge: 'md',
      gaugeMax: 'max-w-[12rem] sm:max-w-[13rem]',
      controlGap: 'gap-4',
    },
    LARGE: {
      pad: 'p-5 sm:p-6',
      stack: 'gap-3.5',
      count: 'text-5xl sm:text-[3.5rem]',
      btn: 'w-12 h-12 min-w-12 min-h-12 sm:w-14 sm:h-14',
      icon: 22,
      gauge: 'lg',
      gaugeMax: 'max-w-[14rem] sm:max-w-[15rem]',
      controlGap: 'gap-5',
    },
  },
};

/**
 * tabak++ wordmark — matches Android AppHeader ("tabak++") on full variant,
 * compact "t++" available when space is tight.
 */
export const Logo = React.memo(({ size = 'md', compact = false, className }) => {
  const sizes = {
    sm: { word: "text-[1.125rem]", plus: "text-[1.125rem]" },
    md: { word: "text-2xl", plus: "text-2xl" },
    lg: { word: "text-4xl", plus: "text-4xl" },
  };
  const s = sizes[size] || sizes.md;

  return (
    <span className={cn("inline-flex items-baseline select-none antialiased font-black tracking-[-0.04em] leading-none", className)}>
      <span className={cn("text-white lowercase", s.word)}>
        {compact ? 't' : 'tabak'}
      </span>
      <span className={cn("text-accent", s.plus)}>
        ++
      </span>
    </span>
  );
});

export const Card = React.memo(({ children, className, danger, noPadding }) => (
  <div className={cn(
    UI.CARD,
    !noPadding && "p-5 sm:p-6",
    danger && "bg-red-950/15 border-red-500/25",
    "relative overflow-hidden",
    className
  )}>
    {children}
  </div>
));

export const Button = React.memo(({ children, onClick, className, variant = 'primary', disabled, size = 'md', style, type = "button", title }) => {
  const variants = {
    // Solid accent with black text — all 10 swatches clear WCAG AA.
    primary: "bg-accent text-black border border-transparent hover:brightness-110",
    secondary: "bg-white/[0.06] text-white border border-white/[0.1] hover:bg-white/[0.1]",
    danger: "bg-red-600 text-white border border-red-500/30 hover:bg-red-500",
    dangerOutline: "bg-transparent text-red-400 border border-red-500/35 hover:bg-red-500/10",
    ghost: "bg-transparent text-neutral-400 hover:text-white hover:bg-white/[0.06]",
    outline: "bg-transparent border border-accent/35 text-inherit hover:border-accent/60 hover:bg-accent/10",
  };

  const sizes = {
    sm: "min-h-11 h-11 px-3.5 text-xs",
    md: "min-h-11 h-11 px-4 text-sm",
    lg: "min-h-12 h-12 px-5 text-sm",
  };

  return (
    <motion.button
      type={type}
      whileTap={{ scale: 0.98 }}
      disabled={disabled}
      onClick={onClick}
      style={style}
      title={title}
      className={cn(
        UI.BUTTON_BASE,
        variants[variant],
        sizes[size],
        className
      )}
    >
      <span className="relative z-10 inline-flex items-center justify-center gap-2">{children}</span>
    </motion.button>
  );
});

export const Input = React.memo(({ value, onChange, label, type = "text", placeholder, isDark, className, required, id, ...props }) => {
  const inputId = id || (label ? `field-${String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className={cn("flex flex-col w-full", className)}>
      {label && (
        <label htmlFor={inputId} className={UI.LABEL}>
          {label}
        </label>
      )}
      <input
        id={inputId}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        className={cn(
          UI.INPUT,
          !isDark && "bg-bg-elevated/70"
        )}
        {...props}
      />
    </div>
  );
});
