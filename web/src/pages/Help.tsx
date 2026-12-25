import { has, type Me } from '../lib.ts';
import { Card, PageHeader } from '../ui.tsx';

export function Help({ me }: { me: Me }) {
  const owner = me.user.role === 'owner';
  const topics: [string, string[], boolean?][] = [
    ['Make a sale', [
      'Open "New sale".', 'Scan the barcode, or tap the product.', 'Type the customer’s mobile number and pick them, or add their name.',
      'Press "Take payment", choose Cash, UPI or Card, and save.', 'Print the bill or send it on WhatsApp.',
    ]],
    ['Take a return or exchange', [
      'Open "Bills" and search the customer’s mobile number.', 'Open the bill and press "Return or exchange".', 'Choose the items. Tick "Damaged" if they cannot be sold again.',
      'For an exchange choose "Store credit", then make a new sale and use the credit.',
    ], has(me, 'returns')],
    ['Take a stitching order', [
      'Open "Stitching" and press "New stitching order".', 'Add the customer, garment, charge, delivery date and any advance.', 'Print the tailor sheet.',
      'Move it along as it progresses. At pickup press "Deliver and bill".',
    ], has(me, 'stitching')],
    ['Add products and print barcodes', [
      'Open "Products & stock" and press "Add product" (or "Import from Excel").', 'Enter price and how many you have. A barcode is created.',
      'Print the labels and stick them on.', 'When new stock arrives, press "+ Stock" on that item.',
    ], owner],
    ['Close the day', [
      'Open "Reports" and choose "Day closing" for today.', 'Count the cash and compare with the Cash line.', 'Save a backup file once a week from Settings.',
    ], owner],
  ];
  return (
    <>
      <PageHeader title="Help" about="Short steps for everyday jobs." />
      <div className="grid2">
        {topics.filter(([, , show]) => show !== false).map(([title, steps]) => (
          <Card key={title} title={title}>
            <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8 }}>{steps.map((s) => <li key={s}>{s}</li>)}</ol>
          </Card>
        ))}
        <Card title="Keyboard shortcuts on New sale">
          <div className="line-item"><span>Search or scan</span><strong>F2</strong></div>
          <div className="line-item"><span>Customer mobile</span><strong>F4</strong></div>
          <div className="line-item"><span>Take payment</span><strong>F9</strong></div>
          <div className="line-item"><span>Close a window</span><strong>Esc</strong></div>
        </Card>
      </div>
    </>
  );
}
