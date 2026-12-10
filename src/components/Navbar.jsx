"use client";
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Sun, Moon } from 'lucide-react';
import { db } from '../firebase';
import { getTorontoDateStr } from '../lib/timezone';
import { collection, onSnapshot } from 'firebase/firestore';

const Navbar = () => {
  const pathname = usePathname();
  const [isDark, setIsDark] = useState(false);
  const [showRamadanLink, setShowRamadanLink] = useState(false);

  useEffect(() => {
    // Check local storage or system preference
    const saved = localStorage.getItem('theme');
    if (saved === 'dark') {
      setIsDark(true);
      document.documentElement.setAttribute('data-theme', 'dark');
    } else if (saved === 'light') {
      setIsDark(false);
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      // Default to dark mode for this premium app explicitly!
      setIsDark(true);
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  }, []);

  // Listen to Ramadan Config (global + per-franchise overrides) for date-based visibility
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'ramadanConfig'), snap => {
      if (snap.empty) {
        setShowRamadanLink(true);
        return;
      }
      const today = getTorontoDateStr();
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const globalDoc = docs.find(d => d.id === 'global');

      const isActiveWindow = (cfg) => {
        if (!cfg || cfg.enabled === false) return false;
        if (cfg.startDate && cfg.endDate) return today >= cfg.startDate && today <= cfg.endDate;
        return true;
      };

      const anyCustomActive = docs.some(d => d.id !== 'global' && d.useGlobal === false && isActiveWindow(d));
      const globalActive = isActiveWindow(globalDoc);
      setShowRamadanLink(Boolean(globalActive || anyCustomActive));
    });
    return () => unsub();
  }, []);

  const toggleTheme = () => {
    const nextMode = isDark ? 'light' : 'dark';
    setIsDark(!isDark);
    document.documentElement.setAttribute('data-theme', nextMode);
    localStorage.setItem('theme', nextMode);
  };

  // Do not show the customer navbar on Admin dashboard, Kiosk display, or Queue pass
  if (pathname?.startsWith('/admin') || pathname?.startsWith('/kiosk') || pathname?.startsWith('/queue')) {
    return null;
  }

  return (
    <nav className="navbar">
      <Link href="/" className="nav-brand">
        <img src="/logo.webp" alt="KarachiXpress Logo" className="nav-logo" />
        <h1 className="nav-title"><span className="gradient-text-gold">The </span>Karachi Table</h1>
      </Link>
      <div className="nav-links">
        <Link href="/" className="nav-link">Book Now</Link>
        {showRamadanLink && (
          <Link href="/ramadan" className="nav-link nav-ramadan-link">🌙 Ramadan Buffet</Link>
        )}
        <Link href="/reservations" className="nav-link">My Reservations</Link>
        <button onClick={toggleTheme} className="btn-outline" style={{padding: '0.4rem', border: '1px solid var(--color-border)', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--color-surface)', color: 'var(--color-text)', cursor: 'pointer', outline: 'none'}}>
          {isDark ? <Sun size={20} /> : <Moon size={20} />}
        </button>
      </div>
    </nav>
  );
};

export default Navbar;

