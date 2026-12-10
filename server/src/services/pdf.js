const PDFDocument = require('pdfkit');
const config = require('../config');
const { fcfa, UNIT_LABELS } = require('../lib');

const BLUE = '#0B2A5B', ORANGE = '#F26A1B', GREY = '#5b6475';
const fmtDate = d => new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });

function header(doc, title, number, date) {
  doc.rect(0, 0, doc.page.width, 90).fill(BLUE);
  doc.fillColor('#fff').fontSize(22).font('Helvetica-Bold').text('BATI', 40, 30, { continued: true }).fillColor(ORANGE).text(' MARKET');
  doc.fillColor('#fff').fontSize(9).font('Helvetica').text(`${config.company.address} · ${config.company.phone} · ${config.company.email}`, 40, 60);
  doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(18).text(title, 40, 110);
  doc.fillColor(GREY).font('Helvetica').fontSize(10).text(`N° ${number}  ·  ${fmtDate(date)}`, 40, 134);
  doc.y = 160;
}

function table(doc, rows) {
  const x = 40, widths = [235, 55, 40, 85, 100];
  const head = ['Désignation', 'Unité', 'Qté', 'Prix unitaire', 'Total'];
  let y = doc.y;
  doc.rect(x, y, 515, 22).fill(BLUE);
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(9);
  let cx = x + 6; head.forEach((h, i) => { doc.text(h, cx, y + 7, { width: widths[i] - 8, align: i >= 2 ? 'right' : 'left' }); cx += widths[i]; });
  y += 26; doc.font('Helvetica').fillColor('#111');
  rows.forEach((r, idx) => {
    if (y > 740) { doc.addPage(); y = 50; }
    if (idx % 2) doc.rect(x, y - 3, 515, 20).fill('#f3f5f9').fillColor('#111');
    cx = x + 6;
    [r.name, UNIT_LABELS[r.unit] || r.unit, String(r.quantity), fcfa(r.unit_price), fcfa(r.line_total)].forEach((c, i) => {
      doc.fontSize(9).text(c, cx, y, { width: widths[i] - 8, align: i >= 2 ? 'right' : 'left', lineBreak: false, ellipsis: true }); cx += widths[i];
    });
    y += 20;
  });
  doc.y = y + 10;
}

function totals(doc, lines) {
  const x = 340; let y = doc.y;
  lines.forEach(([label, value, strong]) => {
    doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 12 : 10).fillColor(strong ? ORANGE : '#111');
    doc.text(label, x, y, { width: 120 }); doc.text(value, x + 120, y, { width: 95, align: 'right' }); y += strong ? 22 : 16;
  });
  doc.y = y + 6;
}

function toBuffer(build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Author: 'BATI MARKET' } });
    const chunks = []; doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    build(doc); doc.end();
  });
}

const customerBlock = (doc, label, name, extra) => {
  doc.fillColor(GREY).font('Helvetica-Bold').fontSize(9).text(label.toUpperCase(), 40, doc.y);
  doc.fillColor('#111').font('Helvetica').fontSize(10).text(name).text(extra || '');
  doc.moveDown(0.8);
};

const invoicePdf = ({ invoice, order, items, customer, payments }) => toBuffer(doc => {
  header(doc, 'FACTURE', invoice.number, invoice.issued_at);
  customerBlock(doc, 'Facturé à', customer.company_name || customer.full_name, `${customer.email}${customer.phone ? ' · ' + customer.phone : ''}`);
  const s = order.ship_snapshot;
  customerBlock(doc, 'Livraison', `${s.recipient} — ${s.phone}`, `${s.street}, ${s.city}${s.landmark ? ' (' + s.landmark + ')' : ''}`);
  doc.fillColor(GREY).fontSize(9).text(`Commande ${order.number}`); doc.moveDown(0.5);
  table(doc, items);
  const rows = [['Sous-total', fcfa(order.subtotal)]];
  if (order.discount) rows.push([`Remise${order.promo_code ? ' (' + order.promo_code + ')' : ''}`, '- ' + fcfa(order.discount)]);
  rows.push(['Livraison', fcfa(order.delivery_fee)], ['TOTAL', fcfa(order.total), true]);
  totals(doc, rows);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(BLUE).text('Paiements enregistrés', 40, doc.y);
  doc.font('Helvetica').fillColor('#111').fontSize(9);
  payments.forEach(p => doc.text(`${fmtDate(p.confirmed_at)} — ${p.receipt_number} — ${p.kind === 'refund' ? '-' : ''}${fcfa(p.amount)} (${p.method || p.provider})`));
  const due = order.total - order.amount_paid + order.amount_refunded * 0;
  doc.moveDown(0.5).font('Helvetica-Bold').text(due > 0 ? `Reste à payer : ${fcfa(due)}` : 'Facture acquittée.');
  if (config.company.ifu) doc.font('Helvetica').fillColor(GREY).text(`IFU : ${config.company.ifu}`);
});

const quotePdf = ({ quote, items, customer }) => toBuffer(doc => {
  header(doc, 'DEVIS', quote.number, quote.sent_at || quote.created_at);
  customerBlock(doc, 'Client', customer.company_name || customer.full_name, `${customer.email}${customer.phone ? ' · ' + customer.phone : ''}`);
  customerBlock(doc, 'Projet', quote.project_title, quote.site_address || '');
  table(doc, items);
  const rows = [['Sous-total', fcfa(quote.subtotal)]];
  if (quote.discount) rows.push(['Remise', '- ' + fcfa(quote.discount)]);
  rows.push(['Transport', fcfa(quote.transport_fee)], ['TOTAL', fcfa(quote.total), true]);
  totals(doc, rows);
  doc.font('Helvetica').fontSize(9).fillColor(GREY);
  if (quote.valid_until) doc.text(`Devis valable jusqu'au ${fmtDate(quote.valid_until)}. Prix en Pi (π), sous réserve de disponibilité des stocks.`);
  if (quote.admin_notes) doc.moveDown(0.5).fillColor('#111').text(quote.admin_notes);
});

const receiptPdf = ({ payment, order, customer }) => toBuffer(doc => {
  header(doc, payment.kind === 'refund' ? 'REÇU DE REMBOURSEMENT' : 'REÇU DE PAIEMENT', payment.receipt_number, payment.confirmed_at);
  customerBlock(doc, 'Client', customer.full_name, customer.email);
  doc.font('Helvetica').fontSize(11).fillColor('#111')
    .text(`Commande : ${order.number}`).text(`Transaction : ${payment.reference}`)
    .text(`Moyen : ${payment.method || payment.provider}`).text(`Nature : ${payment.purpose}`).moveDown();
  doc.font('Helvetica-Bold').fontSize(16).fillColor(ORANGE).text(fcfa(payment.amount));
  doc.moveDown().font('Helvetica').fontSize(9).fillColor(GREY).text(`Total commande : ${fcfa(order.total)} — Payé : ${fcfa(order.amount_paid)}`);
});

module.exports = { invoicePdf, quotePdf, receiptPdf };
