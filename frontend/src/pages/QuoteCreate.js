import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { quoteAPI, clientAPI, leadAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';

const QuoteCreate = () => {
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const [saving, setSaving] = useState(false);
  const [clients, setClients] = useState([]);
  const [leads, setLeads] = useState([]);
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    client: '',
    lead: '',
    validUntil: '',
    estimatedStartDate: '',
    discountType: 'percentage',
    discountValue: 0,
    taxRate: 0,
    termsAndConditions: '',
    notes: ''
  });
  const [lineItems, setLineItems] = useState([
    { description: '', quantity: 1, unitPrice: 0, unit: 'hours' }
  ]);
  const [budgetSummary, setBudgetSummary] = useState(null);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [clientRes, leadRes] = await Promise.all([
          clientAPI.getAll({ limit: 100 }),
          leadAPI.getAll({ limit: 100 })
        ]);
        setClients(clientRes.data.data);
        setLeads(leadRes.data.data);
      } catch (error) {
        console.error('Error loading form data:', error);
      }
    };
    fetchData();
  }, []);

  useEffect(() => {
    const loadBudget = async () => {
      if (!formData.client) {
        setBudgetSummary(null);
        return;
      }
      try {
        const response = await clientAPI.getBudgetSummary(formData.client);
        setBudgetSummary(response.data.data);
      } catch (error) {
        console.error('Error loading budget summary:', error);
        setBudgetSummary(null);
      }
    };
    loadBudget();
  }, [formData.client]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleLineItemChange = (index, field, value) => {
    setLineItems(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  };

  const addLineItem = () => {
    setLineItems(prev => [...prev, { description: '', quantity: 1, unitPrice: 0, unit: 'hours' }]);
  };

  const removeLineItem = (index) => {
    if (lineItems.length === 1) return;
    setLineItems(prev => prev.filter((_, i) => i !== index));
  };

  const calculateSubtotal = () => {
    return lineItems.reduce((sum, item) => sum + (item.quantity * item.unitPrice), 0);
  };

  const calculateTotal = () => {
    const subtotal = calculateSubtotal();
    const discount = formData.discountType === 'percentage'
      ? subtotal * (formData.discountValue / 100)
      : parseFloat(formData.discountValue) || 0;
    const afterDiscount = subtotal - discount;
    const tax = afterDiscount * (formData.taxRate / 100);
    return afterDiscount + tax;
  };

  const selectedClient = clients.find(c => c._id === formData.client);
  const quoteTotal = calculateTotal();
  const projectedCommitted = budgetSummary
    ? (budgetSummary.committed || 0) + quoteTotal
    : null;
  const showBudgetWarning =
    budgetSummary?.allocatedBudget != null &&
    projectedCommitted != null &&
    projectedCommitted > budgetSummary.allocatedBudget;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const items = lineItems.map(item => ({
        ...item,
        quantity: parseFloat(item.quantity),
        unitPrice: parseFloat(item.unitPrice),
        total: parseFloat(item.quantity) * parseFloat(item.unitPrice)
      }));

      const payload = {
        ...formData,
        lineItems: items,
        discountValue: parseFloat(formData.discountValue) || 0,
        taxRate: parseFloat(formData.taxRate) || 0
      };

      if (!payload.client) delete payload.client;
      if (!payload.lead) delete payload.lead;
      if (!payload.estimatedStartDate) delete payload.estimatedStartDate;

      const response = await quoteAPI.create(payload);
      toast.success('Quote created successfully');
      navigate(`/quotes/${response.data.data._id}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to create quote');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center">
        <button onClick={() => navigate('/quotes')} className="mr-4 text-gray-500 hover:text-gray-700">
          <ArrowLeftIcon className="h-6 w-6" />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">New Quote</h1>
          <p className="text-gray-500 dark:text-gray-400">Create a new quotation</p>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <Card>
              <CardHeader><h3 className="text-lg font-semibold">Quote Details</h3></CardHeader>
              <CardBody className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Title *</label>
                  <input type="text" name="title" value={formData.title} onChange={handleChange} className="input" required />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
                  <textarea name="description" value={formData.description} onChange={handleChange} className="input" rows={3} />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Client</label>
                    <select name="client" value={formData.client} onChange={handleChange} className="input">
                      <option value="">Select Client</option>
                      {clients.map(c => <option key={c._id} value={c._id}>{c.companyName}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Lead</label>
                    <select name="lead" value={formData.lead} onChange={handleChange} className="input">
                      <option value="">Select Lead</option>
                      {leads.map(l => <option key={l._id} value={l._id}>{l.entityType === 'company' ? l.company : `${l.firstName} ${l.lastName} - ${l.company}`}</option>)}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Valid Until *</label>
                    <input type="date" name="validUntil" value={formData.validUntil} onChange={handleChange} className="input" required />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Estimated Start Date</label>
                    <input type="date" name="estimatedStartDate" value={formData.estimatedStartDate} onChange={handleChange} className="input" />
                  </div>
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardHeader className="flex justify-between items-center">
                <h3 className="text-lg font-semibold">Line Items</h3>
                <button type="button" onClick={addLineItem} className="btn btn-secondary text-sm">
                  <PlusIcon className="h-4 w-4 mr-1" /> Add Item
                </button>
              </CardHeader>
              <CardBody>
                <div className="space-y-3">
                  {lineItems.map((item, index) => (
                    <div key={index} className="flex gap-3 items-start p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
                      <div className="flex-1">
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) => handleLineItemChange(index, 'description', e.target.value)}
                          className="input"
                          placeholder="Description"
                          required
                        />
                      </div>
                      <div className="w-20">
                        <input
                          type="number"
                          value={item.quantity}
                          onChange={(e) => handleLineItemChange(index, 'quantity', e.target.value)}
                          className="input"
                          placeholder="Qty"
                          min="1"
                          required
                        />
                      </div>
                      <div className="w-28">
                        <input
                          type="number"
                          value={item.unitPrice}
                          onChange={(e) => handleLineItemChange(index, 'unitPrice', e.target.value)}
                          className="input"
                          placeholder="Price"
                          min="0"
                          step="0.01"
                          required
                        />
                      </div>
                      <div className="w-24">
                        <select
                          value={item.unit}
                          onChange={(e) => handleLineItemChange(index, 'unit', e.target.value)}
                          className="input"
                        >
                          <option value="hours">Hours</option>
                          <option value="days">Days</option>
                          <option value="units">Units</option>
                          <option value="months">Months</option>
                          <option value="project">Project</option>
                        </select>
                      </div>
                      <div className="w-24 text-right pt-2 font-medium">
                        {formatCurrency(item.quantity * item.unitPrice)}
                      </div>
                      <button type="button" onClick={() => removeLineItem(index)} className="p-2 text-red-500 hover:text-red-700" disabled={lineItems.length === 1}>
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </CardBody>
            </Card>
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader><h3 className="text-lg font-semibold">Pricing</h3></CardHeader>
              <CardBody className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Discount Type</label>
                  <select name="discountType" value={formData.discountType} onChange={handleChange} className="input">
                    <option value="percentage">Percentage</option>
                    <option value="fixed">Fixed Amount</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Discount {formData.discountType === 'percentage' ? '(%)' : '(Amount)'}
                  </label>
                  <input type="number" name="discountValue" value={formData.discountValue} onChange={handleChange} className="input" min="0" step="0.01" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tax Rate (%)</label>
                  <input type="number" name="taxRate" value={formData.taxRate} onChange={handleChange} className="input" min="0" step="0.01" />
                </div>

                <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500">Subtotal</span>
                    <span className="font-medium">{formatCurrency(calculateSubtotal())}</span>
                  </div>
                  <div className="flex justify-between text-lg font-bold">
                    <span>Total</span>
                    <span className="text-blue-600">{formatCurrency(calculateTotal())}</span>
                  </div>
                </div>

                {showBudgetWarning && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 p-3 text-sm text-amber-800 dark:text-amber-200">
                    This quote would bring {selectedClient?.companyName || 'this client'}&apos;s committed total to{' '}
                    {formatCurrency(projectedCommitted)} of their {formatCurrency(budgetSummary.allocatedBudget)} allocated budget.
                  </div>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader><h3 className="text-lg font-semibold">Additional</h3></CardHeader>
              <CardBody className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Terms & Conditions</label>
                  <textarea name="termsAndConditions" value={formData.termsAndConditions} onChange={handleChange} className="input" rows={4} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Notes</label>
                  <textarea name="notes" value={formData.notes} onChange={handleChange} className="input" rows={3} />
                </div>
              </CardBody>
            </Card>
          </div>
        </div>

        <div className="flex justify-end gap-3 mt-6">
          <button type="button" onClick={() => navigate('/quotes')} className="btn btn-secondary">Cancel</button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? 'Creating...' : 'Create Quote'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default QuoteCreate;
