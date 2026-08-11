"use client";
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Sun, Moon } from 'lucide-react';
// CSS is imported in layout.jsx

const Navbar = () => {
  const [isDark, setIsDark] = useState(false);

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

  const toggleTheme = () => {
    const nextMode = isDark ? 'light' : 'dark';
    setIsDark(!isDark);
    document.documentElement.setAttribute('data-theme', nextMode);
    localStorage.setItem('theme', nextMode);
  };

  return (
    <nav className="navbar">
      <Link href="/" className="nav-brand">
        <img src="/logo.webp" alt="KarachiXpress Logo" className="nav-logo" />
        <h1 className="nav-title"><span className="gradient-text-gold">The </span>Karachi Table</h1>
      </Link>
      <div className="nav-links">
        <Link href="/" className="nav-link">Book Now</Link>
        <Link href="/reservations" className="nav-link">My Reservations</Link>
        <button onClick={toggleTheme} className="btn-outline" style={{padding: '0.4rem', border: '1px solid var(--color-border)', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--color-surface)', color: 'var(--color-text)', cursor: 'pointer', outline: 'none'}}>
          {isDark ? <Sun size={20} /> : <Moon size={20} />}
        </button>
      </div>
    </nav>
  );
};

export default Navbar;
