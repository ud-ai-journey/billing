import { ArrowDownToLine, BarChart3, Printer } from 'lucide-react';
import { useState } from 'react';
import { date, dateTime, has, periods, rupees, useLoad, type Me } from '../lib.ts';
import { Button, Card, Chips, Empty, PageHeader, Printable, Problem } from '../ui.tsx';

const REPORTS: [id: string, title: string, about: string, dated: boolean][] = [
  ['daily', 'Day by day', 'Sales and returns for each day', true],
  ['money', 'Day closing', 'Cash, UPI and card to tally at night', true],
  ['sales', 'All bills', 'Every bill with its GST', true],
  ['items', 'What sold', 'Pieces, sales and margin by item', true],
  ['gst', 'GST summary', 'HSN-wise totals for your accountant', true],
  ['returns', 'Returns', 'What came back and why', true],
  ['stock', 'Stock on hand', 'Everything you have, and its value', false],
  ['low', 'Running low', 'What to reorder', false],
  ['movements', 'Stock movements', 'Every change to stock, and who made it', true],
  ['customers', 'Customers', 'Who buys, and how much', false],
  ['stitching', 'Stitching', 'Orders taken in the period', true],
];

export function Reports({ me }: { me: Me }) {
  const options = periods();
  const [name, setName] = useState('daily');
  const [period, setPeriod] = useState('month');
  const [custom, setCustom] = useState(() => ({ from: options[3].from, to: options[3].to }));
  const range = options.find((p) => p.id === period) ?? custom;
  const query = `from=${range.from}&to=${range.to}`;
  const { data, error } = useLoad<any>(`/reports/${name}?${query}`);
  const list = REPORTS.filter(([id]) => (id !== 'stitching' || has(me, 'stitching')) && (id !== 'returns' || has(me, 'returns')));
  const [, title, about, dated] = list.find(([id]) => id === name) ?? list[0];
  const report = data?.name === name ? data : null;

  const cell = (type: string, value: any) =>
    value === null || value === undefined || value === '' ? '—'
      : type === 'money' ? rupees(Number(value))
      : type === 'datetime' ? dateTime(value)
      : type === 'date' ? date(value)
      : String(value);

  const table = report && (
    <table>
      <thead><tr>{report.columns.map((c: any) => <th key={c.key} className={c.type === 'money' || c.type === 'number' ? 'num' : ''}>{c.label}</th>)}</tr></thead>
      <tbody>
        {report.rows.map((row: any, i: number) => (
          <tr key={i}>{report.columns.map((c: any) => <td key={c.key} className={c.type === 'money' || c.type === 'number' ? 'num' : ''}>{cell(c.type, row[c.key])}</td>)}</tr>
        ))}
      </tbody>
      {report.rows.length > 0 && Object.keys(report.totals).length > 0 && (
        <tfoot>
          <tr>{report.columns.map((c: any, i: number) => (
            <td key={c.key} className={c.type === 'money' || c.type === 'number' ? 'num' : ''}>{c.key in report.totals ? cell(c.type, report.totals[c.key]) : i === 0 ? 'Total' : ''}</td>
          ))}</tr>
        </tfoot>
      )}
    </table>
  );

  return (
    <>
      <PageHeader title="Reports" about="Pick a report, pick the dates, then download or print it.">
        <a className="btn primary" href={`/api/reports/${name}/excel?${query}`} download><ArrowDownToLine size={18} />Excel</a>
        <Button tone="soft" icon={Printer} onClick={() => window.print()}>Print or PDF</Button>
      </PageHeader>
      <Chips value={name} onChange={setName} options={list.map(([value, label]) => ({ value, label }))} />
      {dated && (
        <div className="row between">
          <Chips value={period} onChange={setPeriod} options={[...options.map((p) => ({ value: p.id, label: p.label })), { value: 'custom', label: 'Choose dates' }]} />
          {period === 'custom' && (
            <div className="row">
              <input type="date" aria-label="From date" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} />
              <input type="date" aria-label="To date" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} />
            </div>
          )}
        </div>
      )}
      <Problem>{error}</Problem>
      <Card title={`${title} · ${about}`} pad={false}>
        <div className="table-wrap">{table}</div>
        {report && !report.rows.length && <Empty icon={BarChart3} title="Nothing to show for these dates" />}
        {report && report.count > report.rows.length && <p style={{ padding: 16 }}><small>Showing {report.rows.length} of {report.count} rows. Totals cover all of them. Download Excel for the full list.</small></p>}
      </Card>
      <div hidden>
        <Printable page="a4">
          <article className="doc p-a4">
            <header><h3>{me.shop.name}</h3><div>{title}{dated && `: ${date(range.from)} to ${date(range.to)}`}</div></header>
            {table}
          </article>
        </Printable>
      </div>
    </>
  );
}
