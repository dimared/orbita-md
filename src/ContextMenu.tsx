import {useLayoutEffect, useRef, useState} from 'react';
import type {MouseEvent} from 'react';

import {t} from './i18n';
export type MenuItem = {label: string; action: () => void; disabled?: boolean; danger?: boolean; separator?: boolean};
export type MenuPoint = {x: number; y: number};
export function menuPoint(event: MouseEvent<HTMLElement>): MenuPoint {
  const rect = event.currentTarget.getBoundingClientRect();
  return {x: event.clientX || rect.left + 15, y: event.clientY || rect.bottom};
}
export function ContextMenu({point, items, onClose}: {point: MenuPoint; items: MenuItem[]; onClose: () => void}) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(point);
  const close = useRef(onClose); close.current = onClose;
  useLayoutEffect(() => {
    const element = menu.current!;
    const previous = document.activeElement as HTMLElement | null;
    const rect = element.getBoundingClientRect();
    setPosition({x: Math.max(8, Math.min(point.x, window.innerWidth - rect.width - 8)), y: Math.max(8, Math.min(point.y, window.innerHeight - rect.height - 8))});
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const outside = (event: PointerEvent) => { if (!element.contains(event.target as Node)) close.current(); };
    const dismiss = () => close.current();
    const scroll = (event: Event) => { if (!element.contains(event.target as Node)) dismiss(); };
    document.addEventListener('pointerdown', outside, true); window.addEventListener('resize', dismiss); window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', dismiss); window.removeEventListener('scroll', scroll, true);
      if (element.contains(document.activeElement) || document.activeElement === document.body) previous?.focus();
    };
  }, [point.x, point.y]);
  return <div ref={menu} className="context-menu" role="menu" aria-label={t("Действия")} style={{left: position.x, top: position.y}} onContextMenu={(event) => event.preventDefault()} onKeyDown={(event) => {
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); return; }
    const buttons = [...menu.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  }}>{items.map((item, i) => <div key={i}>{item.separator && <div className="context-separator" role="separator" />}<button type="button" role="menuitem" className={item.danger ? 'context-danger' : ''} disabled={item.disabled} onClick={() => { onClose(); item.action(); }}>{item.label}</button></div>)}</div>;
}
