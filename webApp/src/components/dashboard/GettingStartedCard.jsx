import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, CircleDot } from 'lucide-react';
import { cn } from '../../utils/utils';
import { Card } from '../Common';

export const GettingStartedCard = React.memo(({ onboarding }) => {
  if (onboarding?.hasTrackingEvidence) return null;

  return (
    <AnimatePresence>
      <motion.div
        key="getting-started"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.22 }}
      >
        <Card className="p-5">
          <div className="mb-3">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
              GETTING STARTED
            </span>
          </div>

          <div className="space-y-2.5">
            <Step
              icon={onboarding?.hasTracker ? <CheckCircle2 size={16} className="text-accent" /> : <CircleDot size={16} className="text-neutral-500" />}
              label="Tracker created"
              complete={!!onboarding?.hasTracker}
            />
            <Step
              icon={onboarding?.hasTracker ? <CheckCircle2 size={16} className="text-accent" /> : <CircleDot size={16} className="text-neutral-500" />}
              label="Daily target set"
              complete={!!onboarding?.hasTracker}
            />
            <Step
              icon={<CircleDot size={16} className="text-neutral-500" />}
              label="Record your first activity"
              complete={false}
            />
          </div>

          <p className="mt-3.5 text-xs text-neutral-400 leading-relaxed">
            Your target is the daily level you want to stay at or below.
          </p>
        </Card>
      </motion.div>
    </AnimatePresence>
  );
});

const Step = ({ icon, label, complete }) => (
  <div className="flex items-center gap-2.5">
    <span className="shrink-0">{icon}</span>
    <span className={cn(
      'text-sm font-medium',
      complete ? 'text-white' : 'text-neutral-400'
    )}>
      {label}
    </span>
  </div>
);
