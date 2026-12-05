import React, { useState } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { EnvelopeIcon, EyeIcon, EyeSlashIcon, LockClosedIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../context/AuthContext';
import PortalBackdrop from '../components/ui/PortalBackdrop';
import toast from 'react-hot-toast';

const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const reduce = useReducedMotion();

  if (user) return <Navigate to="/dashboard" replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const userData = await login(email, password);
      toast.success(`Welcome, ${userData.firstName}!`);
      navigate('/dashboard', { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Invalid email or password');
    } finally {
      setLoading(false);
    }
  };

  const rise = (delay) => (reduce ? {} : {
    initial: { opacity: 0, y: 18, filter: 'blur(6px)' },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    transition: { duration: 0.7, delay, ease: [0.2, 0.8, 0.2, 1] }
  });

  return (
    <div className="relative flex min-h-screen overflow-hidden">
      <PortalBackdrop pick={[0, 3]} />

      {/* Brand (wide screens) */}
      <div className="relative z-10 hidden flex-col items-center justify-center px-16 lg:flex lg:w-1/2">
        <motion.div {...rise(0.1)} className="text-center">
          <div className="glass mx-auto mb-10 grid h-36 w-36 place-items-center rounded-[2.5rem] shadow-lift">
            <img src="/admin/logo.png.png" alt="Flare Technologies" className="h-24 w-24 rounded-2xl object-contain" />
          </div>
          <h2 className="text-5xl font-semibold tracking-tight text-ink dark:text-white">Flare CRM</h2>
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Flare Technologies — Internal Portal</p>
          <div className="mx-auto my-8 h-1 w-16 rounded-full bg-primary-400" aria-hidden="true" />
          <p className="text-sm leading-7 text-slate-400 dark:text-slate-500">CEO · Growth Team<br />Dev Team · Marketing Interns</p>
        </motion.div>
      </div>

      {/* Sign-in card */}
      <div className="relative z-10 flex w-full items-center justify-center px-5 py-12 lg:w-1/2">
        <motion.div {...rise(0.2)} className="glass w-full max-w-md rounded-[32px] p-8 shadow-lift sm:p-10">
          <div className="mb-8 flex justify-center lg:hidden">
            <span className="glass grid h-16 w-16 place-items-center rounded-3xl"><img src="/admin/logo.png.png" alt="Flare" className="h-11 w-11 object-contain" /></span>
          </div>

          <div className="mb-8">
            <h1 className="text-2xl font-semibold tracking-tight text-ink dark:text-white">Sign in</h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Access your Flare workspace</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="login-email" className="mb-1.5 ml-4 block text-xs font-medium text-slate-500 dark:text-slate-400">Email address</label>
              <div className="relative">
                <EnvelopeIcon className="pointer-events-none absolute left-4 top-1/2 z-10 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="your@email.com"
                  className="input !py-3 pl-11"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="mb-1.5 ml-4 block text-xs font-medium text-slate-500 dark:text-slate-400">Password</label>
              <div className="relative">
                <LockClosedIcon className="pointer-events-none absolute left-4 top-1/2 z-10 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="input !py-3 pl-11 pr-12"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-slate-400 transition hover:bg-slate-900/[0.05] hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  {showPassword ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                </button>
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn btn-primary mt-2 w-full !py-3.5">
              {loading ? (
                <>
                  <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  Signing in…
                </>
              ) : 'Sign in to Flare'}
            </button>
          </form>

          <p className="mt-8 text-center text-xs text-slate-400 dark:text-slate-500">© {new Date().getFullYear()} Flare Technologies</p>
        </motion.div>
      </div>
    </div>
  );
};

export default Login;
