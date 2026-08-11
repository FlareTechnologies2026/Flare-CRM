const express = require('express');
const router = express.Router();
const { protect, authorize, superadminOnly } = require('../middleware/auth');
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
  .get(getClients)
  .post(validate(schemas.createClient), createClient);

router.get('/stats', getClientStats);

router.get('/:id/budget-summary', getBudgetSummary);

router.route('/:id')
  .get(getClient)
  .put(validate(schemas.updateClient), updateClient)
  .delete(superadminOnly, deleteClient);

// Contacts
router.post('/:id/contacts', addContact);
router.put('/:id/contacts/:contactId', updateContact);
router.delete('/:id/contacts/:contactId', deleteContact);

// Communications
router.post('/:id/communications', addCommunication);

// Contracts
router.post('/:id/contracts', addContract);
router.put('/:id/contracts/:contractId', updateContract);

// Subscriptions
router.post('/:id/subscriptions', addSubscription);

module.exports = router;
