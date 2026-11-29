"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Position = { left: number; top: number; width: number };

/** The "?" next to a page title: a click explains the page, and another click or Escape closes it. */
export default function PageHelp({ title, description, points }: { title: string; description: string; points: readonly string[] }) {
  // The page it was opened on: another page closes it by being another title.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popoverId = useId();
  const isOpen = openOn === title && position !== null;

  useEffect(() => {
    if (!isOpen) return;
    const close = () => setOpenOn(null);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (buttonRef.current?.contains(target) || document.getElementById(popoverId)?.contains(target))) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      buttonRef.current?.focus();
    };
    // Scrolling the explanation itself keeps it open.
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && document.getElementById(popoverId)?.contains(event.target)) return;
      close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [isOpen, popoverId]);

  const toggle = () => {
    if (isOpen) {
      setOpenOn(null);
      return;
    }
    const box = buttonRef.current?.getBoundingClientRect();
    if (!box) return;
    const margin = 12;
    const width = Math.min(420, window.innerWidth - margin * 2);
    setPosition({ left: Math.min(Math.max(margin, box.left - 24), window.innerWidth - width - margin), top: box.bottom + 8, width });
    setOpenOn(title);
  };

  return (
    <>
      <button ref={buttonRef} type="button" className="workspace-page-help" aria-label={`O stronie: ${title}`} title="Co jest na tej stronie?" aria-expanded={isOpen} aria-controls={isOpen ? popoverId : undefined} onClick={toggle}>?</button>
      {isOpen ? createPortal(
        <div id={popoverId} role="note" className="page-help-popover" style={{ left: position.left, top: position.top, width: position.width, maxHeight: `calc(100vh - ${Math.round(position.top) + 12}px)` }}>
          <strong>{title}</strong>
          <p>{description}</p>
          <ul>{points.map((point) => <li key={point}>{point}</li>)}</ul>
        </div>,
        document.body
      ) : null}
    </>
  );
}
