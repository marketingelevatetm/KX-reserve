"use client";
import React from 'react';
import Link from 'next/link';
// CSS is imported in layout.jsx

const Navbar = () => {
  return (
    <nav className="navbar">
      <Link href="/" className="nav-brand">
        <img src="/logo.webp" alt="KarachiXpress Logo" className="nav-logo" />
        <h1 className="nav-title">Karachi<span className="gradient-text-gold">Xpress</span> Reserve</h1>
      </Link>
      <div className="nav-links">
        <Link href="/" className="nav-link">Book Now</Link>
      </div>
    </nav>
  );
};

export default Navbar;
