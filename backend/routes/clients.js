const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getClients,
  getClient,
  createClient,
  updateClient,
  getBudgetSummary,
  addContact,
  updateContact,
  deleteContact,
  addCommunication,
  addContract,
  updateContract,
  addSubscription,
  deleteClient,
  getClientStats
} = require('../controllers/clientController');

router.use(protect);

router.route('/')
  .get(checkPermission('clients.view'), getClients)
  .post(checkPermission('clients.create'), validate(schemas.createClient), createClient);

router.get('/stats', checkPermission('clients.view'), getClientStats);

router.get('/:id/budget-summary', checkPermission('clients.view'), getBudgetSummary);

router.route('/:id')
  .get(checkPermission('clients.view'), getClient)
  .put(checkPermission('clients.edit'), validate(schemas.updateClient), updateClient)
  .delete(checkPermission('clients.delete'), deleteClient);

// Contacts
router.post('/:id/contacts', checkPermission('clients.edit'), addContact);
router.put('/:id/contacts/:contactId', checkPermission('clients.edit'), updateContact);
router.delete('/:id/contacts/:contactId', checkPermission('clients.delete'), deleteContact);

// Communications
router.post('/:id/communications', checkPermission('clients.edit'), addCommunication);

// Contracts
router.post('/:id/contracts', checkPermission('clients.edit'), addContract);
router.put('/:id/contracts/:contractId', checkPermission('clients.edit'), updateContract);

// Subscriptions
router.post('/:id/subscriptions', checkPermission('clients.edit'), addSubscription);

module.exports = router;
