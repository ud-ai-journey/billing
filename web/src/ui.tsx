// Shared building blocks. Screens use these so everything looks and behaves the same.
import JsBarcode from 'jsbarcode';
import { AlertCircle, CheckCircle2, ChevronLeft, Search, X, type LucideIcon } from 'lucide-react';
import {
  useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type FormEvent, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { STATES } from './lib.ts';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'primary' | 'soft' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: LucideIcon;
  block?: boolean;
};
export function Button({ tone = 'primary', size = 'md', icon: Icon, block, children, className = '', type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={`btn ${tone} ${size} ${block ? 'block' : ''} ${className}`} {...rest}>
      {Icon && <Icon size={size === 'sm' ? 15 : 18} aria-hidden />}
      {children}
    </button>
  );
}

export function Field({ label, hint, children, grow }: { label: string; hint?: string; children: ReactNode; grow?: boolean }) {
  return (
    <label className={grow ? 'field grow' : 'field'}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function StateSelect({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {[...STATES].sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </select>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="searchbox">
      <Search size={18} aria-hidden />
      <input value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} />
      {value && <button type="button" aria-label="Clear search" onClick={() => onChange('')}><X size={16} /></button>}
    </div>
  );
}

export function PageHeader({ title, about, back, children }: { title: string; about?: string; back?: () => void; children?: ReactNode }) {
  return (
    <header className="page-header">
      {back && <button type="button" className="back" onClick={back} aria-label="Go back"><ChevronLeft size={22} /></button>}
      <div className="titles">
        <h1>{title}</h1>
        {about && <p>{about}</p>}
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}

export function Card({ title, action, children, pad = true }: { title?: string; action?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className={pad ? 'card' : 'card flush'}>
      {(title || action) && <div className="card-head"><h2>{title}</h2>{action}</div>}
      {children}
    </section>
  );
}

export function Empty({ icon: Icon, title, text, children }: { icon: LucideIcon; title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon size={26} aria-hidden /></div>
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}

export const Badge = ({ tone = 'grey', children }: { tone?: 'grey' | 'green' | 'amber' | 'red' | 'blue' | 'brand'; children: ReactNode }) => (
  <span className={`badge ${tone}`}>{children}</span>
);

export const Problem = ({ children }: { children: ReactNode }) =>
  children ? <p className="problem" role="alert"><AlertCircle size={16} aria-hidden /> {children}</p> : null;

export function Choice<T extends string>({ value, onChange, options }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: LucideIcon }[];
}) {
  return (
    <div className="choice" role="radiogroup">
      {options.map(({ value: v, label, icon: Icon }) => (
        <button type="button" role="radio" aria-checked={v === value} key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {Icon && <Icon size={18} aria-hidden />}{label}
        </button>
      ))}
    </div>
  );
}

export function Chips({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <div className="chips">
      {options.map((o) => (
        <button type="button" key={o.value} className={o.value === value ? 'chip on' : 'chip'} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean;
}) {
  return (
    <label className="switch">
      <div><strong>{label}</strong>{hint && <small>{hint}</small>}</div>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function Modal({ title, about, onClose, onSubmit, children, footer, wide }: {
  title: string; about?: string; onClose: () => void; onSubmit?: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    const before = document.activeElement as HTMLElement | null;
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); before?.focus?.(); };
  }, []);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className={wide ? 'modal wide' : 'modal'} role="dialog" aria-modal="true" aria-label={title}
        onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit?.(); }}>
        <div className="modal-head">
          <div><h2>{title}</h2>{about && <p>{about}</p>}</div>
          <button type="button" className="back" aria-label="Close" onClick={onClose}><X size={20} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </form>
    </div>,
    document.body,
  );
}

// ---- Short confirmation messages at the bottom of the screen ----
type Toast = { id: number; text: string; bad: boolean };
let toasts: Toast[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export function toast(text: string, bad = false) {
  const id = Date.now() + Math.random();
  toasts = [...toasts, { id, text, bad }];
  emit();
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emit(); }, bad ? 6000 : 3000);
}
export function Toasts() {
  const list = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => toasts);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={t.bad ? 'toast bad' : 'toast'}>
          {t.bad ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}{t.text}
        </div>
      ))}
    </div>
  );
}

/** Runs a save: disables double presses and reports the outcome. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = async (work: () => Promise<unknown>, done?: string) => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    try {
      await work();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast((e as Error).message, true);
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, run };
}

/**
 * Shows a document and prints only it. A second copy sits outside the app,
 * which is the only thing visible on paper.
 */
export function Printable({ page, children }: { page: '80mm' | 'a4' | '50x30' | '38x25'; children: ReactNode }) {
  // A receipt roll has no fixed length, so its size comes from the printer driver; only the column width is fixed.
  const rule = { '80mm': 'margin: 2mm', a4: 'size: A4; margin: 10mm', '50x30': 'size: 50mm 30mm; margin: 0', '38x25': 'size: 38mm 25mm; margin: 0' }[page];
  return (
    <>
      <div className="preview">{children}</div>
      {createPortal(<><style>{`@page { ${rule}; }`}</style>{children}</>, document.getElementById('print-root')!)}
    </>
  );
}

export function Barcode({ value, height = 36, width = 1.5, text = true }: { value: string; height?: number; width?: number; text?: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    JsBarcode(svg.current!, value, { format: 'CODE128', height, width, fontSize: 12, margin: 0, displayValue: text, background: 'transparent' });
  }, [value, height, width, text]);
  return <svg ref={svg} role="img" aria-label={`Barcode ${value}`} />;
}

/** A soft coloured square with initials, so products are easy to tell apart. */
export function Swatch({ name, group }: { name: string; group: string }) {
  let hue = 0;
  for (const c of group) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return <span className="swatch" aria-hidden style={{ background: `hsl(${hue} 55% 92%)`, color: `hsl(${hue} 45% 32%)` }}>{initials}</span>;
}
