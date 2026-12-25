// First-run setup, sign in and forgotten password.
import { BarChart3, Barcode, Receipt, Scissors, Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api, fileToBase64 } from '../lib.ts';
import { Button, Field, Problem, StateSelect } from '../ui.tsx';

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="welcome">
      <aside className="pitch">
        <h1>Billing and stock for your shop, made simple.</h1>
        <ul>
          <li><Receipt />Bill a customer in a few taps, with GST done for you</li>
          <li><Barcode />Print barcode labels and just scan to sell</li>
          <li><Scissors />Keep measurements, advances and delivery dates</li>
          <li><BarChart3 />See today's sales and what is running out</li>
        </ul>
      </aside>
      <div className="gate">{children}</div>
    </main>
  );
}

export function SignIn({ done }: { done: () => void }) {
  const [form, setForm] = useState({ username: '', password: '', code: '' });
  const [forgot, setForgot] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  async function submit() {
    setError('');
    try {
      if (forgot) {
        await api('/recover', form);
        setForgot(false);
        setNote('Password changed. Sign in with the new one.');
        setForm({ ...form, password: '', code: '' });
      } else {
        await api('/sign-in', form);
        done();
      }
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Frame>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h2>{forgot ? 'Reset the owner password' : 'Sign in'}</h2>
        {note && <p className="note info">{note}</p>}
        <Field label="Username">
          <input autoFocus required autoComplete="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
        </Field>
        {forgot && (
          <Field label="Recovery code" hint="The code you wrote down when the shop was set up.">
            <input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </Field>
        )}
        <Field label={forgot ? 'New password' : 'Password'}>
          <input required type="password" autoComplete={forgot ? 'new-password' : 'current-password'} value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Problem>{error}</Problem>
        <Button type="submit" size="lg" block>{forgot ? 'Change password' : 'Sign in'}</Button>
        <Button tone="ghost" block onClick={() => { setForgot(!forgot); setError(''); }}>
          {forgot ? 'Back to sign in' : 'Forgot password?'}
        </Button>
        {!forgot && <small>Cashiers: ask the owner to set a new password for you.</small>}
      </form>
    </Frame>
  );
}

export function Setup({ done }: { done: () => void }) {
  const [step, setStep] = useState<'shop' | 'owner' | 'code' | 'restore'>('shop');
  const [form, setForm] = useState({
    shopName: '', address: '', phone: '', stateCode: '36', gstScheme: 'regular', gstin: '',
    ownerName: '', username: '', password: '', again: '',
  });
  const [code, setCode] = useState('');
  const [saved, setSaved] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [backupPassword, setBackupPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  async function next() {
    setError('');
    if (step === 'shop') return setStep('owner');
    if (form.password !== form.again) return setError('The two passwords do not match');
    setBusy(true);
    try {
      const result = await api<{ recoveryCode: string }>('/setup', form);
      setCode(result.recoveryCode);
      setStep('code');
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  async function restore() {
    setError('');
    setBusy(true);
    try {
      await api('/setup/restore', { file: await fileToBase64(file!), password: backupPassword });
      done();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  if (step === 'code') {
    return (
      <Frame>
        <form onSubmit={(e) => { e.preventDefault(); done(); }}>
          <h2>Write down your recovery code</h2>
          <p>If you ever forget your password, this code is the only way back in. It is shown just this once.</p>
          <div className="code">{code}</div>
          <label className="row"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have written it down</label>
          <Button type="submit" size="lg" block disabled={!saved}>Open my shop</Button>
        </form>
      </Frame>
    );
  }

  if (step === 'restore') {
    return (
      <Frame>
        <form onSubmit={(e) => { e.preventDefault(); restore(); }}>
          <h2>Restore from a backup</h2>
          <p>Choose a backup file (.bbk) you saved earlier.</p>
          <Field label="Backup file"><input required type="file" accept=".bbk" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
          <Field label="Backup password"><input required type="password" value={backupPassword} onChange={(e) => setBackupPassword(e.target.value)} /></Field>
          <Problem>{error}</Problem>
          <Button type="submit" size="lg" block disabled={!file || busy}>{busy ? 'Restoring…' : 'Restore my shop'}</Button>
          <Button tone="ghost" block onClick={() => setStep('shop')}>Back</Button>
        </form>
      </Frame>
    );
  }

  return (
    <Frame>
      <form onSubmit={(e) => { e.preventDefault(); next(); }}>
        <small>Step {step === 'shop' ? 1 : 2} of 2</small>
        <h2>{step === 'shop' ? 'Tell us about your shop' : 'Create your owner login'}</h2>
        {step === 'shop' ? (
          <>
            <Field label="Shop name"><input autoFocus required value={form.shopName} onChange={set('shopName')} placeholder="As it should appear on bills" /></Field>
            <Field label="Address"><input value={form.address} onChange={set('address')} /></Field>
            <div className="row">
              <Field label="Phone"><input inputMode="tel" value={form.phone} onChange={set('phone')} /></Field>
              <Field label="State"><StateSelect value={form.stateCode} onChange={(stateCode) => setForm({ ...form, stateCode })} /></Field>
            </div>
            <Field label="GST" hint="Not sure? Ask your accountant. You can change this later.">
              <select value={form.gstScheme} onChange={set('gstScheme')}>
                <option value="regular">GST registered (regular)</option>
                <option value="composition">GST registered (composition scheme)</option>
                <option value="none">Not registered for GST</option>
              </select>
            </Field>
            {form.gstScheme !== 'none' && (
              <Field label="GSTIN" hint="15 characters. You can add it later in Settings.">
                <input value={form.gstin} maxLength={15} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} />
              </Field>
            )}
          </>
        ) : (
          <>
            <Field label="Your name"><input autoFocus required value={form.ownerName} onChange={set('ownerName')} /></Field>
            <Field label="Username" hint="What you will type to sign in. No spaces."><input required value={form.username} onChange={set('username')} autoComplete="username" /></Field>
            <Field label="Password" hint="At least 8 characters."><input required type="password" minLength={8} value={form.password} onChange={set('password')} autoComplete="new-password" /></Field>
            <Field label="Password again"><input required type="password" value={form.again} onChange={set('again')} autoComplete="new-password" /></Field>
          </>
        )}
        <Problem>{error}</Problem>
        <Button type="submit" size="lg" block disabled={busy}>{step === 'shop' ? 'Continue' : busy ? 'Setting up…' : 'Create my shop'}</Button>
        {step === 'shop'
          ? <Button tone="ghost" block icon={Upload} onClick={() => setStep('restore')}>I have a backup to restore</Button>
          : <Button tone="ghost" block onClick={() => setStep('shop')}>Back</Button>}
      </form>
    </Frame>
  );
}
