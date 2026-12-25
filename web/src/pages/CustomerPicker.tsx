// Mobile-number-first customer lookup, used when selling and when taking a stitching order.
import { UserPlus, UserRound, X } from 'lucide-react';
import { useLoad, type Customer } from '../lib.ts';
import { Badge, Field, StateSelect } from '../ui.tsx';

export type Picked = { mobile: string; name: string; stateCode: string; saved: Customer | null };
export const nobody = (stateCode: string): Picked => ({ mobile: '', name: '', stateCode, saved: null });

export function pickedProblem(p: Picked): string {
  if (!/^[6-9]\d{9}$/.test(p.mobile)) return 'Enter the customer’s 10-digit mobile number';
  if (!p.saved && !p.name.trim()) return 'Ask for the customer’s name';
  return '';
}

export function CustomerPicker({ value, onChange, shopState, inputRef }: {
  value: Picked; onChange: (p: Picked) => void; shopState: string; inputRef?: React.Ref<HTMLInputElement>;
}) {
  const search = !value.saved && value.mobile.length >= 3 ? `/customers/search?mobile=${value.mobile}` : null;
  const { data } = useLoad<Customer[]>(search, 150);
  const matches = search && data ? data.filter((c) => c.mobile.startsWith(value.mobile)) : [];
  const choose = (c: Customer) => onChange({ mobile: c.mobile, name: c.name, stateCode: c.state_code, saved: c });

  if (value.saved) {
    return (
      <div className="who">
        <UserRound size={22} />
        <div><strong>{value.saved.name}</strong><small>{value.saved.mobile}</small></div>
        <button type="button" className="back" aria-label="Change customer" onClick={() => onChange(nobody(shopState))}><X size={18} /></button>
      </div>
    );
  }
  const isNew = value.mobile.length === 10 && data && !matches.some((c) => c.mobile === value.mobile);
  return (
    <>
      <input
        ref={inputRef} inputMode="numeric" aria-label="Customer mobile number" placeholder="Customer mobile number"
        value={value.mobile}
        // A changed number never keeps the previous person's name.
        onChange={(e) => onChange({ ...nobody(shopState), mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
      />
      {matches.length > 0 && (
        <div className="suggest">
          {matches.map((c) => (
            <button type="button" key={c.id} onClick={() => choose(c)}><strong>{c.name}</strong><span>{c.mobile}</span></button>
          ))}
        </div>
      )}
      {isNew && (
        <>
          <div><Badge tone="green"><UserPlus size={13} />New customer</Badge></div>
          <input aria-label="Customer name" placeholder="Ask and type their name" value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />
          <details>
            <summary><small>Lives in another state?</small></summary>
            <Field label="State"><StateSelect value={value.stateCode} onChange={(stateCode) => onChange({ ...value, stateCode })} /></Field>
          </details>
        </>
      )}
    </>
  );
}
