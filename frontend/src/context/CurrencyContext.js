import React, { createContext, useContext, useState, useEffect } from 'react';
import { adminAPI } from '../services/api';

const CurrencyContext = createContext();

// Default exchange rate: 1 USD = 89.62 INR (fallback if API fails)
const DEFAULT_EXCHANGE_RATE = 89.62;

export const useCurrency = () => {
  const context = useContext(CurrencyContext);
  if (!context) {
    throw new Error('useCurrency must be used within a CurrencyProvider');
  }
  return context;
};

export const CurrencyProvider = ({ children }) => {
  const [currency, setCurrency] = useState('INR'); // 'INR' or 'USD'
  const [exchangeRate, setExchangeRate] = useState(DEFAULT_EXCHANGE_RATE);
  const [loading, setLoading] = useState(true);
  // Base currency of the data stored in database is USD
  const baseCurrency = 'USD';

  // Fetch exchange rate from settings on mount
  useEffect(() => {
    const fetchExchangeRate = async () => {
      try {
        const response = await adminAPI.getPublicSettings();
        const settings = response.data.data || {};
        // Public endpoint returns the raw value (not wrapped). Defensively
        // unwrap in case legacy data stored a {value, category} object.
        let raw = settings.exchangeRate;
        while (raw && typeof raw === 'object') raw = raw.value;
        const parsed = parseFloat(raw);
        if (!Number.isNaN(parsed) && parsed > 0) {
          setExchangeRate(parsed);
        }
      } catch (error) {
        console.error('Failed to fetch exchange rate, using default:', error);
      } finally {
        setLoading(false);
      }
    };
    fetchExchangeRate();
  }, []);

  // Convert value based on selected currency
  const convertValue = (value) => {
    const numValue = value || 0;
    if (baseCurrency === 'USD' && currency === 'INR') {
      // Convert USD to INR
      return numValue * exchangeRate;
    } else if (baseCurrency === 'INR' && currency === 'USD') {
      // Convert INR to USD
      return numValue / exchangeRate;
    }
    return numValue;
  };

  // Currency formatting helper with conversion
  const formatCurrency = (value) => {
    const convertedValue = convertValue(value);
    if (currency === 'INR') {
      return '₹' + Math.round(convertedValue).toLocaleString('en-IN');
    }
    return '$' + convertedValue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  };

  // Get currency symbol
  const getCurrencySymbol = () => {
    return currency === 'INR' ? '₹' : '$';
  };

  // Format number based on locale (without conversion)
  const formatNumber = (value) => {
    if (currency === 'INR') {
      return (value || 0).toLocaleString('en-IN');
    }
    return (value || 0).toLocaleString('en-US');
  };

  // Function to refresh exchange rate from settings
  const refreshExchangeRate = async () => {
    try {
      const response = await adminAPI.getPublicSettings();
      const settings = response.data.data || {};
      let raw = settings.exchangeRate;
      while (raw && typeof raw === 'object') raw = raw.value;
      const parsed = parseFloat(raw);
      if (!Number.isNaN(parsed) && parsed > 0) {
        setExchangeRate(parsed);
      }
    } catch (error) {
      console.error('Failed to refresh exchange rate:', error);
    }
  };

  return (
    <CurrencyContext.Provider value={{
      currency,
      setCurrency,
      formatCurrency,
      getCurrencySymbol,
      formatNumber,
      convertValue,
      exchangeRate,
      loading,
      refreshExchangeRate
    }}>
      {children}
    </CurrencyContext.Provider>
  );
};

export default CurrencyContext;
