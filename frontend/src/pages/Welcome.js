import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const Welcome = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (user) { navigate('/dashboard', { replace: true }); return; }
    const t = setTimeout(() => setVisible(true), 100);
    return () => clearTimeout(t);
  }, [user, navigate]);

  return (
    <div
      className="min-h-screen flex flex-col relative overflow-hidden"
      style={{ background: '#0D0D1A' }}
    >
      {/* Animated background orbs */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div style={{
          position: 'absolute', top: '-10%', left: '-5%',
          width: 600, height: 600, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(255,69,0,0.12) 0%, transparent 65%)',
          animation: 'pulse 6s ease-in-out infinite',
        }} />
        <div style={{
          position: 'absolute', top: '20%', right: '-10%',
          width: 500, height: 500, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(0,201,177,0.1) 0%, transparent 65%)',
          animation: 'pulse 8s ease-in-out infinite 2s',
        }} />
        <div style={{
          position: 'absolute', bottom: '-10%', left: '30%',
          width: 400, height: 400, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(123,47,190,0.1) 0%, transparent 65%)',
          animation: 'pulse 7s ease-in-out infinite 1s',
        }} />
        {/* Grid */}
        <div style={{
          position: 'absolute', inset: 0, opacity: 0.025,
          backgroundImage: 'linear-gradient(rgba(255,255,255,1) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,1) 1px, transparent 1px)',
          backgroundSize: '60px 60px',
        }} />
      </div>

      {/* Top bar */}
      <div
        className="relative z-10 flex items-center px-8 py-5"
        style={{
          opacity: visible ? 1 : 0,
          transition: 'opacity 0.6s ease 0.1s',
        }}
      >
        <div className="flex items-center gap-3">
          <img
            src={`${process.env.PUBLIC_URL}/logo.png.png`}
            alt="Flare"
            className="h-9 w-9 object-contain"
          />
          <span className="text-white font-bold text-sm tracking-wide">FLARE TECHNOLOGIES</span>
        </div>
      </div>

      {/* Hero */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 pb-20">
        {/* Logo glow */}
        <div
          style={{
            opacity: visible ? 1 : 0,
            transform: visible ? 'scale(1) translateY(0)' : 'scale(0.85) translateY(20px)',
            transition: 'opacity 0.8s ease 0.2s, transform 0.8s ease 0.2s',
          }}
        >
          <div className="relative mx-auto mb-10" style={{ width: 160, height: 160 }}>
            {/* Glow rings */}
            <div style={{
              position: 'absolute', inset: -20,
              borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(255,69,0,0.2) 0%, rgba(0,201,177,0.1) 50%, transparent 70%)',
              animation: 'spin 12s linear infinite',
            }} />
            <div style={{
              position: 'absolute', inset: -8,
              borderRadius: '50%',
              border: '1px solid rgba(255,255,255,0.06)',
            }} />
            {/* Logo container */}
            <div style={{
              width: 160, height: 160,
              borderRadius: '2.5rem',
              background: 'rgba(255,255,255,0.04)',
              border: '1px solid rgba(255,255,255,0.1)',
              backdropFilter: 'blur(20px)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 0 60px rgba(255,69,0,0.15), 0 0 120px rgba(0,201,177,0.08)',
            }}>
              <img
                src={`${process.env.PUBLIC_URL}/logo.png.png`}
                alt="Flare Technologies"
                style={{ width: 110, height: 110, objectFit: 'contain' }}
              />
            </div>
          </div>
        </div>

        {/* Text */}
        <div
          className="text-center"
          style={{
            opacity: visible ? 1 : 0,
            transform: visible ? 'translateY(0)' : 'translateY(24px)',
            transition: 'opacity 0.8s ease 0.4s, transform 0.8s ease 0.4s',
          }}
        >
          <h1
            className="font-black mb-3"
            style={{
              fontSize: 'clamp(2.5rem, 6vw, 4.5rem)',
              letterSpacing: '-0.03em',
              lineHeight: 1,
              background: 'linear-gradient(135deg, #FF6B35 0%, #FFD700 35%, #00C9B1 65%, #A855F7 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              backgroundClip: 'text',
            }}
          >
            Flare CRM
          </h1>
          <p
            className="text-lg mb-2 font-medium"
            style={{ color: 'rgba(255,255,255,0.7)' }}
          >
            Welcome to Flare Technologies
          </p>
          <p
            className="text-sm mb-12"
            style={{ color: 'rgba(255,255,255,0.3)', maxWidth: 340, margin: '0 auto 3rem' }}
          >
    
          </p>

          <button
            onClick={() => navigate('/login')}
            className="relative px-14 py-4 rounded-2xl font-bold text-base overflow-hidden transition-all duration-300"
            style={{
              background: 'linear-gradient(135deg, #FF4500, #FF8C00, #00C9B1)',
              color: '#fff',
              boxShadow: '0 4px 30px rgba(255,69,0,0.3), 0 0 0 1px rgba(255,255,255,0.1)',
              letterSpacing: '0.02em',
            }}
            onMouseEnter={e => {
              e.currentTarget.style.transform = 'translateY(-2px) scale(1.02)';
              e.currentTarget.style.boxShadow = '0 8px 40px rgba(255,69,0,0.45), 0 0 0 1px rgba(255,255,255,0.15)';
            }}
            onMouseLeave={e => {
              e.currentTarget.style.transform = 'translateY(0) scale(1)';
              e.currentTarget.style.boxShadow = '0 4px 30px rgba(255,69,0,0.3), 0 0 0 1px rgba(255,255,255,0.1)';
            }}
          >
            Enter Portal
          </button>
        </div>
      </div>

      {/* Footer */}
      <p
        className="relative z-10 text-center text-xs pb-6"
        style={{
          color: 'rgba(255,255,255,0.15)',
          opacity: visible ? 1 : 0,
          transition: 'opacity 0.8s ease 0.9s',
        }}
      >
        © {new Date().getFullYear()} Flare Technologies. All rights reserved.
      </p>

      <style>{`
        @keyframes pulse {
          0%, 100% { transform: scale(1); opacity: 1; }
          50% { transform: scale(1.1); opacity: 0.7; }
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
};

export default Welcome;
