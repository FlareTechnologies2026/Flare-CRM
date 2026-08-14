import React, { useState, useEffect } from 'react';
import { Tab } from '@headlessui/react';
import { PencilIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import { StatusBadge } from '../components/common/Badge';
import Modal from '../components/common/Modal';
import { adminAPI, serviceAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

const Settings = () => {
  const [activeTab, setActiveTab] = useState(0);
  const tabs = ['Services', 'Email Templates', 'Currency', 'System Settings', 'Audit Logs', 'Users'];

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
          <Tab.Panel><SystemSettingsPanel /></Tab.Panel>
          <Tab.Panel><AuditLogsPanel /></Tab.Panel>
          <Tab.Panel><UsersPanel /></Tab.Panel>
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
    type: 'quote_sent'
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
      setFormData({ name: '', subject: '', body: '', type: 'quote_sent' });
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
              <option value="quote_sent">Quote Sent</option>
              <option value="invoice_sent">Invoice Sent</option>
              <option value="payment_received">Payment Received</option>
              <option value="payment_reminder">Payment Reminder</option>
              <option value="welcome">Welcome</option>
              <option value="project_update">Project Update</option>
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
              Available variables: {'{{clientName}}'}, {'{{companyName}}'}, {'{{amount}}'}, {'{{dueDate}}'}, {'{{projectName}}'}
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
                1 USD = ₹{currentRate.toFixed(2)}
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
                <p className="font-semibold">₹{(100 * exchangeRate).toLocaleString('en-IN')}</p>
              </div>
              <div>
                <p className="text-gray-500">$500</p>
                <p className="font-semibold">₹{(500 * exchangeRate).toLocaleString('en-IN')}</p>
              </div>
              <div>
                <p className="text-gray-500">$1,000</p>
                <p className="font-semibold">₹{(1000 * exchangeRate).toLocaleString('en-IN')}</p>
              </div>
              <div>
                <p className="text-gray-500">$10,000</p>
                <p className="font-semibold">₹{(10000 * exchangeRate).toLocaleString('en-IN')}</p>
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
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
                <option value="INR">INR (₹)</option>
              </select>
            </div>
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
          </div>
        </CardBody>
      </Card>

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

const AVAILABLE_PERMISSIONS = [
  { group: 'Leads', perms: ['leads.view', 'leads.create', 'leads.edit', 'leads.delete'] },
  { group: 'Clients', perms: ['clients.view', 'clients.create', 'clients.edit', 'clients.delete'] },
  { group: 'Projects', perms: ['projects.view', 'projects.create', 'projects.edit', 'projects.delete'] },
  { group: 'Quotes', perms: ['quotes.view', 'quotes.create', 'quotes.edit', 'quotes.delete'] },
  { group: 'Invoices', perms: ['invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete'] },
  { group: 'Expenses', perms: ['expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete'] },
  { group: 'Reports', perms: ['reports.view', 'reports.export'] },
  { group: 'Team', perms: ['team.view', 'team.manage'] },
  { group: 'Settings', perms: ['settings.view', 'settings.manage'] },
  { group: 'Users', perms: ['users.view', 'users.create', 'users.edit', 'users.delete'] }
];

const ROLES = [
  { value: 'superadmin', label: 'Super Admin', description: 'Full access — can delete and manage users' },
  { value: 'admin', label: 'Admin', description: 'Full CRUD on every module except User Management and Settings' },
  { value: 'fte', label: 'Full Time (FTE)', description: 'Leads, clients, projects, and expenses' },
  { value: 'intern', label: 'Intern', description: 'Leads, clients, and projects' }
];

const UsersPanel = () => {
  const { user: currentUser, isSuperAdmin } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    firstName: '', lastName: '', email: '', password: '',
    role: 'fte', phone: '', department: '', permissions: []
  });

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    try {
      const response = await adminAPI.getUsers({ limit: 100 });
      setUsers(response.data.data);
    } catch (error) {
      console.error('Error fetching users:', error);
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setFormData({
      firstName: '', lastName: '', email: '', password: '',
      role: 'fte', phone: '', department: '', permissions: []
    });
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await userAPI.create(formData);
      toast.success('User created successfully');
      setShowCreateModal(false);
      resetForm();
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to create user');
    } finally {
      setSaving(false);
    }
  };

  const handleEditUser = (user) => {
    setEditingUser(user);
    setFormData({
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      password: '',
      role: user.role,
      phone: user.phone || '',
      department: user.department || '',
      permissions: user.permissions || []
    });
    setShowEditModal(true);
  };

  const handleUpdateUser = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { ...formData };
      if (!payload.password) delete payload.password;
      await userAPI.update(editingUser._id, payload);
      if (payload.role !== editingUser.role) {
        await adminAPI.updateUserRole(editingUser._id, { role: payload.role });
      }
      toast.success('User updated successfully');
      setShowEditModal(false);
      setEditingUser(null);
      resetForm();
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update user');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPermissions = async () => {
    setSaving(true);
    try {
      const res = await adminAPI.resetPermissions(editingUser._id);
      setFormData(prev => ({ ...prev, permissions: res.data.data.permissions }));
      toast.success('Permissions reset to Access Level defaults');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to reset permissions');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async (userId, isActive) => {
    try {
      await adminAPI.updateUserStatus(userId, { isActive: !isActive });
      toast.success(`User ${!isActive ? 'activated' : 'deactivated'}`);
      fetchUsers();
    } catch (error) {
      toast.error('Failed to update user status');
    }
  };

  const handleDeleteUser = async (userId) => {
    if (!window.confirm('Are you sure you want to delete this user?')) return;
    try {
      await userAPI.delete(userId);
      toast.success('User deleted');
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete user');
    }
  };

  const togglePermission = (perm) => {
    setFormData(prev => ({
      ...prev,
      permissions: prev.permissions.includes(perm)
        ? prev.permissions.filter(p => p !== perm)
        : [...prev.permissions, perm]
    }));
  };

  const toggleGroupPermissions = (perms) => {
    const allSelected = perms.every(p => formData.permissions.includes(p));
    setFormData(prev => ({
      ...prev,
      permissions: allSelected
        ? prev.permissions.filter(p => !perms.includes(p))
        : [...new Set([...prev.permissions, ...perms])]
    }));
  };

  const UserFormFields = ({ isEdit }) => (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">First Name *</label>
          <input type="text" value={formData.firstName} onChange={(e) => setFormData(prev => ({ ...prev, firstName: e.target.value }))} className="input" required />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Last Name *</label>
          <input type="text" value={formData.lastName} onChange={(e) => setFormData(prev => ({ ...prev, lastName: e.target.value }))} className="input" required />
        </div>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Email *</label>
        <input type="email" value={formData.email} onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))} className="input" required />
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Password {isEdit ? '(leave blank to keep current)' : '*'}
        </label>
        <input type="password" value={formData.password} onChange={(e) => setFormData(prev => ({ ...prev, password: e.target.value }))} className="input" required={!isEdit} minLength={6} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Phone</label>
          <input type="text" value={formData.phone} onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))} className="input" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Role</label>
          <input type="text" value={formData.department} onChange={(e) => setFormData(prev => ({ ...prev, department: e.target.value }))} className="input" />
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Access Level *</label>
        <div className="grid grid-cols-1 gap-2">
          {ROLES.filter(r => isSuperAdmin || r.value !== 'superadmin').map(role => (
            <label key={role.value} className={`flex items-center p-3 rounded-lg border cursor-pointer transition-colors ${
              formData.role === role.value
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                : 'border-gray-200 dark:border-gray-700 hover:border-gray-300'
            }`}>
              <input
                type="radio"
                name="role"
                value={role.value}
                checked={formData.role === role.value}
                onChange={(e) => setFormData(prev => ({ ...prev, role: e.target.value }))}
                className="mr-3"
              />
              <div>
                <p className="text-sm font-medium text-gray-900 dark:text-white">{role.label}</p>
                <p className="text-xs text-gray-500">{role.description}</p>
              </div>
            </label>
          ))}
        </div>
      </div>

      {formData.role !== 'superadmin' && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Permissions</label>
            {isEdit && (
              <button type="button" onClick={handleResetPermissions} className="text-xs text-emerald-600 hover:text-emerald-800 font-medium">
                Reset to Defaults
              </button>
            )}
          </div>
          <div className="space-y-3 max-h-60 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-lg p-3">
            {AVAILABLE_PERMISSIONS.map(group => (
              <div key={group.group}>
                <label className="flex items-center mb-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={group.perms.every(p => formData.permissions.includes(p))}
                    onChange={() => toggleGroupPermissions(group.perms)}
                    className="mr-2 rounded"
                  />
                  <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">{group.group}</span>
                </label>
                <div className="ml-6 flex flex-wrap gap-2">
                  {group.perms.map(perm => {
                    const action = perm.split('.')[1];
                    return (
                      <label key={perm} className={`inline-flex items-center px-2 py-1 rounded text-xs cursor-pointer transition-colors ${
                        formData.permissions.includes(perm)
                          ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300'
                          : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                      }`}>
                        <input
                          type="checkbox"
                          checked={formData.permissions.includes(perm)}
                          onChange={() => togglePermission(perm)}
                          className="mr-1 rounded"
                        />
                        {action}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex justify-between items-center">
          <h3 className="text-lg font-semibold">User Management</h3>
          {isSuperAdmin && (
            <button onClick={() => { resetForm(); setShowCreateModal(true); }} className="btn btn-primary text-sm">
              + Create User
            </button>
          )}
        </CardHeader>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader>User</TableHeader>
              <TableHeader>Email</TableHeader>
              <TableHeader>Role</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Last Login</TableHeader>
              {isSuperAdmin && <TableHeader>Actions</TableHeader>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
                </TableCell>
              </TableRow>
            ) : (
              users.map((u) => (
                <TableRow key={u._id}>
                  <TableCell>
                    <div className="flex items-center">
                      <div className="h-8 w-8 rounded-full bg-primary-100 dark:bg-primary-800 flex items-center justify-center mr-3">
                        <span className="text-xs font-medium text-primary-900 dark:text-white">
                          {u.firstName?.[0]}{u.lastName?.[0]}
                        </span>
                      </div>
                      <div>
                        <span className="font-medium">{u.firstName} {u.lastName}</span>
                        {u.role === 'superadmin' && (
                          <span className="ml-2 px-1.5 py-0.5 text-xs bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300 rounded">SA</span>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>{u.email}</TableCell>
                  <TableCell>
                    <span className={`capitalize px-2 py-1 rounded text-xs font-medium ${
                      u.role === 'superadmin' ? 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300' :
                      u.role === 'admin' ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300' :
                      'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'
                    }`}>
                      {u.role?.replace('_', ' ')}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className={`px-2 py-1 rounded text-xs font-medium ${
                      u.isActive ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300' : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300'
                    }`}>
                      {u.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm text-gray-500">
                    {formatDate(u.lastLogin, 'MMM d, yyyy', 'Never')}
                  </TableCell>
                  {isSuperAdmin && (
                    <TableCell>
                      {u._id !== currentUser._id && (
                        <div className="flex gap-2">
                          <button onClick={() => handleEditUser(u)} className="text-sm text-blue-600 hover:text-blue-800">
                            Edit
                          </button>
                          <button
                            onClick={() => handleStatusToggle(u._id, u.isActive)}
                            className={`text-sm ${u.isActive ? 'text-yellow-600 hover:text-yellow-800' : 'text-green-600 hover:text-green-800'}`}
                          >
                            {u.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                          <button onClick={() => handleDeleteUser(u._id)} className="text-sm text-red-600 hover:text-red-800">
                            Delete
                          </button>
                        </div>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      {/* Create User Modal */}
      <Modal isOpen={showCreateModal} onClose={() => setShowCreateModal(false)} title="Create New User">
        <form onSubmit={handleCreateUser}>
          <UserFormFields isEdit={false} />
          <div className="flex justify-end gap-3 pt-6 mt-6 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={() => setShowCreateModal(false)} className="btn btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn btn-primary">
              {saving ? 'Creating...' : 'Create User'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit User Modal */}
      <Modal isOpen={showEditModal} onClose={() => { setShowEditModal(false); setEditingUser(null); }} title={`Edit User — ${editingUser?.firstName} ${editingUser?.lastName}`}>
        <form onSubmit={handleUpdateUser}>
          <UserFormFields isEdit={true} />
          <div className="flex justify-end gap-3 pt-6 mt-6 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={() => { setShowEditModal(false); setEditingUser(null); }} className="btn btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn btn-primary">
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default Settings;
