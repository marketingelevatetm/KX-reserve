"use client";
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

/**
 * Full-viewport Apple-style Portal Modal matching the clean customer confirmation sheet.
 * Renders directly inside document.body so parent transforms/animations never clip the backdrop.
 */
export default function AdminModal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = '480px',
  children,
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && onClose) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100vw',
        height: '100dvh',
        backgroundColor: 'rgba(0, 0, 0, 0.78)',
        backdropFilter: 'blur(4px)',
        WebkitBackdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 99999,
        padding: '1rem',
        boxSizing: 'border-box'
      }}
    >
      <div
        className="animate-fade-in"
        style={{
          background: 'var(--color-surface, #1c1c1e)',
          color: 'var(--color-text, #f5f5f7)',
          borderRadius: '14px',
          border: '1px solid var(--color-border, rgba(255,255,255,0.12))',
          maxWidth,
          width: '100%',
          maxHeight: '90dvh',
          overflowY: 'auto',
          padding: '1.75rem 1.65rem',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
          position: 'relative'
        }}
      >
        {(title || onClose) && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              {title && (
                <h3 style={{
                  fontSize: '1.3rem',
                  fontWeight: 700,
                  color: 'var(--color-text)',
                  margin: 0,
                  letterSpacing: '-0.02em'
                }}>
                  {title}
                </h3>
              )}
              {subtitle && (
                <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
                  {subtitle}
                </p>
              )}
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                style={{
                  background: 'rgba(134,134,139,0.15)',
                  border: 'none',
                  borderRadius: '50%',
                  width: '32px',
                  height: '32px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--color-text-muted)',
                  cursor: 'pointer',
                  flexShrink: 0
                }}
              >
                <X size={17} />
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body
  );
}
