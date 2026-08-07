const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

const COLORS = {
  primary: '#0a1f3f',
  accent: '#edbc5c',
  text: '#333333',
  lightGray: '#f5f5f5',
  gray: '#666666'
};

// Generate Quote PDF
const generateQuotePDF = async (quote, client) => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const fileName = `quote_${quote.quoteNumber}.pdf`;
      const filePath = path.join(__dirname, '../uploads/quotes', fileName);

      // Ensure directory exists
      fs.mkdirSync(path.dirname(filePath), { recursive: true });

      const stream = fs.createWriteStream(filePath);
      doc.pipe(stream);

      // Header
      doc.rect(0, 0, doc.page.width, 100).fill(COLORS.primary);
      doc.fillColor('#ffffff').fontSize(28).text('Flare Technologies', 50, 35);
      doc.fontSize(12).text('IT Services Excellence', 50, 65);

      // Quote title
      doc.fillColor(COLORS.text).fontSize(24).text('QUOTATION', 50, 130);
      doc.fontSize(12).fillColor(COLORS.gray);
      doc.text(`Quote #: ${quote.quoteNumber}`, 400, 130);
      doc.text(`Date: ${new Date(quote.createdAt).toLocaleDateString()}`, 400, 145);
      doc.text(`Valid Until: ${new Date(quote.validUntil).toLocaleDateString()}`, 400, 160);

      // Client info
      doc.fillColor(COLORS.text).fontSize(14).text('Bill To:', 50, 190);
      doc.fontSize(12).text(client.companyName, 50, 210);
      const primaryContact = client.primaryContact || client.contacts[0];
      if (primaryContact) {
        doc.text(`${primaryContact.firstName} ${primaryContact.lastName}`, 50, 225);
        doc.text(primaryContact.email, 50, 240);
      }

      // Quote details
      doc.fontSize(16).fillColor(COLORS.text).text(quote.title, 50, 280);
      if (quote.description) {
        doc.fontSize(10).fillColor(COLORS.gray).text(quote.description, 50, 300, { width: 500 });
      }

      // Line items table
      let tableTop = quote.description ? 340 : 310;
      drawTableHeader(doc, tableTop);

      let y = tableTop + 25;
      quote.lineItems.forEach((item, i) => {
        if (y > 700) {
          doc.addPage();
          y = 50;
          drawTableHeader(doc, y);
          y += 25;
        }

        const bgColor = i % 2 === 0 ? '#ffffff' : COLORS.lightGray;
        doc.rect(50, y, 500, 20).fill(bgColor);
        doc.fillColor(COLORS.text).fontSize(10);
        doc.text(item.description.substring(0, 40), 55, y + 5, { width: 200 });
        doc.text(item.quantity.toString(), 260, y + 5);
        doc.text(item.unit, 310, y + 5);
        doc.text(`$${item.unitPrice.toFixed(2)}`, 360, y + 5);
        doc.text(`$${item.total.toFixed(2)}`, 460, y + 5);
        y += 20;
      });

      // Totals
      y += 20;
      doc.fontSize(11);
      doc.text('Subtotal:', 380, y);
      doc.text(`$${quote.subtotal.toFixed(2)}`, 460, y);
      y += 15;

      if (quote.discountAmount > 0) {
        doc.text(`Discount:`, 380, y);
        doc.text(`-$${quote.discountAmount.toFixed(2)}`, 460, y);
        y += 15;
      }

      if (quote.taxAmount > 0) {
        doc.text(`Tax (${quote.taxRate}%):`, 380, y);
        doc.text(`$${quote.taxAmount.toFixed(2)}`, 460, y);
        y += 15;
      }

      doc.rect(375, y, 175, 25).fill(COLORS.primary);
      doc.fillColor('#ffffff').fontSize(12).text('TOTAL:', 385, y + 7);
      doc.fillColor(COLORS.accent).text(`$${quote.totalAmount.toFixed(2)}`, 460, y + 7);

      // Terms & conditions
      if (quote.termsAndConditions) {
        y += 50;
        if (y > 650) {
          doc.addPage();
          y = 50;
        }
        doc.fillColor(COLORS.text).fontSize(12).text('Terms & Conditions', 50, y);
        doc.fontSize(9).fillColor(COLORS.gray).text(quote.termsAndConditions, 50, y + 15, { width: 500 });
      }

      // Footer
      const footerY = doc.page.height - 50;
      doc.fontSize(8).fillColor(COLORS.gray);
      doc.text('Thank you for your business!', 50, footerY, { align: 'center', width: 500 });

      doc.end();

      stream.on('finish', () => {
        resolve({ filePath, fileName });
      });

      stream.on('error', reject);
    } catch (error) {
      reject(error);
    }
  });
};

// Generate Invoice PDF
const generateInvoicePDF = async (invoice, client) => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const fileName = `invoice_${invoice.invoiceNumber}.pdf`;
      const filePath = path.join(__dirname, '../uploads/invoices', fileName);

      fs.mkdirSync(path.dirname(filePath), { recursive: true });

      const stream = fs.createWriteStream(filePath);
      doc.pipe(stream);

      // Header
      doc.rect(0, 0, doc.page.width, 100).fill(COLORS.primary);
      doc.fillColor('#ffffff').fontSize(28).text('Flare Technologies', 50, 35);
      doc.fontSize(12).text('IT Services Excellence', 50, 65);

      // Invoice title
      doc.fillColor(COLORS.text).fontSize(24).text('INVOICE', 50, 130);
      doc.fontSize(12).fillColor(COLORS.gray);
      doc.text(`Invoice #: ${invoice.invoiceNumber}`, 400, 130);
      doc.text(`Date: ${new Date(invoice.issueDate).toLocaleDateString()}`, 400, 145);
      doc.text(`Due Date: ${new Date(invoice.dueDate).toLocaleDateString()}`, 400, 160);

      // Status badge
      const statusColors = {
        paid: '#28a745',
        overdue: '#dc3545',
        sent: '#007bff',
        draft: '#6c757d'
      };
      const statusColor = statusColors[invoice.status] || COLORS.gray;
      doc.rect(400, 175, 80, 20).fill(statusColor);
      doc.fillColor('#ffffff').fontSize(10).text(invoice.status.toUpperCase(), 410, 180);

      // Client info
      doc.fillColor(COLORS.text).fontSize(14).text('Bill To:', 50, 190);
      doc.fontSize(12).text(client.companyName, 50, 210);
      if (invoice.billingAddress?.street) {
        doc.text(invoice.billingAddress.street, 50, 225);
        doc.text(`${invoice.billingAddress.city}, ${invoice.billingAddress.state} ${invoice.billingAddress.zipCode}`, 50, 240);
      }

      // Line items table
      let tableTop = 280;
      drawTableHeader(doc, tableTop);

      let y = tableTop + 25;
      invoice.lineItems.forEach((item, i) => {
        if (y > 700) {
          doc.addPage();
          y = 50;
          drawTableHeader(doc, y);
          y += 25;
        }

        const bgColor = i % 2 === 0 ? '#ffffff' : COLORS.lightGray;
        doc.rect(50, y, 500, 20).fill(bgColor);
        doc.fillColor(COLORS.text).fontSize(10);
        doc.text(item.description.substring(0, 40), 55, y + 5, { width: 200 });
        doc.text(item.quantity.toString(), 260, y + 5);
        doc.text(item.unit, 310, y + 5);
        doc.text(`$${item.unitPrice.toFixed(2)}`, 360, y + 5);
        doc.text(`$${item.total.toFixed(2)}`, 460, y + 5);
        y += 20;
      });

      // Totals
      y += 20;
      doc.fontSize(11);
      doc.text('Subtotal:', 380, y);
      doc.text(`$${invoice.subtotal.toFixed(2)}`, 460, y);
      y += 15;

      if (invoice.discountAmount > 0) {
        doc.text(`Discount:`, 380, y);
        doc.text(`-$${invoice.discountAmount.toFixed(2)}`, 460, y);
        y += 15;
      }

      if (invoice.taxAmount > 0) {
        doc.text(`Tax (${invoice.taxRate}%):`, 380, y);
        doc.text(`$${invoice.taxAmount.toFixed(2)}`, 460, y);
        y += 15;
      }

      doc.rect(375, y, 175, 25).fill(COLORS.primary);
      doc.fillColor('#ffffff').fontSize(12).text('TOTAL:', 385, y + 7);
      doc.fillColor(COLORS.accent).text(`$${invoice.totalAmount.toFixed(2)}`, 460, y + 7);

      y += 30;
      if (invoice.paidAmount > 0) {
        doc.fillColor(COLORS.text).text('Paid:', 380, y);
        doc.text(`$${invoice.paidAmount.toFixed(2)}`, 460, y);
        y += 15;
      }

      doc.fontSize(12).fillColor(invoice.balanceDue > 0 ? '#dc3545' : '#28a745');
      doc.text('Balance Due:', 380, y);
      doc.text(`$${invoice.balanceDue.toFixed(2)}`, 460, y);

      // Payment terms
      if (invoice.paymentTerms) {
        y += 40;
        doc.fillColor(COLORS.text).fontSize(12).text('Payment Terms', 50, y);
        doc.fontSize(9).fillColor(COLORS.gray).text(invoice.paymentTerms, 50, y + 15, { width: 500 });
      }

      // Footer
      const footerY = doc.page.height - 50;
      doc.fontSize(8).fillColor(COLORS.gray);
      doc.text('Thank you for your business!', 50, footerY, { align: 'center', width: 500 });

      doc.end();

      stream.on('finish', () => {
        resolve({ filePath, fileName });
      });

      stream.on('error', reject);
    } catch (error) {
      reject(error);
    }
  });
};

// Helper function to draw table header
function drawTableHeader(doc, y) {
  doc.rect(50, y, 500, 20).fill(COLORS.primary);
  doc.fillColor('#ffffff').fontSize(10);
  doc.text('Description', 55, y + 5);
  doc.text('Qty', 260, y + 5);
  doc.text('Unit', 310, y + 5);
  doc.text('Price', 360, y + 5);
  doc.text('Total', 460, y + 5);
}

module.exports = {
  generateQuotePDF,
  generateInvoicePDF
};
