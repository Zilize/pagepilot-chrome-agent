import React, { useEffect, useRef, useState } from 'react';

interface CollapsibleProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
  /** Keep children mounted in DOM when closed (default false so collapsed items stay out of tab order) */
  keepMounted?: boolean;
}

const CLOSE_UNMOUNT_MS = 250;

export const Collapsible: React.FC<CollapsibleProps> = ({
  open,
  children,
  className = '',
  innerClassName = '',
  keepMounted = false,
}) => {
  const [mounted, setMounted] = useState(open || keepMounted);
  const [expanded, setExpanded] = useState(open);
  const unmountTimerRef = useRef<number | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);

  useEffect(() => {
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
    if (raf1Ref.current !== null) {
      window.cancelAnimationFrame(raf1Ref.current);
      raf1Ref.current = null;
    }
    if (raf2Ref.current !== null) {
      window.cancelAnimationFrame(raf2Ref.current);
      raf2Ref.current = null;
    }

    if (open) {
      if (!mounted) {
        setMounted(true);
        // Wait two frames so browser commits 0fr state before transitioning to 1fr
        raf1Ref.current = window.requestAnimationFrame(() => {
          raf2Ref.current = window.requestAnimationFrame(() => {
            setExpanded(true);
          });
        });
      } else {
        setExpanded(true);
      }
    } else {
      setExpanded(false);
      if (!keepMounted) {
        unmountTimerRef.current = window.setTimeout(() => {
          unmountTimerRef.current = null;
          setMounted(false);
        }, CLOSE_UNMOUNT_MS);
      }
    }

    return () => {
      if (unmountTimerRef.current !== null) {
        window.clearTimeout(unmountTimerRef.current);
      }
      if (raf1Ref.current !== null) {
        window.cancelAnimationFrame(raf1Ref.current);
      }
      if (raf2Ref.current !== null) {
        window.cancelAnimationFrame(raf2Ref.current);
      }
    };
  }, [open, keepMounted, mounted]);

  if (!mounted && !keepMounted) {
    return null;
  }

  return (
    <div
      className={`pp-collapsible ${className}`}
      data-open={expanded ? 'true' : 'false'}
      aria-hidden={!expanded}
    >
      <div className={`pp-collapsible-inner ${innerClassName}`}>{children}</div>
    </div>
  );
};
