import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, MagnifyingGlassIcon, TrashIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import { StatusBadge } from '../components/common/Badge';
import { quoteAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

const Quotes = () => {
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const { isSuperAdmin } = useAuth();
  const [quotes, setQuotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');

  useEffect(() => {
    fetchQuotes();
  }, [pagination.page]);

  const fetchQuotes = async () => {
    try {
      setLoading(true);
      const params = { page: pagination.page, limit: pagination.limit, search };
      const response = await quoteAPI.getAll(params);
      setQuotes(response.data.data);
      setPagination(prev => ({ ...prev, ...response.data.pagination }));
    } catch (error) {
      console.error('Error fetching quotes:', error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Quotes</h1>
          <p className="text-gray-500 dark:text-gray-400">Manage quotations and proposals</p>
        </div>
        <button onClick={() => navigate('/quotes/new')} className="btn btn-primary mt-4 sm:mt-0">
          <PlusIcon className="h-5 w-5 mr-2" />
          New Quote
        </button>
      </div>

      <Card>
        <CardBody>
          <div className="relative max-w-md">
            <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && fetchQuotes()}
              placeholder="Search quotes..."
              className="input pl-10"
            />
          </div>
        </CardBody>
      </Card>

      <Card>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader>Quote #</TableHeader>
              <TableHeader>Title</TableHeader>
              <TableHeader>Client</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Amount</TableHeader>
              <TableHeader>Valid Until</TableHeader>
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
            ) : quotes.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-8 text-gray-500">No quotes found</TableCell>
              </TableRow>
            ) : (
              quotes.map((quote) => (
                <TableRow key={quote._id} onClick={() => navigate(`/quotes/${quote._id}`)}>
                  <TableCell className="font-medium">{quote.quoteNumber}</TableCell>
                  <TableCell>{quote.title}</TableCell>
                  <TableCell>{quote.client?.companyName || quote.lead?.company}</TableCell>
                  <TableCell><StatusBadge status={quote.status} /></TableCell>
                  <TableCell className="font-medium">{formatCurrency(quote.totalAmount)}</TableCell>
                  <TableCell>{formatDate(quote.validUntil, 'MMM d, yyyy')}</TableCell>
                  {isSuperAdmin && (
                    <TableCell>
                      <button
                        onClick={(e) => { e.stopPropagation(); if (window.confirm(`Delete "${quote.quoteNumber}"?`)) { quoteAPI.delete(quote._id).then(() => { toast.success('Quote deleted'); fetchQuotes(); }).catch(() => toast.error('Failed to delete')); } }}
                        className="p-2 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                        title="Delete quote"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </TableCell>
                  )}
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
    </div>
  );
};

export default Quotes;
