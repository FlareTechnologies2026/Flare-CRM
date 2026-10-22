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
  addDocumentation,
  downloadDocumentationFile,
  updateDocumentation,
  deleteDocumentation,
  addContact,
  updateContact,
  deleteContact,
  addCommunication,
  addContract,
  updateContract,
  addSubscription,
  deleteClient,
  getClientStats,
  getCredentialFolders,
  createCredentialFolder,
  getCredentialFolder,
  updateCredentialFolder,
  deleteCredentialFolder,
  addCredential,
  updateCredential,
  deleteCredential
} = require('../controllers/clientController');

router.use(protect);

router.route('/')
  .get(checkPermission('clients.view'), getClients)
  .post(checkPermission('clients.create'), validate(schemas.createClient), createClient);

router.get('/stats', checkPermission('clients.view'), getClientStats);

router.get('/:id/budget-summary', checkPermission('clients.view'), getBudgetSummary);

// Credential folders
router.get('/:id/credential-folders', checkPermission('credentials.view'), getCredentialFolders);
router.post('/:id/credential-folders', checkPermission('credentials.create'), validate(schemas.createCredentialFolder), createCredentialFolder);
router.get('/:id/credential-folders/:folderId', checkPermission('credentials.view'), getCredentialFolder);
router.put('/:id/credential-folders/:folderId', checkPermission('credentials.edit'), validate(schemas.updateCredentialFolder), updateCredentialFolder);
router.delete('/:id/credential-folders/:folderId', checkPermission('credentials.delete'), deleteCredentialFolder);
router.post('/:id/credential-folders/:folderId/credentials', checkPermission('credentials.create'), validate(schemas.addCredential), addCredential);
router.put('/:id/credential-folders/:folderId/credentials/:credentialId', checkPermission('credentials.edit'), validate(schemas.updateCredential), updateCredential);
router.delete('/:id/credential-folders/:folderId/credentials/:credentialId', checkPermission('credentials.delete'), deleteCredential);

router.route('/:id')
  .get(checkPermission('clients.view'), getClient)
  .put(checkPermission('clients.edit'), validate(schemas.updateClient), updateClient)
  .delete(checkPermission('clients.delete'), deleteClient);

// Contacts
router.post('/:id/contacts', checkPermission('clients.edit'), validate(schemas.clientContact), addContact);
router.put('/:id/contacts/:contactId', checkPermission('clients.edit'), validate(schemas.clientContactUpdate), updateContact);
router.delete('/:id/contacts/:contactId', checkPermission('clients.edit'), deleteContact);

// Documentation (reference links)
router.post('/:id/documentation', checkPermission('clients.edit'), validate(schemas.createClientDocumentation), addDocumentation);
router.get('/:id/documentation/:docId/file', checkPermission('clients.view'), downloadDocumentationFile);
router.put('/:id/documentation/:docId', checkPermission('clients.edit'), validate(schemas.updateClientDocumentation), updateDocumentation);
router.delete('/:id/documentation/:docId', checkPermission('clients.edit'), deleteDocumentation);

// Communications
router.post('/:id/communications', checkPermission('clients.edit'), validate(schemas.clientCommunication), addCommunication);

// Contracts
router.post('/:id/contracts', checkPermission('clients.edit'), validate(schemas.clientContract), addContract);
router.put('/:id/contracts/:contractId', checkPermission('clients.edit'), validate(schemas.clientContractUpdate), updateContract);

// Subscriptions
router.post('/:id/subscriptions', checkPermission('clients.edit'), validate(schemas.clientSubscription), addSubscription);

module.exports = router;
