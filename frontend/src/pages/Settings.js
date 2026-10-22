import React, { useState, useEffect } from 'react';
import { Tab } from '@headlessui/react';
import { PencilIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import { StatusBadge } from '../components/common/Badge';
import Modal from '../components/common/Modal';
import { adminAPI, serviceAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { formatDate } from '../utils/dateUtils';
import { BILLING_ENABLED } from '../config/features';

const Settings = () => {
  const [activeTab, setActiveTab] = useState(0);
  const tabs = ['Services', 'Email Templates', 'Currency', 'System Settings', 'Audit Logs'];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Settings</h1>
        <p className="text-gray-500 dark:text-gray-400">System configuration and administration</p>
      </div>

      <Tab.Group selectedIndex={activeTab} onChange={setActiveTab}>
        <Tab.List className="flex space-x-1 bg-gray-100 dark:bg-gray-800 p-1 rounded-lg overflow-x-auto">
          {tabs.map((tab) => (
            <Tab
              key={tab}
              className={({ selected }) =>
                `w-full py-2.5 text-sm font-medium leading-5 rounded-md transition-colors whitespace-nowrap
                ${selected
                  ? 'bg-white dark:bg-gray-700 text-primary-900 dark:text-white shadow'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                }`
              }
            >
              {tab}
            </Tab>
          ))}
        </Tab.List>
        <Tab.Panels className="mt-6">
          <Tab.Panel><ServicesPanel /></Tab.Panel>
          <Tab.Panel><EmailTemplatesPanel /></Tab.Panel>
          <Tab.Panel><CurrencyPanel /></Tab.Panel>
          <Tab.Panel>
            <div className="space-y-6">
              <ExpenseNotificationRecipientPanel />
              <LeadSummaryRecipientPanel />
              <SystemSettingsPanel />
            </div>
          </Tab.Panel>
          <Tab.Panel><AuditLogsPanel /></Tab.Panel>
        </Tab.Panels>
      </Tab.Group>
    </div>
  );
};

const ServicesPanel = () => {
  const { formatCurrency } = useCurrency();
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingService, setEditingService] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    category: 'development',
    basePrice: '',
    color: '#0a1f3f'
  });

  useEffect(() => {
    fetchServices();
  }, []);

  const fetchServices = async () => {
    try {
      const response = await serviceAPI.getAll();
      setServices(response.data.data);
    } catch (error) {
      console.error('Error fetching services:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (editingService) {
        await serviceAPI.update(editingService._id, formData);
        toast.success('Service updated');
      } else {
        await serviceAPI.create(formData);
        toast.success('Service created');
      }
      setShowModal(false);
      setEditingService(null);
      setFormData({ name: '', description: '', category: 'development', basePrice: '', color: '#0a1f3f' });
      fetchServices();
    } catch (error) {
      toast.error('Failed to save service');
    }
  };

  const handleEdit = (service) => {
    setEditingService(service);
    setFormData({
      name: service.name,
      description: service.description || '',
      category: service.category,
      basePrice: service.basePrice || '',
      color: service.color || '#0a1f3f'
    });
    setShowModal(true);
  };

  return (
    <Card>
      <CardHeader className="flex justify-between items-center">
        <h3 className="text-lg font-semibold">Service Catalog</h3>
        <button onClick={() => setShowModal(true)} className="btn btn-primary">Add Service</button>
      </CardHeader>
      <CardBody>
        {loading ? (
          <div className="flex justify-center py-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900"></div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {services.map((service) => (
              <div
                key={service._id}
                className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg hover:shadow-md group relative"
              >
                <div className="flex items-center justify-between mb-2">
                  <span
                    className="w-4 h-4 rounded-full"
                    style={{ backgroundColor: service.color }}
                  />
                  <button
                    onClick={() => handleEdit(service)}
                    className="p-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                    title="Edit service"
                  >
                    <PencilIcon className="h-4 w-4 text-gray-600 dark:text-gray-300" />
                  </button>
                </div>
                <h4 className="font-semibold text-gray-900 dark:text-white">{service.name}</h4>
                <p className="text-sm text-gray-500 capitalize">{service.category}</p>
                {service.basePrice && (
                  <p className="text-lg font-bold text-primary-900 dark:text-accent-500 mt-2">
                    {formatCurrency(service.basePrice)}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardBody>

      <Modal isOpen={showModal} onClose={() => { setShowModal(false); setEditingService(null); }} title={editingService ? 'Edit Service' : 'Add Service'}>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Name</label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="input"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Description</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              className="input"
              rows={3}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Category</label>
              <select
                value={formData.category}
                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                className="input"
              >
                <option value="development">Development</option>
                <option value="testing">Testing</option>
                <option value="outsourcing">Outsourcing</option>
                <option value="modernization">Modernization</option>
                <option value="integration">Integration</option>
                <option value="data_management">Data Management</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Base Price</label>
              <input
                type="number"
                value={formData.basePrice}
                onChange={(e) => setFormData({ ...formData, basePrice: e.target.value })}
                className="input"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Color</label>
            <input
              type="color"
              value={formData.color}
              onChange={(e) => setFormData({ ...formData, color: e.target.value })}
              className="h-10 w-full rounded cursor-pointer"
            />
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={() => setShowModal(false)} className="btn btn-secondary">Cancel</button>
            <button type="submit" className="btn btn-primary">Save</button>
          </div>
        </form>
      </Modal>
    </Card>
  );
};

const EmailTemplatesPanel = () => {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    subject: '',
    body: '',
    type: BILLING_ENABLED ? 'quote_sent' : 'welcome'
  });

  useEffect(() => {
    fetchTemplates();
  }, []);

  const fetchTemplates = async () => {
    try {
      const response = await adminAPI.getEmailTemplates();
      setTemplates(response.data.data);
    } catch (error) {
      console.error('Error fetching templates:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (editingTemplate) {
        await adminAPI.updateEmailTemplate(editingTemplate._id, formData);
        toast.success('Template updated');
      } else {
        await adminAPI.createEmailTemplate(formData);
        toast.success('Template created');
      }
      setShowModal(false);
      setEditingTemplate(null);
      setFormData({ name: '', subject: '', body: '', type: BILLING_ENABLED ? 'quote_sent' : 'welcome' });
      fetchTemplates();
    } catch (error) {
      toast.error('Failed to save template');
    }
  };

  return (
    <Card>
      <CardHeader className="flex justify-between items-center">
        <h3 className="text-lg font-semibold">Email Templates</h3>
        <button onClick={() => setShowModal(true)} className="btn btn-primary">Add Template</button>
      </CardHeader>
      <CardBody>
        {loading ? (
          <div className="flex justify-center py-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900"></div>
          </div>
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeader>Name</TableHeader>
                <TableHeader>Type</TableHeader>
                <TableHeader>Subject</TableHeader>
                <TableHeader>Status</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {templates.map((template) => (
                <TableRow
                  key={template._id}
                  onClick={() => {
                    setEditingTemplate(template);
                    setFormData({
                      name: template.name,
                      subject: template.subject,
                      body: template.body,
                      type: template.type
                    });
                    setShowModal(true);
                  }}
                >
                  <TableCell className="font-medium">{template.name}</TableCell>
                  <TableCell className="capitalize">{template.type?.replace('_', ' ')}</TableCell>
                  <TableCell>{template.subject}</TableCell>
                  <TableCell><StatusBadge status={template.isActive ? 'active' : 'inactive'} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardBody>

      <Modal isOpen={showModal} onClose={() => { setShowModal(false); setEditingTemplate(null); }} title={editingTemplate ? 'Edit Template' : 'Add Template'}>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Name</label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="input"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Type</label>
            <select
              value={formData.type}
              onChange={(e) => setFormData({ ...formData, type: e.target.value })}
              className="input"
            >
              {(BILLING_ENABLED || formData.type === 'quote_sent') && <option value="quote_sent">Quote Sent</option>}
              {(BILLING_ENABLED || formData.type === 'invoice_sent') && <option value="invoice_sent">Invoice Sent</option>}
              {(BILLING_ENABLED || formData.type === 'payment_received') && <option value="payment_received">Payment Received</option>}
              {(BILLING_ENABLED || formData.type === 'payment_reminder') && <option value="payment_reminder">Payment Reminder</option>}
              <option value="welcome">Welcome</option>
              <option value="project_update">Board update</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Subject</label>
            <input
              type="text"
              value={formData.subject}
              onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
              className="input"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Body</label>
            <textarea
              value={formData.body}
              onChange={(e) => setFormData({ ...formData, body: e.target.value })}
              className="input"
              rows={8}
              required
            />
            <p className="text-xs text-gray-500 mt-1">
              Available variables: {'{{clientName}}'}, {'{{companyName}}'}, {'{{amount}}'}, {'{{dueDate}}'}
            </p>
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={() => setShowModal(false)} className="btn btn-secondary">Cancel</button>
            <button type="submit" className="btn btn-primary">Save</button>
          </div>
        </form>
      </Modal>
    </Card>
  );
};

const CurrencyPanel = () => {
  const { exchangeRate: currentRate, refreshExchangeRate } = useCurrency();
  const [exchangeRate, setExchangeRate] = useState(89.62);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchExchangeRate();
  }, []);

  const fetchExchangeRate = async () => {
    try {
      const response = await adminAPI.getSettings();
      // Admin endpoint wraps each setting as { value, category, description }.
      // Defensively unwrap in case of legacy nested values.
      let raw = response.data.data?.exchangeRate;
      while (raw && typeof raw === 'object') raw = raw.value;
      const parsed = parseFloat(raw);
      if (!Number.isNaN(parsed) && parsed > 0) {
        setExchangeRate(parsed);
      }
    } catch (error) {
      console.error('Error fetching exchange rate:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await adminAPI.updateSettings({ exchangeRate });
      toast.success('Exchange rate updated successfully');
      await refreshExchangeRate();
    } catch (error) {
      toast.error('Failed to update exchange rate');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <h3 className="text-lg font-semibold">Exchange Rate Settings</h3>
        </CardHeader>
        <CardBody className="space-y-6">
          <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4">
            <p className="text-sm text-blue-800 dark:text-blue-200">
              Configure the USD to INR exchange rate for currency conversion across the application.
              All monetary values stored in the database are in USD and will be converted using this rate.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-sm font-medium mb-2">Exchange Rate (1 USD = ? INR)</label>
              <input
                type="number"
                value={exchangeRate}
                onChange={(e) => setExchangeRate(parseFloat(e.target.value) || 0)}
                className="input text-lg"
                min={0}
                step="0.01"
                placeholder="e.g., 89.62"
              />
              <p className="text-xs text-gray-500 mt-2">
                Enter the current market rate for USD to INR conversion
              </p>
            </div>

            <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4">
              <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">Current Active Rate</h4>
              <div className="text-3xl font-bold text-primary-900 dark:text-accent-500">
                1 USD = â‚¹{currentRate.toFixed(2)}
              </div>
              <p className="text-xs text-gray-500 mt-2">
                This rate is currently being used for all conversions
              </p>
            </div>
          </div>

          <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4">
            <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">Conversion Examples</h4>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <p className="text-gray-500">$100</p>
                <p className="font-semibold">â‚¹{(100 * exchangeRate).toLocaleString('en-IN')}</p>
              </div>
              <div>
                <p className="text-gray-500">$500</p>
                <p className="font-semibold">â‚¹{(500 * exchangeRate).toLocaleString('en-IN')}</p>
              </div>
              <div>
                <p className="text-gray-500">$1,000</p>
                <p className="font-semibold">â‚¹{(1000 * exchangeRate).toLocaleString('en-IN')}</p>
              </div>
              <div>
                <p className="text-gray-500">$10,000</p>
                <p className="font-semibold">â‚¹{(10000 * exchangeRate).toLocaleString('en-IN')}</p>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      <div className="flex justify-end">
        <button
          onClick={handleSave}
          className="btn btn-primary"
          disabled={saving}
        >
          {saving ? 'Saving...' : 'Update Exchange Rate'}
        </button>
      </div>
    </div>
  );
};

const ExpenseNotificationRecipientPanel = () => {
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const response = await adminAPI.getSettings();
        const current = response.data.data?.expense_notification_recipient?.value || '';
        setValue(current);
      } catch (error) {
        console.error('Error fetching expense notification recipient:', error);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const handleSave = async () => {
    try {
      setSaving(true);
      await adminAPI.updateSettings({ expense_notification_recipient: value });
      toast.success('Expense notification recipient saved');
    } catch (error) {
      toast.error('Failed to save recipient');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-4">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <h3 className="text-lg font-semibold">Expense notifications</h3>
      </CardHeader>
      <CardBody className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Finance / admin recipient email</label>
          <input
            type="email"
            className="input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="finance@flaretechnologies.in"
          />
          <p className="mt-1 text-xs text-gray-500">
            Receives a copy when someone uses Save &amp; Send Email on an expense. Leave blank to skip that copy.
          </p>
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={handleSave} disabled={saving} className="btn btn-primary">
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </CardBody>
    </Card>
  );
};

// Who receives the CEO's daily lead summary, sent at about 9:00 AM IST. Only a superadmin can change it.
const LeadSummaryRecipientPanel = () => {
  const { isSuperAdmin } = useAuth();
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    adminAPI.getSettings()
      .then((response) => setValue(response.data.data?.ceo_summary_recipient?.value || ''))
      .catch((err) => console.error('Error fetching the lead summary recipient:', err))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    const email = value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { setError('Enter a valid email address'); return; }
    setError('');
    try {
      setSaving(true);
      await adminAPI.updateSettings({ ceo_summary_recipient: email });
      setValue(email);
      toast.success('Daily lead summary recipient saved');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the recipient');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="flex justify-center py-4"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900"></div></div>;

  return (
    <Card>
      <CardHeader><h3 className="text-lg font-semibold">Daily lead summary</h3></CardHeader>
      <CardBody>
        <form onSubmit={handleSave} noValidate className="space-y-4">
          <div>
            <label htmlFor="ceo-summary-recipient" className="block text-sm font-medium mb-1">Recipient email</label>
            <input
              id="ceo-summary-recipient" type="email" className="input" value={value} disabled={!isSuperAdmin}
              onChange={(e) => { setValue(e.target.value); setError(''); }}
              aria-invalid={error ? true : undefined} aria-describedby={error ? 'ceo-summary-error' : 'ceo-summary-hint'}
              placeholder="ceo@flaretechnologies.in"
            />
            {error
              ? <p id="ceo-summary-error" role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">{error}</p>
              : <p id="ceo-summary-hint" className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                Gets one email every morning at about 9:00 AM IST: overdue and due-today follow-ups, yesterday's stage changes and new leads. Until a recipient is saved here, the summary goes to the default address.
                {!isSuperAdmin && ' Only a superadmin can change this.'}
              </p>}
          </div>
          {isSuperAdmin && <div className="flex justify-end"><button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Saving...' : 'Save'}</button></div>}
        </form>
      </CardBody>
    </Card>
  );
};

const SystemSettingsPanel = () => {
  const [settings, setSettings] = useState({
    companyName: '',
    companyEmail: '',
    companyPhone: '',
    companyAddress: '',
    taxRate: 0,
    currency: 'USD',
    invoicePrefix: 'INV',
    quotePrefix: 'QT',
    paymentTerms: 30
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    try {
      const response = await adminAPI.getSettings();
      if (response.data.data) {
        setSettings(response.data.data);
      }
    } catch (error) {
      console.error('Error fetching settings:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    try {
      await adminAPI.updateSettings(settings);
      toast.success('Settings saved successfully');
    } catch (error) {
      toast.error('Failed to save settings');
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <h3 className="text-lg font-semibold">Company Information</h3>
        </CardHeader>
        <CardBody className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Company Name</label>
              <input
                type="text"
                value={settings.companyName}
                onChange={(e) => setSettings({ ...settings, companyName: e.target.value })}
                className="input"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Email</label>
              <input
                type="email"
                value={settings.companyEmail}
                onChange={(e) => setSettings({ ...settings, companyEmail: e.target.value })}
                className="input"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Phone</label>
              <input
                type="tel"
                value={settings.companyPhone}
                onChange={(e) => setSettings({ ...settings, companyPhone: e.target.value })}
                className="input"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Address</label>
              <input
                type="text"
                value={settings.companyAddress}
                onChange={(e) => setSettings({ ...settings, companyAddress: e.target.value })}
                className="input"
              />
            </div>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <h3 className="text-lg font-semibold">Financial Settings</h3>
        </CardHeader>
        <CardBody className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Currency</label>
              <select
                value={settings.currency}
                onChange={(e) => setSettings({ ...settings, currency: e.target.value })}
                className="input"
              >
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (â‚¬)</option>
                <option value="GBP">GBP (Â£)</option>
                <option value="INR">INR (â‚¹)</option>
              </select>
            </div>
            {BILLING_ENABLED && (<>
            <div>
              <label className="block text-sm font-medium mb-1">Default Tax Rate (%)</label>
              <input
                type="number"
                value={settings.taxRate}
                onChange={(e) => setSettings({ ...settings, taxRate: parseFloat(e.target.value) })}
                className="input"
                min={0}
                max={100}
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Payment Terms (days)</label>
              <input
                type="number"
                value={settings.paymentTerms}
                onChange={(e) => setSettings({ ...settings, paymentTerms: parseInt(e.target.value) })}
                className="input"
              />
            </div>
            </>)}
          </div>
        </CardBody>
      </Card>

      {BILLING_ENABLED && (
      <Card>
        <CardHeader>
          <h3 className="text-lg font-semibold">Document Settings</h3>
        </CardHeader>
        <CardBody className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Invoice Prefix</label>
              <input
                type="text"
                value={settings.invoicePrefix}
                onChange={(e) => setSettings({ ...settings, invoicePrefix: e.target.value })}
                className="input"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Quote Prefix</label>
              <input
                type="text"
                value={settings.quotePrefix}
                onChange={(e) => setSettings({ ...settings, quotePrefix: e.target.value })}
                className="input"
              />
            </div>
          </div>
        </CardBody>
      </Card>
      )}

      <div className="flex justify-end">
        <button onClick={handleSave} className="btn btn-primary">Save Settings</button>
      </div>
    </div>
  );
};

const AuditLogsPanel = () => {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });

  useEffect(() => {
    fetchLogs();
  }, [pagination.page]);

  const fetchLogs = async () => {
    try {
      setLoading(true);
      const response = await adminAPI.getAuditLogs({ page: pagination.page, limit: pagination.limit });
      setLogs(response.data.data);
      setPagination(prev => ({ ...prev, ...response.data.pagination }));
    } catch (error) {
      console.error('Error fetching logs:', error);
    } finally {
      setLoading(false);
    }
  };

  const getActionColor = (action) => {
    if (action.includes('create')) return 'text-green-600';
    if (action.includes('update')) return 'text-blue-600';
    if (action.includes('delete')) return 'text-red-600';
    return 'text-gray-600';
  };

  return (
    <Card>
      <CardHeader>
        <h3 className="text-lg font-semibold">Audit Logs</h3>
      </CardHeader>
      <Table>
        <TableHead>
          <TableRow>
            <TableHeader>Timestamp</TableHeader>
            <TableHeader>User</TableHeader>
            <TableHeader>Action</TableHeader>
            <TableHeader>Resource</TableHeader>
            <TableHeader>IP Address</TableHeader>
          </TableRow>
        </TableHead>
        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell colSpan={5} className="text-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
              </TableCell>
            </TableRow>
          ) : logs.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="text-center py-8 text-gray-500">No logs found</TableCell>
            </TableRow>
          ) : (
            logs.map((log) => (
              <TableRow key={log._id}>
                <TableCell className="text-sm">
                  {formatDate(log.createdAt, 'MMM d, yyyy HH:mm:ss')}
                </TableCell>
                <TableCell>
                  {log.user?.firstName} {log.user?.lastName}
                </TableCell>
                <TableCell className={`font-medium ${getActionColor(log.action)}`}>
                  {log.action}
                </TableCell>
                <TableCell>
                  <span className="text-sm">
                    {log.resourceType} {log.resourceId && `(${log.resourceId.slice(-6)})`}
                  </span>
                </TableCell>
                <TableCell className="text-sm text-gray-500">{log.ipAddress}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      {pagination.totalPages > 1 && (
        <Pagination
          currentPage={pagination.page}
          totalPages={pagination.totalPages}
          totalItems={pagination.total}
          itemsPerPage={pagination.limit}
          onPageChange={(page) => setPagination(prev => ({ ...prev, page }))}
        />
      )}
    </Card>
  );
};

export default Settings;
