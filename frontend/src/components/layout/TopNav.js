import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { isActivePath } from './navItems';

// The main sections as plain words over a "liquid" underline: its leading edge arrives first and the tail catches up,
// so it stretches towards the section you pick and then settles under it.
const INSET = 16; // matches the links' px-4, so the line is as wide as the word
const LEAD = '240ms cubic-bezier(0.4, 0, 0.2, 1)';
const TAIL = '480ms cubic-bezier(0.3, 1.25, 0.4, 1)';

const TopNav = ({ items, pathname }) => {
  const listRef = useRef(null);
  const [line, setLine] = useState(null); // { left, right, dir }  dir: 1 moving right, -1 moving left, 0 no animation
  const activeHref = items.find((item) => isActivePath(pathname, item.href))?.href;

  const place = useCallback((animate) => {
    const list = listRef.current;
    const link = list?.querySelector('[data-active="true"]');
    if (!link) { setLine(null); return; }
    const item = link.parentElement;
    const left = item.offsetLeft + INSET;
    const right = list.clientWidth - (item.offsetLeft + item.offsetWidth - INSET);
    setLine((prev) => ({ left, right, dir: animate && prev ? Math.sign(left - prev.left) : 0 }));
  }, []);

  useLayoutEffect(() => { place(true); }, [activeHref, place]);

  // Re-measure without animating when the bar changes size (window resize, font loading, items appearing)
  useEffect(() => {
    const observer = new ResizeObserver(() => place(false));
    observer.observe(listRef.current);
    return () => observer.disconnect();
  }, [place]);

  return (
    <nav aria-label="Main" className="mx-auto hidden min-w-0 lg:block">
      <ul ref={listRef} className="relative flex h-16 items-center gap-1 overflow-x-auto overflow-y-hidden px-1 [scrollbar-width:none]">
        {items.map((item) => {
          const active = item.href === activeHref;
          return (
            <li key={item.href}>
              <NavLink to={item.href} title={item.name} data-active={active}
                className={`block whitespace-nowrap px-4 py-2 text-[15px] font-semibold transition-colors ${active ? 'text-ink dark:text-white' : 'text-slate-500 hover:text-ink dark:text-slate-400 dark:hover:text-white'}`}>
                {item.short || item.name}
              </NavLink>
            </li>
          );
        })}
        {line && (
          <li aria-hidden="true" className="pointer-events-none absolute bottom-3 h-0.5 bg-ink motion-reduce:!transition-none dark:bg-white"
            style={{
              left: line.left,
              right: line.right,
              transition: line.dir ? `left ${line.dir > 0 ? TAIL : LEAD}, right ${line.dir > 0 ? LEAD : TAIL}` : 'none',
            }} />
        )}
      </ul>
    </nav>
  );
};

export default TopNav;
