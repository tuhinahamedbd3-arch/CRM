import React from 'react';
import { motion } from 'motion/react';
import { MalishaEduHero } from './MalishaEduHero';

interface DashboardPageProps {
  onPrevious: () => void;
  onNext: () => void;
  previousLabel?: string;
  nextLabel?: string;
}

export function DashboardPage({
  onPrevious,
  onNext,
  previousLabel,
  nextLabel,
}: DashboardPageProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28 }}
    >
      <MalishaEduHero
        onPrevious={onPrevious}
        onNext={onNext}
        previousLabel={previousLabel}
        nextLabel={nextLabel}
      />
    </motion.div>
  );
}
