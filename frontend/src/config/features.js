// Quotes and Invoices ("billing") are DISCONNECTED: their pages and API client code stay in the project, but no
// navigation, route, dashboard figure or setting refers to them. To bring them back build the frontend with
// VITE_ENABLE_BILLING=true (and run the backend with ENABLE_BILLING=true).
export const BILLING_ENABLED = String(import.meta.env.VITE_ENABLE_BILLING || '').toLowerCase() === 'true';
