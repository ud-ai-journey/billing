import JsBarcode from 'jsbarcode';
import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';

export function Barcode({ value, height = 36, width = 1.6, text = true }: { value: string; height?: number; width?: number; text?: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    JsBarcode(svg.current!, value, { format: 'CODE128', height, width, fontSize: 12, margin: 0, displayValue: text });
  }, [value, height, width, text]);
  return <svg ref={svg} role="img" aria-label={`Barcode ${value}`} />;
}

/** In-app dialog used instead of browser pop-ups. */
export function Modal({ title, onClose, onSubmit, children }: {
  title: string;
  onClose: () => void;
  onSubmit?: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="overlay">
      <form
        className="modal"
        role="dialog"
        aria-label={title}
        onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit?.(); }}
      >
        <header className="no-print">
          <h3>{title}</h3>
          <button type="button" className="link" onClick={onClose}>Close</button>
        </header>
        {children}
      </form>
    </div>
  );
}
