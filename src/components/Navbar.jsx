"use client";
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Sun, Moon } from 'lucide-react';
import { db } from '../firebase';
import { doc, onSnapshot } from 'firebase/firestore';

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

  // Listen to Ramadan Config for date-based visibility
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'ramadanConfig', 'global'), docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        const today = new Date().toISOString().split('T')[0];
        const isEnabled = data.enabled !== false;
        const inDateWindow = data.startDate && data.endDate && today >= data.startDate && today <= data.endDate;
        setShowRamadanLink(Boolean(isEnabled && inDateWindow));
      } else {
        // Fallback: default to true for demonstration
        setShowRamadanLink(true);
      }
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

