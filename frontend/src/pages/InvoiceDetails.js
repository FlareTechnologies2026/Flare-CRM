import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, PaperAirplaneIcon, DocumentArrowDownIcon, BanknotesIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { StatusBadge } from '../components/common/Badge';
import Modal from '../components/common/Modal';
import { invoiceAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { format } from 'date-fns';

const InvoiceDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const [invoice, setInvoice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [payment, setPayment] = useState({ amount: '', method: 'bank_transfer', reference: '', notes: '' });

  useEffect(() => {
    fetchInvoice();
  }, [id]);

  const fetchInvoice = async () => {
    try {
      const response = await invoiceAPI.getOne(id);
      setInvoice(response.data.data);
    } catch (error) {
      toast.error('Invoice not found');
      navigate('/invoices');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPDF = async () => {
    try {
      const response = await invoiceAPI.getPDF(id);
      const blob = new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${invoice?.invoiceNumber || 'invoice'}.pdf`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      toast.error('Failed to download PDF');
    }
  };

  const handleSend = async () => {
    try {
      await invoiceAPI.send(id);
      toast.success('Invoice sent successfully');
      fetchInvoice();
    } catch (error) {
      toast.error('Failed to send invoice');
    }
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    try {
      await invoiceAPI.addPayment(id, {
        ...payment,
        amount: parseFloat(payment.amount)
      });
      toast.success('Payment recorded successfully');
      setShowPaymentModal(false);
      setPayment({ amount: '', method: 'bank_transfer', reference: '', notes: '' });
      fetchInvoice();
    } catch (error) {
      toast.error('Failed to record payment');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  if (!invoice) return null;

  const balanceDue = (invoice.totalAmount || 0) - (invoice.paidAmount || 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center">
          <button onClick={() => navigate('/invoices')} className="mr-4 text-gray-500 hover:text-gray-700">
            <ArrowLeftIcon className="h-6 w-6" />
          </button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{invoice.invoiceNumber}</h1>
              <StatusBadge status={invoice.status} />
            </div>
            <p className="text-gray-500 dark:text-gray-400">{invoice.client?.companyName}</p>
          </div>
        </div>
        <div className="flex gap-3">
          <button onClick={handleDownloadPDF} className="btn btn-secondary">
            <DocumentArrowDownIcon className="h-5 w-5 mr-2" />
            Download PDF
          </button>
          {invoice.status === 'draft' && (
            <button onClick={handleSend} className="btn btn-primary">
              <PaperAirplaneIcon className="h-5 w-5 mr-2" />
              Send Invoice
            </button>
          )}
          {['sent', 'partial', 'overdue'].includes(invoice.status) && (
            <button onClick={() => setShowPaymentModal(true)} className="btn btn-primary">
              <BanknotesIcon className="h-5 w-5 mr-2" />
              Record Payment
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Line Items</h3>
            </CardHeader>
            <CardBody>
              <table className="w-full">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700">
                    <th className="text-left py-3 text-sm font-medium text-gray-500">Description</th>
                    <th className="text-right py-3 text-sm font-medium text-gray-500">Qty</th>
                    <th className="text-right py-3 text-sm font-medium text-gray-500">Unit Price</th>
                    <th className="text-right py-3 text-sm font-medium text-gray-500">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.lineItems?.map((item, index) => (
                    <tr key={index} className="border-b border-gray-100 dark:border-gray-800">
                      <td className="py-3">{item.description}</td>
                      <td className="py-3 text-right">{item.quantity} {item.unit}</td>
                      <td className="py-3 text-right">{formatCurrency(item.unitPrice)}</td>
                      <td className="py-3 text-right font-medium">{formatCurrency(item.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-gray-200 dark:border-gray-700">
                    <td colSpan={3} className="py-3 text-right font-medium">Subtotal</td>
                    <td className="py-3 text-right font-medium">{formatCurrency(invoice.subtotal)}</td>
                  </tr>
                  {invoice.discountAmount > 0 && (
                    <tr>
                      <td colSpan={3} className="py-2 text-right text-gray-500">Discount</td>
                      <td className="py-2 text-right text-green-600">-{formatCurrency(invoice.discountAmount)}</td>
                    </tr>
                  )}
                  {invoice.taxAmount > 0 && (
                    <tr>
                      <td colSpan={3} className="py-2 text-right text-gray-500">Tax ({invoice.taxRate}%)</td>
                      <td className="py-2 text-right">{formatCurrency(invoice.taxAmount)}</td>
                    </tr>
                  )}
                  <tr className="border-t border-gray-200 dark:border-gray-700">
                    <td colSpan={3} className="py-3 text-right text-lg font-bold">Total</td>
                    <td className="py-3 text-right text-lg font-bold text-primary-900 dark:text-accent-500">
                      {formatCurrency(invoice.totalAmount)}
                    </td>
                  </tr>
                  {invoice.paidAmount > 0 && (
                    <>
                      <tr>
                        <td colSpan={3} className="py-2 text-right text-gray-500">Paid</td>
                        <td className="py-2 text-right text-green-600">-{formatCurrency(invoice.paidAmount)}</td>
                      </tr>
                      <tr className="border-t border-gray-200 dark:border-gray-700">
                        <td colSpan={3} className="py-3 text-right text-lg font-bold">Balance Due</td>
                        <td className={`py-3 text-right text-lg font-bold ${balanceDue > 0 ? 'text-red-600' : 'text-green-600'}`}>
                          {formatCurrency(balanceDue)}
                        </td>
                      </tr>
                    </>
                  )}
                </tfoot>
              </table>
            </CardBody>
          </Card>

          {invoice.payments?.length > 0 && (
            <Card className="mt-6">
              <CardHeader>
                <h3 className="text-lg font-semibold">Payment History</h3>
              </CardHeader>
              <CardBody>
                <div className="space-y-3">
                  {invoice.payments.map((payment, index) => (
                    <div key={index} className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-700 rounded-lg">
                      <div>
                        <p className="font-medium text-gray-900 dark:text-white">
                          {formatCurrency(payment.amount)}
                        </p>
                        <p className="text-sm text-gray-500">
                          {format(new Date(payment.date), 'MMM d, yyyy')} • {payment.method?.replace('_', ' ')}
                        </p>
                        {payment.reference && (
                          <p className="text-sm text-gray-400">Ref: {payment.reference}</p>
                        )}
                      </div>
                      <StatusBadge status="paid" />
                    </div>
                  ))}
                </div>
              </CardBody>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Details</h3>
            </CardHeader>
            <CardBody className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Client</span>
                <span className="font-medium">{invoice.client?.companyName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Issue Date</span>
                <span className="font-medium">{format(new Date(invoice.issueDate), 'MMM d, yyyy')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Due Date</span>
                <span className="font-medium">{format(new Date(invoice.dueDate), 'MMM d, yyyy')}</span>
              </div>
              {invoice.project && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Project</span>
                  <span className="font-medium">{invoice.project.name}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-gray-500">Created By</span>
                <span className="font-medium">
                  {invoice.createdBy?.firstName} {invoice.createdBy?.lastName}
                </span>
              </div>
            </CardBody>
          </Card>

          {invoice.notes && (
            <Card>
              <CardHeader>
                <h3 className="text-lg font-semibold">Notes</h3>
              </CardHeader>
              <CardBody>
                <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                  {invoice.notes}
                </p>
              </CardBody>
            </Card>
          )}
        </div>
      </div>

      <Modal isOpen={showPaymentModal} onClose={() => setShowPaymentModal(false)} title="Record Payment">
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Amount
            </label>
            <input
              type="number"
              step="0.01"
              max={balanceDue}
              value={payment.amount}
              onChange={(e) => setPayment({ ...payment, amount: e.target.value })}
              className="input"
              placeholder={`Max: ${formatCurrency(balanceDue)}`}
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Payment Method
            </label>
            <select
              value={payment.method}
              onChange={(e) => setPayment({ ...payment, method: e.target.value })}
              className="input"
            >
              <option value="bank_transfer">Bank Transfer</option>
              <option value="credit_card">Credit Card</option>
              <option value="paypal">PayPal</option>
              <option value="check">Check</option>
              <option value="cash">Cash</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Reference Number
            </label>
            <input
              type="text"
              value={payment.reference}
              onChange={(e) => setPayment({ ...payment, reference: e.target.value })}
              className="input"
              placeholder="Transaction ID or check number"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Notes
            </label>
            <textarea
              value={payment.notes}
              onChange={(e) => setPayment({ ...payment, notes: e.target.value })}
              className="input"
              rows={3}
            />
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={() => setShowPaymentModal(false)} className="btn btn-secondary">
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Record Payment
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default InvoiceDetails;
