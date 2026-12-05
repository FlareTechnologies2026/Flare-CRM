import React, { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRightIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../context/AuthContext';
import PortalBackdrop from '../components/ui/PortalBackdrop';

// The public front door: soft glass, the logo in a glass tile, one ink pill into the portal.
const Welcome = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const reduce = useReducedMotion();

  useEffect(() => {
    if (user) navigate('/dashboard', { replace: true });
  }, [user, navigate]);

  const rise = (delay) => (reduce ? {} : {
    initial: { opacity: 0, y: 18, filter: 'blur(6px)' },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    transition: { duration: 0.7, delay, ease: [0.2, 0.8, 0.2, 1] }
  });

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden">
      <PortalBackdrop />

      <header className="relative z-10 flex items-center justify-between px-6 py-5 sm:px-10">
        <motion.div className="flex items-center gap-3" {...rise(0.05)}>
          <span className="glass grid h-10 w-10 place-items-center rounded-2xl"><img src="/admin/logo.png.png" alt="" className="h-7 w-7 object-contain" /></span>
          <span className="text-sm font-semibold tracking-wide text-ink dark:text-white">FLARE TECHNOLOGIES</span>
        </motion.div>
        <motion.div {...rise(0.1)}>
          <Link to="/login" className="btn btn-secondary !px-4 !py-2">Sign in</Link>
        </motion.div>
      </header>

      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 pb-20 text-center">
        <motion.div {...rise(0.15)} className="glass mb-10 grid h-36 w-36 place-items-center rounded-[2.5rem] shadow-lift">
          <img src="/admin/logo.png.png" alt="Flare Technologies" className="h-24 w-24 rounded-2xl object-contain" />
        </motion.div>
        <motion.h1 {...rise(0.3)} className="text-5xl font-semibold leading-none tracking-tight text-ink sm:text-7xl dark:text-white">
          Flare CRM
        </motion.h1>
        <motion.p {...rise(0.4)} className="mt-4 text-lg text-slate-500 dark:text-slate-400">
          Welcome to Flare Technologies
        </motion.p>
        <motion.div {...rise(0.5)} className="mt-10">
          <button type="button" onClick={() => navigate('/login')} className="btn btn-primary group !px-8 !py-4 text-base">
            Enter portal
            <ArrowRightIcon className="h-5 w-5 transition-transform duration-300 group-hover:translate-x-1" aria-hidden="true" />
          </button>
        </motion.div>
      </main>

      <p className="relative z-10 pb-6 text-center text-xs text-slate-400 dark:text-slate-500">
        © {new Date().getFullYear()} Flare Technologies. All rights reserved.
      </p>
    </div>
  );
};

export default Welcome;
