# Handover checklist

## What has been verified
- Automated tests of billing, GST, returns, exchanges, stitching, stock, import, reports, permissions,
  backup and restore, and separation between shops, on both databases.
- Screens clicked through in a browser; desktop app self-test on macOS including invoice and label print layout.
- Speed with 1 lakh product variants, 10 lakh customers and 5 lakh bills (one user).

## Not yet verified. Do these before real sales
- [ ] Install on the actual Windows PC and use it for a day with test items
- [ ] Print a bill on the shop's printer; set Settings → Billing & printing to match
- [ ] Print labels on the real label stock and scan them with the real scanner
- [ ] Accountant approves: tax rates, a tax invoice, a credit note, the GST report, and how stitching
      advances are taxed (the app bills tax when the garment is delivered, not when the advance is taken)
- [ ] Confirm regular or composition scheme and set it
- [ ] Restore a backup file onto a second computer
- [ ] Online only: deploy, then test sign-in, a sale and a backup on the live server

## Known limits
- The offline app is one PC and one billing counter.
- Offline and online do not sync.
- WhatsApp opens a chat with the message ready; someone presses send. It sends text, not a PDF.
- No payment gateway: UPI and card are recorded by hand.
- No e-invoicing (IRN) or e-way bills. Ask the accountant whether the shop needs them.
- The installer is not code-signed, so Windows shows a warning on first install.
- No automatic updates: install the new version over the old one. Records are kept.
