import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, PaperAirplaneIcon, DocumentArrowDownIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { StatusBadge } from '../components/common/Badge';
import Modal from '../components/common/Modal';
import { quoteAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

const defaultQuoteMessage = 'Thank you for your interest in our services. Please find attached our quote for your review.';

const QuoteDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const [quote, setQuote] = useState(null);
  const [loading, setLoading] = useState(true);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [showRejectReason, setShowRejectReason] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [showSendModal, setShowSendModal] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendForm, setSendForm] = useState({ subject: '', message: '' });

  useEffect(() => {
    fetchQuote();
  }, [id]);

  const fetchQuote = async () => {
    try {
      const response = await quoteAPI.getOne(id);
      setQuote(response.data.data);
    } catch (error) {
      toast.error('Quote not found');
      navigate('/quotes');
    } finally {
      setLoading(false);
    }
  };

  const getPrimaryContact = (q) => {
    if (!q?.client) return null;
    return q.client.primaryContact
      || q.client.contacts?.find((c) => c.isPrimary)
      || q.client.contacts?.[0]
      || null;
  };

  const openSendModal = () => {
    if (!quote) return;
    setSendForm({
      subject: `Quote ${quote.quoteNumber} from Flare Technologies`,
      message: defaultQuoteMessage
    });
    setShowSendModal(true);
  };

  const handleDownloadPDF = async () => {
    try {
      const response = await quoteAPI.getPDF(id);
      const blob = new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${quote?.quoteNumber || 'quote'}.pdf`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      toast.error('Failed to download PDF');
    }
  };

  const handleSend = async () => {
    setSending(true);
    try {
      await quoteAPI.send(quote._id, {
        subject: sendForm.subject,
        message: sendForm.message
      });
      toast.success('Quote sent successfully');
      setShowSendModal(false);
      fetchQuote();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to send quote');
    } finally {
      setSending(false);
    }
  };

  const handleAccept = async () => {
    setStatusUpdating(true);
    try {
      await quoteAPI.updateStatus(quote._id, { status: 'accepted' });
      toast.success('Quote marked as accepted');
      setShowRejectReason(false);
      setRejectionReason('');
      fetchQuote();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update quote status');
    } finally {
      setStatusUpdating(false);
    }
  };

  const handleReject = async () => {
    setStatusUpdating(true);
    try {
      await quoteAPI.updateStatus(quote._id, {
        status: 'rejected',
        rejectionReason: rejectionReason.trim() || undefined
      });
      toast.success('Quote marked as rejected');
      setShowRejectReason(false);
      setRejectionReason('');
      fetchQuote();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update quote status');
    } finally {
      setStatusUpdating(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  if (!quote) return null;

  const canAcceptOrReject = quote.status === 'sent' || quote.status === 'viewed';
  const primaryContact = getPrimaryContact(quote);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center">
          <button onClick={() => navigate('/quotes')} className="mr-4 text-gray-500 hover:text-gray-700">
            <ArrowLeftIcon className="h-6 w-6" />
          </button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-medium text-gray-900 dark:text-white">{quote.quoteNumber}</h1>
              <StatusBadge status={quote.status} />
            </div>
            <p className="text-gray-500 dark:text-gray-400">{quote.title}</p>
          </div>
        </div>
        <div className="flex gap-3 items-center flex-wrap justify-end">
          <button onClick={handleDownloadPDF} className="btn btn-secondary">
            <DocumentArrowDownIcon className="h-5 w-5 mr-2" />
            Download PDF
          </button>
          {quote.status === 'draft' && (
            <button onClick={openSendModal} className="btn btn-primary">
              <PaperAirplaneIcon className="h-5 w-5 mr-2" />
              Send Quote
            </button>
          )}
          {canAcceptOrReject && (
            <>
              <button
                onClick={handleAccept}
                disabled={statusUpdating}
                className="btn btn-primary"
              >
                Mark Accepted
              </button>
              <button
                onClick={() => setShowRejectReason((v) => !v)}
                disabled={statusUpdating}
                className="btn btn-secondary"
              >
                Mark Rejected
              </button>
            </>
          )}
        </div>
      </div>

      {canAcceptOrReject && showRejectReason && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            placeholder="Rejection reason (optional)"
            className="input max-w-md"
            disabled={statusUpdating}
          />
          <button
            onClick={handleReject}
            disabled={statusUpdating}
            className="btn btn-primary"
          >
            Confirm Reject
          </button>
        </div>
      )}

      <Modal
        isOpen={showSendModal}
        onClose={() => !sending && setShowSendModal(false)}
        title="Send Quote"
        size="md"
      >
        <div className="space-y-4">
          <div>
            <label className="label">To</label>
            <input
              type="text"
              className="input"
              value={primaryContact?.email || 'No primary contact email'}
              readOnly
              disabled
            />
          </div>
          <div>
            <label className="label">Subject</label>
            <input
              type="text"
              className="input"
              value={sendForm.subject}
              onChange={(e) => setSendForm((prev) => ({ ...prev, subject: e.target.value }))}
              disabled={sending}
            />
          </div>
          <div>
            <label className="label">Message</label>
            <textarea
              className="input"
              rows={5}
              value={sendForm.message}
              onChange={(e) => setSendForm((prev) => ({ ...prev, message: e.target.value }))}
              disabled={sending}
            />
          </div>
          <p className="text-xs text-gray-500">
            The quote PDF will be attached automatically.
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowSendModal(false)}
              className="btn btn-secondary"
              disabled={sending}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSend}
              className="btn btn-primary"
              disabled={sending || !primaryContact?.email}
            >
              {sending ? 'Sending...' : 'Send Email'}
            </button>
          </div>
        </div>
      </Modal>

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
                  {quote.lineItems?.map((item, index) => (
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
                    <td className="py-3 text-right font-medium">{formatCurrency(quote.subtotal)}</td>
                  </tr>
                  {quote.discountAmount > 0 && (
                    <tr>
                      <td colSpan={3} className="py-2 text-right text-gray-500">Discount</td>
                      <td className="py-2 text-right text-green-600">-{formatCurrency(quote.discountAmount)}</td>
                    </tr>
                  )}
                  {quote.taxAmount > 0 && (
                    <tr>
                      <td colSpan={3} className="py-2 text-right text-gray-500">Tax ({quote.taxRate}%)</td>
                      <td className="py-2 text-right">{formatCurrency(quote.taxAmount)}</td>
                    </tr>
                  )}
                  <tr className="border-t border-gray-200 dark:border-gray-700">
                    <td colSpan={3} className="py-3 text-right text-lg font-bold">Total</td>
                    <td className="py-3 text-right text-lg font-bold text-primary-900 dark:text-accent-500">
                      {formatCurrency(quote.totalAmount)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Details</h3>
            </CardHeader>
            <CardBody className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Client</span>
                <span className="font-medium">{quote.client?.companyName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Created</span>
                <span className="font-medium">{formatDate(quote.createdAt, 'MMM d, yyyy')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Valid Until</span>
                <span className="font-medium">{formatDate(quote.validUntil, 'MMM d, yyyy')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Version</span>
                <span className="font-medium">v{quote.version}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Created By</span>
                <span className="font-medium">
                  {quote.createdBy?.firstName} {quote.createdBy?.lastName}
                </span>
              </div>
            </CardBody>
          </Card>

          {quote.termsAndConditions && (
            <Card>
              <CardHeader>
                <h3 className="text-lg font-semibold">Terms & Conditions</h3>
              </CardHeader>
              <CardBody>
                <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                  {quote.termsAndConditions}
                </p>
              </CardBody>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};

export default QuoteDetails;
