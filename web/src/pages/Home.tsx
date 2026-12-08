import { AlertTriangle, Check, ChevronRight, Package, Scissors, ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import { addDays, date, go, has, isoToday, periods, rupees, useLoad, type Me } from '../lib.ts';
import { Badge, Button, Card, Chips, Empty, PageHeader, Problem } from '../ui.tsx';

export const STATUS: Record<string, { label: string; tone: 'grey' | 'blue' | 'amber' | 'green' | 'red' | 'brand' }> = {
  received: { label: 'Received', tone: 'grey' },
  in_progress: { label: 'Stitching', tone: 'blue' },
  trial: { label: 'Trial', tone: 'amber' },
  ready: { label: 'Ready', tone: 'green' },
  delivered: { label: 'Delivered', tone: 'brand' },
  cancelled: { label: 'Cancelled', tone: 'red' },
};

function Chart({ series, from, to }: { series: { day: string; sales: number }[]; from: string; to: string }) {
  const byDay = new Map(series.map((s) => [s.day, s.sales]));
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const monthly = days.length > 45;
  const buckets = new Map<string, number>();
  for (const day of days) {
    const key = monthly ? day.slice(0, 7) : day;
    buckets.set(key, (buckets.get(key) ?? 0) + (byDay.get(day) ?? 0));
  }
  const max = Math.max(1, ...buckets.values());
  const every = Math.ceil(buckets.size / 10);
  return (
    <div className="chart" role="img" aria-label="Sales over the period">
      {[...buckets].map(([key, value], i) => {
        const label = new Date(monthly ? `${key}-01` : key).toLocaleDateString('en-IN', monthly ? { month: 'short' } : { day: 'numeric', month: 'short' });
        return (
          <div className={key === isoToday() ? 'bar today' : 'bar'} key={key} title={`${label}: ${rupees(value)}`}>
            <i style={{ height: `${(Math.max(0, value) / max) * 100}%` }} />
            <small>{i % every === 0 ? label : ' '}</small>
          </div>
        );
      })}
    </div>
  );
}

export function Home({ me }: { me: Me }) {
  const options = periods();
  const [period, setPeriod] = useState('today');
  const [custom, setCustom] = useState({ from: addDays(isoToday(), -29), to: isoToday() });
  const range = options.find((p) => p.id === period) ?? custom;
  const { data, error } = useLoad<any>(`/summary?from=${range.from}&to=${range.to}`);
  // A single day still shows the last two weeks for context.
  const wide = range.from === range.to ? { from: addDays(range.to, -13), to: range.to } : range;
  const trend = useLoad<any>(`/summary?from=${wide.from}&to=${wide.to}`);

  const stale = me.copies && (!me.copies.last || Date.now() - new Date(me.copies.last).getTime() > 48 * 3600_000);
  const steps: { done: boolean; label: string; hint: string; to: string }[] | null = data && [
    { done: data.setup.products, label: 'Add your products', hint: 'One by one, or all at once from Excel', to: 'products' },
    { done: me.shop.rates_confirmed, label: 'Check your GST rates', hint: 'Confirm them with your accountant', to: 'settings/tax' },
    { done: !!me.shop.address && (me.shop.gst_scheme === 'none' || !!me.shop.gstin), label: 'Complete shop details', hint: 'Address and GSTIN printed on bills', to: 'settings' },
    { done: data.setup.cashiers, label: 'Add a login for your cashier', hint: 'Optional, if someone else bills', to: 'settings/people' },
    { done: data.setup.any_bill, label: 'Make your first sale', hint: 'Scan or tap an item, then take payment', to: 'sell' },
  ];
  const pending = steps?.filter((s) => !s.done) ?? [];

  return (
    <>
      <PageHeader title={`Hello, ${me.user.name.split(' ')[0]}`} about="How your shop is doing.">
        <Button icon={ShoppingBag} size="lg" onClick={() => go('sell')}>Start a sale</Button>
      </PageHeader>
      <div className="row between">
        <Chips value={period} onChange={setPeriod} options={[...options.map((p) => ({ value: p.id, label: p.label })), { value: 'custom', label: 'Choose dates' }]} />
        {period === 'custom' && (
          <div className="row">
            <input type="date" aria-label="From date" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} />
            <input type="date" aria-label="To date" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} />
          </div>
        )}
      </div>
      <Problem>{error}</Problem>
      {stale && <p className="note">No recent copy of your data has been saved. Close and reopen the app, and tell your software provider if this stays.</p>}

      {pending.length > 0 && pending.length > (data.setup.any_bill ? 1 : 0) && (
        <Card title={`Get set up · ${steps!.length - pending.length} of ${steps!.length} done`}>
          <div className="steps">
            {steps!.map((s) => (
              <a key={s.label} href={`#/${s.to}`} className={s.done ? 'step done' : 'step'}>
                {s.done ? <Badge tone="green"><Check size={13} />Done</Badge> : <Badge tone="amber">To do</Badge>}
                <div><strong>{s.label}</strong><small>{s.hint}</small></div>
                <ChevronRight size={18} />
              </a>
            ))}
          </div>
        </Card>
      )}

      {data && (
        <>
          <div className="stats">
            <section className="card stat hero"><small>Sales after returns</small><span className="figure">{rupees(data.sales - data.returns, false)}</span>
              <small>{data.returns > 0 ? `${rupees(data.returns, false)} returned` : 'No returns'}</small></section>
            <section className="card stat"><small>Bills</small><span className="figure">{data.bills}</span><small>{data.pieces} items sold</small></section>
            <section className="card stat"><small>Average bill</small><span className="figure">{rupees(data.bills ? Math.round(data.sales / data.bills) : 0, false)}</span></section>
            <section className="card stat"><small>Money received</small>
              <span className="figure">{rupees(data.payments.reduce((n: number, p: any) => n + p.amount, 0), false)}</span>
              <small>{data.payments.map((p: any) => `${p.method.toUpperCase()} ${rupees(p.amount, false)}`).join(' · ') || 'Nothing yet'}</small></section>
          </div>
          <Card title={range.from === range.to ? 'Last 14 days' : 'Sales over time'}>
            {trend.data && <Chart series={trend.data.series} from={wide.from} to={wide.to} />}
          </Card>
          <div className="grid3">
            <Card title="Best sellers">
              {data.top.map((t: any) => <div className="line-item" key={t.description}><span>{t.description}</span><Badge tone="brand">{t.quantity} sold</Badge></div>)}
              {!data.top.length && <Empty icon={ShoppingBag} title="Nothing sold yet" text="Items you sell in this period show here." />}
            </Card>
            <Card title="Running low" action={data.lowStock.length > 0 && <Button tone="ghost" size="sm" onClick={() => go('products/low')}>See all</Button>}>
              {data.lowStock.map((s: any) => (
                <div className="line-item" key={s.id}><span>{s.description}</span><Badge tone={s.stock <= 0 ? 'red' : 'amber'}>{s.stock} left</Badge></div>
              ))}
              {!data.lowStock.length && <Empty icon={data.setup.products ? Package : AlertTriangle} title={data.setup.products ? 'Stock looks good' : 'No products yet'} />}
            </Card>
            {has(me, 'stitching') && (
              <Card title="Stitching to deliver" action={<Button tone="ghost" size="sm" onClick={() => go('stitching')}>Open</Button>}>
                {data.due.map((o: any) => (
                  <a className="line-item" key={o.id} href={`#/stitching/${o.id}`}>
                    <div><strong>{o.name} · {o.garment_type}</strong>
                      <small style={o.due_date && o.due_date < isoToday() ? { color: 'var(--red)' } : undefined}>
                        {o.due_date ? `${o.due_date < isoToday() ? 'Late, was due' : 'Due'} ${date(o.due_date)}` : 'No date fixed'}
                      </small></div>
                    <Badge tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Badge>
                  </a>
                ))}
                {!data.due.length && <Empty icon={Scissors} title="No open orders" />}
              </Card>
            )}
          </div>
        </>
      )}
    </>
  );
}
