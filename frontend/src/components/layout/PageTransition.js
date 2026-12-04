import React from 'react';
import { useLocation, useOutlet } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

// Page changes: the old page blurs out, the new one blurs in and its sections rise in turn (.page-stagger in
// index.css). `filter` is cleared when done, so fixed-position popovers inside pages keep working. Off for people who
// ask for reduced motion.
const PageTransition = () => {
  const location = useLocation();
  const outlet = useOutlet(); // frozen per key, so the leaving page keeps rendering while it fades
  const reduce = useReducedMotion();
  if (reduce) return <div>{outlet}</div>;
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={location.pathname}
        className="page-stagger"
        initial={{ opacity: 0, filter: 'blur(8px)' }}
        animate={{ opacity: 1, filter: 'blur(0px)', transition: { duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }, transitionEnd: { filter: 'none' } }}
        exit={{ opacity: 0, filter: 'blur(8px)', transition: { duration: 0.16, ease: 'easeIn' } }}
      >
        {outlet}
      </motion.div>
    </AnimatePresence>
  );
};

export default PageTransition;
