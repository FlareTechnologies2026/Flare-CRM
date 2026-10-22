// LOCAL DEVELOPMENT ONLY. Wipes 14 collections and fills them with demo data.
// It refuses to run unless the database is on localhost; see utils/safeScript.js. Never run it against shared or real data.
//   $env:MONGODB_URI='mongodb://localhost:27017/flare-crm-dev'; $env:ALLOW_DESTRUCTIVE_SCRIPTS='true'
//   npm run seed:local -- --confirm-destructive            dry run: prints the target, connects to nothing
//   npm run seed:local -- --confirm-destructive --apply    wipes and seeds
const mongoose = require('mongoose');
const crypto = require('crypto');
const { assertSafeToRun } = require('../utils/safeScript');

const User = require('../models/User');
const Service = require('../models/Service');
const Lead = require('../models/Lead');
const Client = require('../models/Client');
const Board = require('../models/Board');
const BoardList = require('../models/BoardList');
const Card = require('../models/Card');
const CardComment = require('../models/CardComment');
const CardActivity = require('../models/CardActivity');
const CardCompletion = require('../models/CardCompletion');
const Quote = require('../models/Quote');
const Invoice = require('../models/Invoice');
const Settings = require('../models/Settings');
const EmailTemplate = require('../models/EmailTemplate');

const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('MongoDB Connected');
  } catch (error) {
    console.error('Database connection failed:', error.message);
    process.exit(1);
  }
};

// Random demo passwords, generated per run and printed once at the end
const passwords = {};
const pass = (key) => { passwords[key] = crypto.randomBytes(9).toString('base64url'); return passwords[key]; };

// Seed Data
const users = [
  {
    firstName: 'Super',
    lastName: 'Admin',
    email: 'admin@example.test',
    password: pass('admin'),
    role: 'superadmin',
    phone: '+1-555-0100',
    skills: ['Leadership', 'Strategy', 'Business Development'],
    availability: 'available',
    hourlyRate: 150,
    isActive: true
  },
  {
    firstName: 'Sarah',
    lastName: 'Johnson',
    email: 'sarah.johnson@example.test',
    password: pass('sales'),
    role: 'fte',
    phone: '+1-555-0101',
    skills: ['Negotiation', 'CRM', 'Lead Generation', 'Presentations'],
    availability: 'available',
    hourlyRate: 75,
    isActive: true
  },
  {
    firstName: 'Michael',
    lastName: 'Chen',
    email: 'michael.chen@example.test',
    password: pass('pm'),
    role: 'fte',
    phone: '+1-555-0102',
    skills: ['Agile', 'Scrum', 'Project Planning', 'Risk Management'],
    availability: 'available',
    hourlyRate: 100,
    isActive: true
  },
  {
    firstName: 'Emily',
    lastName: 'Rodriguez',
    email: 'emily.rodriguez@example.test',
    password: pass('dev'),
    role: 'fte',
    phone: '+1-555-0103',
    skills: ['React', 'Node.js', 'TypeScript', 'MongoDB', 'AWS'],
    availability: 'available',
    hourlyRate: 85,
    isActive: true
  },
  {
    firstName: 'David',
    lastName: 'Kim',
    email: 'david.kim@example.test',
    password: pass('david'),
    role: 'fte',
    phone: '+1-555-0104',
    skills: ['Java', 'Spring Boot', 'Microservices', 'Docker', 'Kubernetes'],
    availability: 'partially_available',
    hourlyRate: 90,
    isActive: true
  },
  {
    firstName: 'Lisa',
    lastName: 'Wang',
    email: 'lisa.wang@example.test',
    password: pass('lisa'),
    role: 'fte',
    phone: '+1-555-0105',
    skills: ['Selenium', 'Jest', 'Cypress', 'API Testing', 'Performance Testing'],
    availability: 'available',
    hourlyRate: 70,
    isActive: true
  }
];

const services = [
  {
    name: 'Development',
    code: 'DEV',
    description: 'Full-stack custom software development services including web, mobile, and enterprise applications.',
    basePrice: 150,
    priceUnit: 'hour',
    category: 'Development',
    icon: 'code',
    color: '#0a1f3f',
    isActive: true
  },
  {
    name: 'Testing',
    code: 'QA',
    description: 'Comprehensive quality assurance and testing services including manual, automated, and performance testing.',
    basePrice: 100,
    priceUnit: 'hour',
    category: 'Quality Assurance',
    icon: 'check-circle',
    color: '#28a745',
    isActive: true
  },
  {
    name: 'Outsourcing',
    code: 'OUT',
    description: 'Dedicated team and staff augmentation services for long-term project engagements.',
    basePrice: 5000,
    priceUnit: 'month',
    category: 'Outsourcing',
    icon: 'users',
    color: '#edbc5c',
    isActive: true
  },
  {
    name: 'Application Modernization',
    code: 'MOD',
    description: 'Legacy system modernization, cloud migration, and technology upgrade services.',
    basePrice: 175,
    priceUnit: 'hour',
    category: 'Modernization',
    icon: 'refresh',
    color: '#6f42c1',
    isActive: true
  },
  {
    name: 'Integration',
    code: 'INT',
    description: 'API development, system integration, and middleware solutions for seamless connectivity.',
    basePrice: 160,
    priceUnit: 'hour',
    category: 'Integration',
    icon: 'link',
    color: '#17a2b8',
    isActive: true
  },
  {
    name: 'Data Lifecycle Management',
    code: 'DLM',
    description: 'End-to-end data management including ETL, data warehousing, analytics, and governance.',
    basePrice: 180,
    priceUnit: 'hour',
    category: 'Data Management',
    icon: 'database',
    color: '#dc3545',
    isActive: true
  }
];

const seedDatabase = async () => {
  try {
    await connectDB();

    // Clear existing data
    console.log('Clearing existing data...');
    await Promise.all([
      User.deleteMany({}),
      Service.deleteMany({}),
      Lead.deleteMany({}),
      Client.deleteMany({}),
      Board.deleteMany({}),
      BoardList.deleteMany({}),
      Card.deleteMany({}),
      CardComment.deleteMany({}),
      CardActivity.deleteMany({}),
      CardCompletion.deleteMany({}),
      Quote.deleteMany({}),
      Invoice.deleteMany({}),
      Settings.deleteMany({}),
      EmailTemplate.deleteMany({})
    ]);

    // Seed users
    console.log('Seeding users...');
    const createdUsers = await User.create(users);
    const adminUser = createdUsers[0];
    const salesUser = createdUsers[1];
    const pmUser = createdUsers[2];
    const devUsers = createdUsers.slice(3);

    // Seed services
    console.log('Seeding services...');
    const createdServices = await Service.create(services);

    // Seed leads
    console.log('Seeding leads...');
    const leads = [
      {
        firstName: 'John',
        lastName: 'Smith',
        email: 'john.smith@techcorp.com',
        phone: '+1-555-1001',
        jobTitle: 'CTO',
        company: 'TechCorp Industries',
        companySize: '201-500',
        industry: 'Technology',
        website: 'https://techcorp.com',
        source: 'website',
        stage: 'contacted',
        score: 75,
        servicesInterested: [createdServices[0]._id, createdServices[3]._id],
        estimatedBudget: { min: 50000, max: 100000, currency: 'USD' },
        expectedTimeline: '1_3_months',
        assignedTo: salesUser._id,
        priority: 'high',
        requirements: 'Looking to modernize legacy ERP system and develop new customer portal.',
        tags: ['enterprise', 'modernization']
      },
      {
        firstName: 'Amanda',
        lastName: 'Foster',
        email: 'amanda.foster@healthcare.io',
        phone: '+1-555-1002',
        jobTitle: 'VP of Engineering',
        company: 'HealthCare.io',
        companySize: '51-200',
        industry: 'Healthcare',
        website: 'https://healthcare.io',
        source: 'referral',
        stage: 'proposal_sent',
        score: 85,
        servicesInterested: [createdServices[0]._id, createdServices[1]._id],
        estimatedBudget: { min: 100000, max: 200000, currency: 'USD' },
        expectedTimeline: 'immediate',
        assignedTo: salesUser._id,
        priority: 'urgent',
        requirements: 'Need HIPAA-compliant patient portal with mobile app.',
        tags: ['healthcare', 'compliance', 'mobile']
      },
      {
        firstName: 'Robert',
        lastName: 'Williams',
        email: 'robert.w@finserv.com',
        phone: '+1-555-1003',
        jobTitle: 'Director of IT',
        company: 'FinServ Solutions',
        companySize: '501-1000',
        industry: 'Financial Services',
        website: 'https://finserv.com',
        source: 'linkedin',
        stage: 'new',
        score: 55,
        servicesInterested: [createdServices[4]._id, createdServices[5]._id],
        estimatedBudget: { min: 75000, max: 150000, currency: 'USD' },
        expectedTimeline: '3_6_months',
        priority: 'medium',
        requirements: 'Looking for data integration and analytics platform.',
        tags: ['finance', 'data', 'analytics']
      },
      {
        firstName: 'Maria',
        lastName: 'Garcia',
        email: 'maria.garcia@retail365.com',
        phone: '+1-555-1004',
        jobTitle: 'CEO',
        company: 'Retail365',
        companySize: '11-50',
        industry: 'Retail',
        website: 'https://retail365.com',
        source: 'conference',
        stage: 'negotiation',
        score: 80,
        servicesInterested: [createdServices[0]._id, createdServices[2]._id],
        estimatedBudget: { min: 30000, max: 60000, currency: 'USD' },
        expectedTimeline: '1_month',
        assignedTo: salesUser._id,
        priority: 'high',
        requirements: 'E-commerce platform upgrade and ongoing development support.',
        tags: ['retail', 'ecommerce', 'outsourcing']
      }
    ];
    const createdLeads = await Lead.create(leads);

    // Seed clients
    console.log('Seeding clients...');
    const clients = [
      {
        companyName: 'GlobalTech Enterprises',
        displayName: 'GlobalTech',
        industry: 'Technology',
        companySize: '1000+',
        website: 'https://globaltech.com',
        address: {
          street: '100 Tech Boulevard',
          city: 'San Francisco',
          state: 'CA',
          country: 'USA',
          zipCode: '94105'
        },
        contacts: [
          {
            firstName: 'Jennifer',
            lastName: 'Adams',
            email: 'jennifer.adams@globaltech.com',
            phone: '+1-555-2001',
            jobTitle: 'Director of Technology',
            isPrimary: true,
            department: 'IT'
          },
          {
            firstName: 'Mark',
            lastName: 'Thompson',
            email: 'mark.thompson@globaltech.com',
            phone: '+1-555-2002',
            jobTitle: 'Project Manager',
            department: 'IT'
          }
        ],
        accountManager: salesUser._id,
        status: 'active',
        tier: 'enterprise',
        paymentTerms: 30,
        totalRevenue: 450000,
        tags: ['enterprise', 'tech', 'long-term']
      },
      {
        companyName: 'MedTech Solutions',
        displayName: 'MedTech',
        industry: 'Healthcare',
        companySize: '201-500',
        website: 'https://medtech.com',
        address: {
          street: '250 Health Center Drive',
          city: 'Boston',
          state: 'MA',
          country: 'USA',
          zipCode: '02108'
        },
        contacts: [
          {
            firstName: 'Dr. Sarah',
            lastName: 'Mitchell',
            email: 'sarah.mitchell@medtech.com',
            phone: '+1-555-2003',
            jobTitle: 'Chief Medical Officer',
            isPrimary: true,
            department: 'Medical'
          }
        ],
        accountManager: salesUser._id,
        status: 'active',
        tier: 'premium',
        paymentTerms: 45,
        totalRevenue: 180000,
        tags: ['healthcare', 'premium']
      }
    ];
    const createdClients = await Client.create(clients);

    // Seed boards, lists and cards
    console.log('Seeding boards...');
    const day = 24 * 60 * 60 * 1000;
    const boardSpecs = [
      {
        name: 'GlobalTech ERP Modernization',
        description: 'Complete modernization of legacy ERP system to cloud-native architecture.',
        client: createdClients[0]._id,
        color: 'blue',
        members: [pmUser, devUsers[0], devUsers[1]],
        labels: [{ name: 'Backend', color: 'blue' }, { name: 'Blocked', color: 'red' }, { name: 'Design', color: 'purple' }],
        cards: [
          { list: 0, title: 'Map legacy modules', assignees: [0], labels: [0], checklist: ['Inventory', 'Orders', 'Billing'] },
          { list: 0, title: 'Set up CI pipeline', assignees: [1], due: 9 },
          { list: 1, title: 'Design target architecture', assignees: [0, 1], due: 3, labels: [2], description: 'Cloud-native target with a strangler-fig migration path.' },
          { list: 1, title: 'Weekly status report', assignees: [0], due: 2, recurrence: { type: 'weekly', daysOfWeek: [5] } },
          { list: 2, title: 'Kick-off workshop', assignees: [0], doneDaysAgo: 4 }
        ]
      },
      {
        name: 'MedTech Patient Portal',
        description: 'HIPAA-compliant patient portal with telemedicine integration.',
        client: createdClients[1]._id,
        color: 'teal',
        members: [pmUser, devUsers[0], devUsers[2]],
        labels: [{ name: 'Compliance', color: 'orange' }],
        cards: [
          { list: 0, title: 'HIPAA checklist review', assignees: [0], labels: [0] },
          { list: 1, title: 'Appointment booking flow', assignees: [1], due: -2 },
          { list: 2, title: 'Requirements sign-off', assignees: [0], doneDaysAgo: 8 }
        ]
      }
    ];

    for (const spec of boardSpecs) {
      const board = await Board.create({
        name: spec.name,
        description: spec.description,
        client: spec.client,
        color: spec.color,
        labels: spec.labels,
        createdBy: pmUser._id,
        members: spec.members.map((u, i) => ({ user: u._id, role: i === 0 ? 'admin' : 'member', addedBy: pmUser._id }))
      });
      const lists = await BoardList.create([
        { board: board._id, name: 'To Do', position: 1024 },
        { board: board._id, name: 'In Progress', position: 2048, requireDueDate: true },
        { board: board._id, name: 'Done', position: 3072, completesCards: true }
      ]);
      const perList = [0, 0, 0];
      for (const c of spec.cards) {
        perList[c.list] += 1;
        const doneAt = c.doneDaysAgo != null ? new Date(Date.now() - c.doneDaysAgo * day) : null;
        const card = await Card.create({
          board: board._id,
          list: lists[c.list]._id,
          position: perList[c.list] * 1024,
          title: c.title,
          description: c.description,
          assignees: (c.assignees || []).map((i) => spec.members[i]._id),
          labels: (c.labels || []).map((i) => board.labels[i]._id),
          deadline: c.due != null ? new Date(Date.now() + c.due * day) : (doneAt ? new Date(doneAt.getTime() + day) : null),
          doneAt,
          completedBy: doneAt ? pmUser._id : null,
          recurrence: c.recurrence || { type: 'none' },
          recurrenceSeriesId: c.recurrence ? new mongoose.Types.ObjectId() : undefined,
          checklists: c.checklist ? [{ title: 'Checklist', position: 1024, items: c.checklist.map((text, i) => ({ text, position: (i + 1) * 1024, done: i === 0 })) }] : [],
          links: c.list === 1 ? [{ url: 'https://example.com/spec', title: 'Spec' }] : [],
          createdBy: pmUser._id
        });
        if (doneAt) await CardCompletion.record(card, doneAt);
        if (c.title === 'Design target architecture') {
          await CardComment.create({ card: card._id, board: board._id, author: pmUser._id, body: 'Draft is in the linked spec. Comments welcome.' });
          await Card.updateOne({ _id: card._id }, { commentCount: 1 });
        }
      }
    }

    // Seed quotes
    console.log('Seeding quotes...');
    const quotes = [
      {
        quoteNumber: 'QT240301',
        client: createdClients[0]._id,
        title: 'API Integration Platform',
        description: 'Development of centralized API management platform for enterprise integrations.',
        status: 'sent',
        version: 1,
        lineItems: [
          { service: createdServices[4]._id, description: 'API Gateway Development', quantity: 200, unit: 'hours', unitPrice: 160, discount: 0, tax: 0, total: 32000 },
          { service: createdServices[4]._id, description: 'Integration Connectors (5)', quantity: 150, unit: 'hours', unitPrice: 160, discount: 5, tax: 0, total: 22800 },
          { service: createdServices[1]._id, description: 'QA & Testing', quantity: 80, unit: 'hours', unitPrice: 100, discount: 0, tax: 0, total: 8000 }
        ],
        subtotal: 62800,
        discountType: 'percentage',
        discountValue: 5,
        discountAmount: 3140,
        taxRate: 0,
        taxAmount: 0,
        totalAmount: 59660,
        currency: 'USD',
        validFrom: new Date(),
        validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        estimatedDuration: { value: 4, unit: 'months' },
        termsAndConditions: '50% advance, 50% on completion. All deliverables include 3-month warranty.',
        createdBy: salesUser._id,
        sentAt: new Date()
      }
    ];
    await Quote.create(quotes);

    // Seed invoices
    console.log('Seeding invoices...');
    const invoices = [
      {
        invoiceNumber: 'INV240301',
        client: createdClients[0]._id,
        title: 'ERP Modernization - Milestone 1',
        status: 'paid',
        type: 'milestone',
        lineItems: [
          { description: 'Discovery & Planning Phase', service: createdServices[3]._id, quantity: 1, unit: 'project', unitPrice: 50000, total: 50000 }
        ],
        subtotal: 50000,
        totalAmount: 50000,
        currency: 'USD',
        issueDate: new Date('2024-02-01'),
        dueDate: new Date('2024-03-01'),
        paidDate: new Date('2024-02-25'),
        payments: [
          { amount: 50000, method: 'bank_transfer', transactionId: 'TXN-001234', paidAt: new Date('2024-02-25') }
        ],
        paidAmount: 50000,
        balanceDue: 0,
        createdBy: adminUser._id
      },
      {
        invoiceNumber: 'INV240302',
        client: createdClients[0]._id,
        title: 'ERP Modernization - Milestone 2',
        status: 'paid',
        type: 'milestone',
        lineItems: [
          { description: 'Architecture Design Phase', service: createdServices[3]._id, quantity: 1, unit: 'project', unitPrice: 50000, total: 50000 }
        ],
        subtotal: 50000,
        totalAmount: 50000,
        currency: 'USD',
        issueDate: new Date('2024-03-05'),
        dueDate: new Date('2024-04-05'),
        paidDate: new Date('2024-03-28'),
        payments: [
          { amount: 50000, method: 'bank_transfer', transactionId: 'TXN-001235', paidAt: new Date('2024-03-28') }
        ],
        paidAmount: 50000,
        balanceDue: 0,
        createdBy: adminUser._id
      },
      {
        invoiceNumber: 'INV240303',
        client: createdClients[1]._id,
        title: 'Patient Portal - Advance Payment',
        status: 'sent',
        type: 'standard',
        lineItems: [
          { description: 'Project Advance (25%)', service: createdServices[0]._id, quantity: 1, unit: 'project', unitPrice: 30000, total: 30000 }
        ],
        subtotal: 30000,
        totalAmount: 30000,
        currency: 'USD',
        issueDate: new Date('2024-02-10'),
        dueDate: new Date('2024-03-10'),
        paidAmount: 0,
        balanceDue: 30000,
        createdBy: adminUser._id,
        sentAt: new Date('2024-02-10')
      }
    ];
    await Invoice.create(invoices);

    // Seed settings
    console.log('Seeding settings...');
    const settings = [
      { key: 'company_name', value: 'Flare Technologies', category: 'general', isPublic: true },
      { key: 'company_tagline', value: 'IT Services Excellence', category: 'general', isPublic: true },
      { key: 'primary_color', value: '#0a1f3f', category: 'branding', isPublic: true },
      { key: 'accent_color', value: '#edbc5c', category: 'branding', isPublic: true },
      { key: 'default_currency', value: 'USD', category: 'general', isPublic: true },
      { key: 'date_format', value: 'MM/DD/YYYY', category: 'general', isPublic: true },
      { key: 'quote_validity_days', value: 30, category: 'quote' },
      { key: 'invoice_payment_terms', value: 30, category: 'invoice' },
      { key: 'tax_rate', value: 0, category: 'invoice', isPublic: true }
    ];
    await Settings.create(settings);

    // Seed email templates
    console.log('Seeding email templates...');
    const emailTemplates = [
      {
        name: 'Welcome Email',
        slug: 'welcome-email',
        subject: 'Welcome to Flare Technologies!',
        body: '<h2>Welcome {{firstName}}!</h2><p>Thank you for choosing Flare Technologies for your growth needs.</p>',
        category: 'system',
        isSystem: true,
        variables: [{ name: 'firstName', description: 'User first name' }]
      },
      {
        name: 'Quote Sent',
        slug: 'quote-sent',
        subject: 'Your Quote from Flare Technologies - {{quoteNumber}}',
        body: '<h2>Quote Ready for Review</h2><p>Dear {{clientName}},</p><p>Please find attached your quote {{quoteNumber}}.</p>',
        category: 'quote',
        isSystem: true,
        variables: [{ name: 'quoteNumber' }, { name: 'clientName' }]
      },
      {
        name: 'Invoice Due Reminder',
        slug: 'invoice-reminder',
        subject: 'Payment Reminder - Invoice {{invoiceNumber}}',
        body: '<h2>Payment Reminder</h2><p>Dear {{clientName}},</p><p>Invoice {{invoiceNumber}} for {{amount}} is due on {{dueDate}}.</p>',
        category: 'invoice',
        isSystem: true,
        variables: [{ name: 'invoiceNumber' }, { name: 'clientName' }, { name: 'amount' }, { name: 'dueDate' }]
      }
    ];
    await EmailTemplate.create(emailTemplates);

    console.log('\n========================================');
    console.log('Database seeded successfully!');
    console.log('========================================\n');
    console.log('Test Accounts:');
    console.log('----------------------------------------');
    console.log('Admin:   admin@example.test / ' + passwords.admin);
    console.log('Sales:   sarah.johnson@example.test / ' + passwords.sales);
    console.log('PM:      michael.chen@example.test / ' + passwords.pm);
    console.log('Dev:     emily.rodriguez@example.test / ' + passwords.dev);
    console.log('(random passwords, shown once; they are not stored anywhere)');
    console.log('----------------------------------------\n');

    process.exit(0);
  } catch (error) {
    console.error('Seed error:', error);
    process.exit(1);
  }
};

if (require.main === module) {
  let target;
  try {
    target = assertSafeToRun({ scriptName: 'seed-local', destructive: true });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  if (target.dryRun) {
    console.log('Dry run: would delete and re-seed 14 collections. Nothing was connected. Add --apply to do it.');
    process.exit(0);
  }
  seedDatabase();
}

module.exports = { seedDatabase };
