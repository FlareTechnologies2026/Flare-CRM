// Vendor agreement template, version v2. IMMUTABLE once released: a change to this file or to payment.v2.js needs a new
// version file and a new manifest entry (a test compares the SHA-256 of each released file with manifest.json).
// An agreement is always rebuilt from its record with the template version recorded on it.
// It is a drafting template, not certified legal advice (legalReview.status below).
//
// v2 holds two formats. `enterprise` is the v1 agreement word for word (apart from the signature block). `individual` is
// the shorter agreement for a vendor who is an individual: the sections listed in SECTIONS without 'individual' are left
// out, the remaining ones are numbered 1..N with no gaps, and the few wording changes needed so that nothing refers to a
// removed section or to an organisation are marked "individual" below.
const { formatDate, formatINR, amountInWords, termEndKey } = require('../../format');
const { termEnd } = require('../../input');
const { feeSentence, timingSentences, paymentTerms } = require('./payment.v2');

const VENDOR_TYPE_WORDING = {
  individual: 'an individual',
  proprietorship: 'a proprietorship concern',
  partnership: 'a partnership firm',
  llp: 'a limited liability partnership',
  company: 'a company',
  other: 'a legal entity'
};

const BOTH = ['enterprise', 'individual'];
const ENTERPRISE = ['enterprise'];

// Every section, in order, with the formats it belongs to. The builder, the list of clauses that survive termination and
// the section count shown in the form all read this one table. `optional` sections depend on a form toggle.
const SECTIONS = [
  { id: 'definitions', title: 'Definitions and interpretation', formats: BOTH },
  { id: 'engagement', title: 'Engagement, scope and deliverables', formats: BOTH },
  { id: 'term', title: 'Term and renewal', formats: BOTH },
  { id: 'fees', title: 'Fees and payment', formats: BOTH },
  { id: 'relationship', title: 'Vendor obligations and relationship', formats: ENTERPRISE },
  { id: 'conf', title: 'Confidentiality', formats: BOTH },
  { id: 'data', title: 'Data protection', formats: BOTH },
  { id: 'ip', title: 'Intellectual property', formats: BOTH },
  { id: 'reps', title: 'Representations and warranties', formats: ENTERPRISE },
  { id: 'laws', title: 'Compliance with laws', formats: ENTERPRISE },
  { id: 'indemnity', title: 'Indemnity', formats: ENTERPRISE },
  { id: 'liability', title: 'Limitation of liability', formats: ENTERPRISE },
  { id: 'nonsolicit', title: 'Non-solicitation', formats: BOTH, optional: true },
  { id: 'termination', title: 'Termination', formats: BOTH },
  { id: 'consequences', title: 'Consequences of termination', formats: BOTH },
  { id: 'fm', title: 'Force majeure', formats: ENTERPRISE },
  { id: 'dispute', title: 'Dispute resolution', formats: ENTERPRISE },
  { id: 'governing', title: 'Governing law', formats: ENTERPRISE },
  { id: 'notices', title: 'Notices', formats: ENTERPRISE },
  { id: 'general', title: 'General', formats: BOTH }
];

// Clauses named in "survive the end of this Agreement", in this order, when they are present in the format.
const SURVIVING = ['conf', 'data', 'ip', 'indemnity', 'liability', 'consequences', 'dispute', 'governing', 'notices', 'general'];

const titleOf = (id) => SECTIONS.find((s) => s.id === id).title;
const inFormat = (id, format) => SECTIONS.find((s) => s.id === id).formats.includes(format);
const coreSectionCount = (format) => SECTIONS.filter((s) => !s.optional && s.formats.includes(format)).length;

// "A", "A and B", "A, B and C"
const joinList = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

function build(B, { input, company, reference, format = 'enterprise' }) {
  const { vendor: vd, agreement: ag, scope: sc, payment: pay } = input;
  const indiv = format === 'individual';
  const has = (id) => inFormat(id, format);
  const v = (value, label) => B.v(value, label);
  const ref = (id) => B.ref(id);
  const hasServices = ['services', 'both'].includes(ag.engagementType);
  const hasGoods = ['goods', 'both'].includes(ag.engagementType);
  const S = { services: 'Services', goods: 'Goods', both: 'Services and Goods' }[ag.engagementType] || v('', 'engagement type');
  const ctx = { v, ref, format };

  // Schedule letters. The enterprise format keeps the fixed letters of v1 (A, B, C, D). The individual format letters
  // the schedules that are present consecutively, so a missing Schedule C never leaves a gap before the next one.
  const dataLetter = 'C';
  const specialLetter = indiv && !ag.personalData ? 'C' : 'D';
  const specialPresent = !!sc.specialTerms;

  // ---------------------------------------------------------------- front matter
  B.add({ t: 'title', text: ag.title, subtitle: `${v(company.legalName, 'company name')} and ${v(vd.name, 'vendor name')}` });
  B.add({ t: 'meta', left: `Ref: ${reference}`, right: `Agreement date: ${ag.effectiveDate ? formatDate(ag.effectiveDate) : v('', 'effective date')}` });
  B.add({ t: 'para', text: `This Agreement is made on ${ag.effectiveDate ? formatDate(ag.effectiveDate) : v('', 'effective date')}${ag.placeOfExecution ? ` at ${ag.placeOfExecution}` : ''}.` });
  B.add({ t: 'heading', text: 'Between' });

  const brand = company.brandName ? ` (operating under the brand ${company.brandName})` : '';
  B.add({
    t: 'party',
    label: '(1)',
    text: `${v(company.legalName, 'company name')}${brand}, a company incorporated under the Companies Act, 2013 (CIN ${v(company.cin, 'CIN')}), having its registered office at ${v(company.registeredOffice, 'registered office')} (the "Company", which includes its successors and permitted assigns);`
  });
  B.add({ t: 'heading', text: 'And' });
  const a = vd.address;
  const addr = a.line1 ? [a.line1, a.line2, a.city, a.state, a.pin, a.country].filter(Boolean).join(', ') : '';
  const ids = [`PAN ${v(vd.pan, 'PAN')}`];
  if (vd.gstin) ids.push(`GSTIN ${vd.gstin}`);
  if (vd.registrationNo) ids.push(`${vd.type === 'llp' ? 'LLPIN' : 'CIN'} ${vd.registrationNo}`);
  if (vd.udyam) ids.push(`Udyam registration number ${vd.udyam}`);
  const represented = indiv ? '' : `, represented by ${v(vd.signatoryName, 'signatory name')}, ${v(vd.signatoryDesignation, 'signatory designation')}`;
  B.add({
    t: 'party',
    label: '(2)',
    text: `${v(vd.name, 'vendor name')}, ${VENDOR_TYPE_WORDING[vd.type] || v('', 'vendor type')}, ${indiv ? 'residing at' : 'having its address at'} ${v(addr, 'vendor address')} (${ids.join(', ')})${represented} (the "Vendor", which includes its successors and permitted assigns).`
  });
  B.add({ t: 'para', text: 'The Company and the Vendor are each a "party" and together the "parties".' });
  // individual: capacity (a minor cannot make an enforceable agreement)
  if (indiv) B.add({ t: 'para', text: 'The Vendor confirms that the Vendor is at least 18 years old.' });
  if (indiv) {
    // individual: one short recital instead of the three Background clauses
    B.add({ t: 'para', text: `The Company wishes to engage the Vendor to provide the ${S} described in Schedule A, and the parties have agreed the terms set out below.` });
  } else {
    B.add({ t: 'heading', text: 'Background' });
    B.add({ t: 'clause', level: 1, label: '(A)', text: `The Company wishes to engage the Vendor to provide the ${S} described in Schedule A.` });
    B.add({ t: 'clause', level: 1, label: '(B)', text: 'The Vendor has told the Company that it has the skills, resources and authority to provide them.' });
    B.add({ t: 'clause', level: 1, label: '(C)', text: 'The parties have agreed to the terms set out below.' });
  }

  // ---------------------------------------------------------------- definitions
  B.section('definitions', titleOf('definitions'));
  B.clause('In this Agreement:', {
    subs: indiv ? [
      // individual: a shorter list; Fee, Confidential Information and Term are defined where they first appear
      '"Agreement" means this agreement, including its Schedules.',
      ...(hasServices ? ['"Services" means the services described in Schedule A.'] : []),
      ...(hasGoods ? ['"Goods" means the goods described in Schedule A.'] : []),
      hasGoods
        ? '"Deliverables" means everything that the Vendor is to deliver to the Company under Schedule A, including any Goods.'
        : '"Deliverables" means everything that the Vendor is to deliver to the Company under Schedule A.',
      '"Personal Data" means any information about an identifiable individual, and has the meaning given to it by applicable data protection laws.',
      `"Effective Date" means ${ag.effectiveDate ? formatDate(ag.effectiveDate) : v('', 'effective date')}, and "Commencement Date" means ${ag.commencementDate ? formatDate(ag.commencementDate) : v('', 'commencement date')}.`
    ] : [
      '"Agreement" means this agreement, including its Schedules.',
      ...(hasServices ? ['"Services" means the services described in Schedule A.'] : []),
      ...(hasGoods ? ['"Goods" means the goods described in Schedule A.'] : []),
      '"Deliverables" means everything that the Vendor is to deliver to the Company under Schedule A, including any Goods.',
      `"Fee" has the meaning given in clause ${ref('fees')}.`,
      `"Confidential Information" has the meaning given in clause ${ref('conf')}.`,
      '"Personal Data" means any information about an identifiable individual, and has the meaning given to it by applicable data protection laws.',
      `"Effective Date" means ${ag.effectiveDate ? formatDate(ag.effectiveDate) : v('', 'effective date')}, and "Commencement Date" means ${ag.commencementDate ? formatDate(ag.commencementDate) : v('', 'commencement date')}.`,
      `"Term" has the meaning given in clause ${ref('term')}.`
    ]
  });
  if (indiv) {
    // individual: interpretation and the Schedules in one clause
    B.clause(`Headings are for convenience only. "Including" means including without limitation. "Written" and "in writing" include email. The Schedules form part of this Agreement. If a Schedule conflicts with the clauses, the clauses prevail${specialPresent ? `, except that Schedule ${specialLetter} prevails over a clause only where it says so expressly and names that clause` : ''}.`);
  } else {
    B.clause('Headings are for convenience only. "Including" means including without limitation. A reference to a law includes that law as amended or re-enacted from time to time. "Written" and "in writing" include email.');
    B.clause(`The Schedules form part of this Agreement. If a Schedule conflicts with the clauses, the clauses prevail, except that Schedule ${specialLetter} prevails over a clause only where it says so expressly and names that clause.`);
  }

  // ---------------------------------------------------------------- engagement
  B.section('engagement', titleOf('engagement'));
  B.clause(`The Company engages the Vendor, and the Vendor agrees, to provide the ${S} described in Schedule A on the terms of this Agreement. This engagement is not exclusive for either party.${indiv ? ' The Vendor is engaged as an independent service provider, and not as an employee, partner or agent of the Company, and is responsible for the Vendor\'s own taxes and registrations.' : ''}`);
  if (indiv) B.clause('The Vendor shall perform this Agreement personally and shall not subcontract any part of it without the Company\'s prior written consent.');
  if (indiv) {
    B.clause('The Vendor shall perform in line with Schedule A and its timelines, keep the Company informed of progress and delays, and follow the Company\'s reasonable written instructions that are consistent with this Agreement.');
    B.clause(`The Company shall give the Vendor the information and access that the parties have agreed in writing the Vendor needs, respond in good time to the Vendor's reasonable requests, and pay the Fee as set out in clause ${ref('fees')}.`);
  } else {
    B.clause('The Vendor shall:', {
      subs: [
        'perform its obligations in line with Schedule A and the timelines in it;',
        'keep the Company informed of progress, and tell the Company promptly of anything likely to cause delay;',
        'follow the Company\'s reasonable written instructions that are consistent with this Agreement; and',
        'have, and keep, the people, tools, licences and approvals that it needs.'
      ]
    });
    B.clause('The Company shall:', {
      subs: [
        'give the Vendor the information and access that the parties have agreed in writing the Vendor needs;',
        'respond in good time to the Vendor\'s reasonable requests for decisions or approvals; and',
        `pay the Fee as set out in clause ${ref('fees')}.`
      ]
    });
  }
  B.clause('Acceptance.', {
    id: 'acceptance',
    subs: indiv ? [
      `The Vendor shall tell the Company in writing when a Deliverable is complete. Within ${v(sc.acceptanceDays, 'acceptance days')} days of receiving that notice, the Company shall either accept the Deliverable in writing or tell the Vendor in writing in what way it does not meet Schedule A.`,
      'The Vendor shall correct a rejected Deliverable at no extra charge and submit it again, and this clause then applies to it again.',
      sc.deemedAcceptance
        ? 'If the Company does not respond within that period, the Deliverable is treated as accepted when the period ends.'
        : 'A Deliverable is accepted only when the Company accepts it in writing.'
    ] : [
      'The Vendor shall tell the Company in writing when a Deliverable is complete.',
      `Within ${v(sc.acceptanceDays, 'acceptance days')} days of receiving it, the Company shall either accept the Deliverable in writing or tell the Vendor in writing in what way it does not meet Schedule A.`,
      'The Vendor shall correct a rejected Deliverable at no extra charge and submit it again, and this clause then applies again to the corrected Deliverable.',
      sc.deemedAcceptance
        ? 'If the Company does not respond within the period in paragraph (b), the Deliverable is treated as accepted when that period ends.'
        : 'A Deliverable is accepted only when the Company accepts it in writing.'
    ]
  });
  B.clause(indiv
    ? 'Changes to the scope, the Deliverables, the timelines or the Fee are made only by a written agreement between the parties that states its effect on the price and the timeline.'
    : 'Changes to the scope, the Deliverables, the timelines or the Fee are made only by a written agreement between the parties. Each change must state its effect on the price and on the timeline. Until a change is agreed, the Vendor shall continue to perform this Agreement as it stands.');
  if (hasGoods && indiv) {
    B.clause('Goods.', {
      subs: [
        `Delivery. The Vendor shall deliver the Goods to ${v(sc.goodsDelivery, 'delivery location')} by the dates in Schedule A.`,
        'Inspection and rejection. The Company may inspect the Goods within the acceptance period in clause ' + ref('acceptance') + ' and reject Goods that are defective, damaged or not as described. The Vendor shall then replace or repair them at its own cost or, if the Company asks, refund what the Company paid.',
        'Risk and title. Risk in the Goods stays with the Vendor until the Company accepts them. Title passes to the Company on acceptance or on payment, whichever is earlier.'
      ]
    });
  } else if (hasGoods) {
    B.clause('Goods.', {
      subs: [
        `Delivery. The Vendor shall deliver the Goods to ${v(sc.goodsDelivery, 'delivery location')} by the dates in Schedule A. Timely delivery matters to the Company.`,
        'Inspection and rejection. The Company may inspect the Goods within the acceptance period in clause ' + ref('acceptance') + '. It may reject Goods that are defective, damaged or not as described by telling the Vendor in writing. The Vendor shall then replace or repair the rejected Goods at its own cost within a reasonable time or, if the Company asks, refund what the Company paid for them.',
        'Risk and title. Risk in the Goods stays with the Vendor until the Company accepts them. Title passes to the Company on acceptance or on payment for them, whichever is earlier, free from any charge or claim of others.',
        'Warranty. The Vendor warrants that the Goods will be new unless Schedule A says otherwise, of satisfactory quality, fit for the purpose stated in Schedule A, and free from defects in material and workmanship for the warranty period stated in Schedule A or, if none is stated, for a reasonable period after acceptance.'
      ]
    });
  }

  // ---------------------------------------------------------------- term
  B.section('term', titleOf('term'));
  B.clause('This Agreement takes effect on the Effective Date. The Vendor shall start the ' + S + ' on the Commencement Date.');
  if (ag.termType === 'fixed') {
    const end = termEnd(ag);
    const how = ag.durationMonths
      ? `for ${ag.durationMonths} month${ag.durationMonths === 1 ? '' : 's'}${ag.commencementDate ? `, ending on ${formatDate(termEndKey(ag.commencementDate, ag.durationMonths))}` : ''}`
      : `until ${end ? formatDate(end) : v('', 'end date')}`;
    B.clause(`The term of this Agreement starts on the Commencement Date and continues ${how}, unless it is ended earlier under clause ${ref('termination')} (the "Term").`);
    if (ag.renewalType === 'auto') {
      B.clause(`At the end of the Term this Agreement renews for successive periods equal in length to the original Term, unless either party gives the other written notice of non-renewal at least ${v(ag.renewalNoticeDays, 'notice days')} days before the Term ends.`);
    } else if (ag.renewalType === 'written') {
      B.clause('This Agreement may be renewed or extended only by a written agreement signed by both parties before the Term ends.');
    } else {
      B.clause('This Agreement does not renew automatically. It may be extended only by a written agreement signed by both parties.');
    }
  } else {
    B.clause(`The term of this Agreement starts on the Commencement Date and continues until it is ended under clause ${ref('termination')} (the "Term").`);
  }

  // ---------------------------------------------------------------- fees
  B.section('fees', titleOf('fees'));
  B.clause(feeSentence(input, ctx));
  for (const s of timingSentences(input, ctx)) B.clause(s);
  for (const s of paymentTerms(input, ctx)) B.clause(s);

  // ---------------------------------------------------------------- enterprise only: vendor obligations
  if (has('relationship')) {
    B.section('relationship', titleOf('relationship'));
    B.clause('The Vendor is an independent contractor. Nothing in this Agreement makes the Vendor or its personnel an employee, partner or agent of the Company, or creates a joint venture, and the Vendor has no authority to bind the Company.');
    B.clause('The Vendor is solely responsible for its own personnel: their pay, statutory dues, benefits, insurance and compliance with labour laws. Its personnel are not employees of the Company.');
    B.clause('The Vendor is responsible for its own taxes, registrations, tools, equipment and working arrangements, except as Schedule A says otherwise.');
    B.clause('The Vendor shall perform with the reasonable skill, care and diligence expected of a competent provider in its field, in line with applicable law and good industry practice.');
    B.clause(ag.subcontracting
      ? 'The Vendor may use subcontractors, provided that it stays fully responsible for their work and that each is bound by duties equal to those in clauses ' + ref('conf') + ', ' + ref('data') + ' and ' + ref('ip') + '.'
      : 'The Vendor shall not subcontract any part of this Agreement without the Company\'s prior written consent. The Vendor stays fully responsible for any subcontractor it uses with that consent.');
    B.clause('The Vendor shall tell the Company promptly in writing of any actual or potential conflict of interest, and shall not act in a way that puts its own interests against the Company\'s in performing this Agreement.');
  }

  // ---------------------------------------------------------------- confidentiality
  B.section('conf', titleOf('conf'));
  if (indiv) {
    B.clause('"Confidential Information" means all information that is not public, in any form and whether or not marked as confidential, that the Company or its clients disclose to the Vendor or that the Vendor learns in connection with this Agreement. It includes the terms of this Agreement.');
    B.clause('The Vendor shall use Confidential Information only to perform this Agreement, shall protect it with at least reasonable care, and shall not disclose it except to its professional advisers, or to a subcontractor the Company has approved in writing, who need to know it and are bound by equal duties of confidence, or where the law, a court or an authority requires it.');
    B.clause('This clause does not apply to information that is or becomes public other than through a breach of this Agreement, that the Vendor already lawfully knew without a duty of confidence, or that the Vendor lawfully receives from a third party who owes no duty of confidence. These exclusions never apply to Personal Data.');
    B.clause('When this Agreement ends, or when the Company asks, the Vendor shall promptly return or securely delete all Confidential Information. The duties in this clause continue during the Term and for 3 years after it ends and, for trade secrets and Personal Data, for as long as the information remains secret or the data is held.');
  } else {
  B.clause('"Confidential Information" means all information that is not public, in any form (written, oral or electronic) and whether or not marked as confidential, that the Company or its clients disclose to the Vendor or that the Vendor learns in connection with this Agreement. It includes the Company\'s business, client, commercial, financial, operational, technical and personal information, and the terms of this Agreement.');
  B.clause('The Vendor shall use Confidential Information only to perform this Agreement and shall not disclose it to anyone except as clause ' + ref('conf_permitted') + ' allows.');
  B.clause('The Vendor shall protect Confidential Information with at least the care it uses for its own confidential information, and never less than reasonable care.');
  B.clause('The Vendor may disclose Confidential Information:', {
    id: 'conf_permitted',
    subs: [
      indiv
        ? 'to its professional advisers, and to any subcontractor the Company has approved in writing, who need to know it for this Agreement and who are bound by equal duties of confidence, in writing or by professional duty; and'
        : 'to its personnel and permitted subcontractors who need to know it for this Agreement and who are bound by equal duties of confidence, in writing or by professional duty; and',
      'where the law, a court or an authority requires it, provided that (where the law allows) the Vendor tells the Company promptly beforehand and discloses only what is required.'
    ]
  });
  B.clause('This clause does not apply to information that:', {
    subs: [
      'is or becomes public other than through a breach of this Agreement;',
      'the Vendor already lawfully knew without a duty of confidence, as shown by its written records;',
      'the Vendor develops independently without using Confidential Information; or',
      'the Vendor lawfully receives from a third party who owes no duty of confidence.'
    ]
  });
  B.clause('The Vendor shall not rely on the exclusions in the previous clause for Personal Data.');
  B.clause('When this Agreement ends, or when the Company asks, the Vendor shall promptly return or securely delete all Confidential Information and confirm in writing that it has done so.');
  B.clause('The duties in this clause continue during the Term and for 3 years after it ends. For trade secrets and Personal Data they continue for as long as the information remains secret or the data is held.');
  }

  // ---------------------------------------------------------------- data protection
  B.section('data', titleOf('data'));
  if (indiv) {
    B.clause('To the extent the Vendor handles Personal Data in connection with this Agreement, it shall process that Personal Data only on the Company\'s documented instructions and only to provide the ' + S + ', shall comply with the data protection laws in force from time to time, and shall not transfer it outside India or allow any other person to handle it without the Company\'s prior written consent.');
    B.clause(`The Vendor shall use reasonable security safeguards to protect Personal Data against loss, misuse and unauthorised access or disclosure, and shall limit access to those who need it${ag.personalData ? `, including the measures in Schedule ${dataLetter}.` : '.'}`);
    B.clause('The Vendor shall tell the Company in writing without undue delay, and in any case within 48 hours of becoming aware, of any actual or suspected security incident affecting Personal Data, and shall help the Company to investigate and to notify the authorities and affected individuals where the law requires.');
    B.clause('When this Agreement ends, or when the Personal Data is no longer needed, the Vendor shall delete or return it, unless the law requires the Vendor to keep it, and shall help the Company, within a reasonable time, to respond to requests from individuals about their Personal Data.');
    if (ag.personalData) B.clause(`The details of the processing are in Schedule ${dataLetter}.`);
  } else {
  B.clause('To the extent the Vendor handles Personal Data in connection with this Agreement, it shall process that Personal Data only on the Company\'s documented instructions and only to provide the ' + S + '.');
  B.clause('Each party shall comply with the data protection laws in force from time to time. These are, today, the Information Technology Act, 2000 and the rules made under it and, from the date its provisions come into force, the Digital Personal Data Protection Act, 2023 and the rules made under it.');
  B.clause(`The Vendor shall use reasonable security safeguards to protect Personal Data against loss, misuse, unauthorised access, disclosure, alteration and destruction, and shall limit access to ${indiv ? 'those' : 'personnel'} who need it${ag.personalData ? `, including the measures in Schedule ${dataLetter}.` : '.'}`);
  B.clause('The Vendor shall tell the Company in writing without undue delay, and in any case within 48 hours of becoming aware, of any actual or suspected security incident affecting Personal Data. It shall give the details it has and shall help the Company to investigate, to notify the authorities and affected individuals where the law requires, and to put things right.');
  B.clause('The Vendor shall not allow any other person to handle Personal Data without the Company\'s prior written consent, and shall bind that person to the same duties. The Vendor stays responsible for that person.');
  B.clause('The Vendor shall help the Company, within a reasonable time, to respond to requests from individuals about their Personal Data and to meet its other legal duties.');
  B.clause('When this Agreement ends, or when the Personal Data is no longer needed, the Vendor shall delete or return it, unless the law requires the Vendor to keep it, in which case the Vendor shall keep it confidential and use it for no other purpose.');
  B.clause('The Vendor shall not transfer, store or give access to Personal Data outside India without the Company\'s prior written consent.');
  if (ag.personalData) B.clause(`The details of the processing are in Schedule ${dataLetter}.`);
  }

  // ---------------------------------------------------------------- intellectual property
  B.section('ip', titleOf('ip'));
  if (indiv) {
    B.clause('All intellectual property rights in the Deliverables that the Vendor creates specifically for the Company under this Agreement ("Company Deliverables") belong to the Company. On payment of the Fee for them, the Vendor assigns to the Company all of its rights in them. Until payment, the Vendor grants the Company a non-exclusive licence to use them for its business.');
    B.clause('The Vendor keeps its own intellectual property that existed before this Agreement, and its general tools and methods ("Vendor Materials"). Where Vendor Materials are built into a Deliverable, or are needed to use it, the Vendor grants the Company a perpetual, irrevocable, worldwide, non-exclusive, royalty-free licence to use, copy and modify them as part of the Deliverables for the Company\'s business.');
    // the own-work confirmation sits here because the warranties section is not in this format
    B.clause('The Vendor shall tell the Company in writing before it uses any third-party or open-source material in a Deliverable and shall comply with its licence. The Vendor confirms that the Deliverables are the Vendor\'s own original work, apart from that disclosed material, and that they do not infringe the rights of any other person.', { id: 'ip_thirdparty' });
    B.clause('The Vendor shall not use the Company\'s or its clients\' materials, names or logos except to perform this Agreement. To the extent the law allows, the Vendor waives any moral rights in the Company Deliverables, or consents to acts that would otherwise infringe them. The Vendor shall deliver the source files and working materials for the Company Deliverables where Schedule A requires, and shall sign any document reasonably needed to give effect to this clause.');
  } else {
  B.clause('All intellectual property rights in the Deliverables that the Vendor creates specifically for the Company under this Agreement ("Company Deliverables") belong to the Company. On payment of the Fee for them, the Vendor assigns to the Company all of its rights in them. Until payment, the Vendor grants the Company a non-exclusive licence to use them for its business.');
  B.clause('The Vendor keeps its own intellectual property that existed before this Agreement, and its general tools and methods ("Vendor Materials"). Where Vendor Materials are built into a Deliverable, or are needed to use it, the Vendor grants the Company a perpetual, irrevocable, worldwide, non-exclusive, royalty-free licence to use, copy and modify them as part of the Deliverables for the Company\'s business.');
  B.clause('The Vendor shall tell the Company in writing before it uses any third-party or open-source material in a Deliverable, shall make sure its licence allows the Company\'s intended use, and shall comply with that licence.');
  B.clause('The Vendor shall not use the Company\'s or its clients\' materials, names or logos except to perform this Agreement. This Agreement gives the Vendor no other right in them.');
  B.clause('To the extent the law allows, the Vendor waives, and shall make sure its personnel waive, any moral rights in the Company Deliverables, or consents to acts that would otherwise infringe them.');
  B.clause('The Vendor shall deliver the source files and working materials for the Company Deliverables where Schedule A requires, and shall sign any document reasonably needed to give effect to this clause.');
  }

  // ---------------------------------------------------------------- enterprise only: reps, laws, indemnity, liability
  if (has('reps')) {
    B.section('reps', titleOf('reps'));
    B.clause('The Vendor represents and warrants that:', {
      subs: [
        'it has the power and authority to enter into and perform this Agreement, and the person signing for it is authorised to do so;',
        'the information it has given the Company, including in this Agreement, is true and complete;',
        'it will perform with due skill and care;',
        'the Deliverables, and the Company\'s use of them as this Agreement allows, will not infringe the rights of any third party;',
        'it will comply with applicable law; and',
        'entering into this Agreement does not conflict with any other obligation it has.'
      ]
    });
    B.clause('The Company represents and warrants that it has the power and authority to enter into and perform this Agreement.');
  }

  if (has('laws')) {
    B.section('laws', titleOf('laws'));
    B.clause('Each party shall comply with the laws that apply to it in connection with this Agreement. The Vendor shall hold, and keep valid, the registrations, licences and filings that it needs, including under tax and labour laws, and shall show proof of them on the Company\'s reasonable request.');
    B.clause('Neither party shall offer, give, ask for or accept a bribe or other improper payment, including to a public official, in connection with this Agreement. The Vendor shall tell the Company at once if anyone asks it for one.');
  }

  if (has('indemnity')) {
    B.section('indemnity', titleOf('indemnity'));
    B.clause('The Vendor shall indemnify the Company and its directors, officers and employees against all losses, damages, costs and expenses (including reasonable legal fees) that arise from a claim by a third party to the extent it arises from:', {
      id: 'indemnity_main',
      subs: [
        'infringement of intellectual property rights by the Deliverables or the Vendor Materials;',
        'the Vendor\'s breach of clause ' + ref('conf') + ' or clause ' + ref('data') + ';',
        'the Vendor\'s breach of law; or',
        'the gross negligence or wilful misconduct of the Vendor or its personnel.'
      ]
    });
    B.clause('The Company shall tell the Vendor promptly in writing of a claim. A delay relieves the Vendor only to the extent it is harmed by the delay. The Vendor may, with the Company\'s consent (not to be unreasonably withheld), take over the defence of the claim, and the Company shall help at the Vendor\'s cost. Neither party shall settle a claim in a way that admits fault for, or imposes obligations on, the other without that party\'s consent. If the Vendor does not defend the claim properly, the Company may do so at the Vendor\'s cost.');
  }

  if (has('liability')) {
    B.section('liability', titleOf('liability'));
    B.clause('Neither party is liable to the other for indirect or consequential loss, or for loss of profit, arising out of this Agreement.');
    const cap = ag.liabilityCapType === 'custom'
      ? `${ag.liabilityCapPaise ? formatINR(ag.liabilityCapPaise) + ' (' + amountInWords(ag.liabilityCapPaise) + ')' : v('', 'liability cap')}`
      : 'the Fee paid or payable under this Agreement in the 12 months before the event that gave rise to the claim';
    B.clause(`Subject to clause ${ref('liability_exceptions')}, the total liability of each party to the other under or in connection with this Agreement is limited to ${cap}. This does not limit the Company's duty to pay Fees that are due.`);
    B.clause('Nothing in this Agreement limits or excludes liability:', {
      id: 'liability_exceptions',
      subs: [
        'for breach of clause ' + ref('conf') + ' or clause ' + ref('data') + ';',
        'under the indemnity in clause ' + ref('indemnity') + ' for claims of infringement of intellectual property rights;',
        'for fraud or wilful misconduct; or',
        'that cannot lawfully be limited or excluded.'
      ]
    });
  }

  // ---------------------------------------------------------------- optional non-solicitation
  if (ag.nonSolicitation) {
    B.section('nonsolicit', titleOf('nonsolicit'));
    B.clause('During the Term and for 6 months after it ends, the Vendor shall not, without the Company\'s written consent, directly solicit for employment or engagement any employee of the Company with whom the Vendor worked under this Agreement, or ask any client of the Company to stop or reduce its business with the Company. A general advertisement that is not aimed at those people is not a breach. This clause does not stop the Vendor from working for others.');
  }

  // ---------------------------------------------------------------- termination
  B.section('termination', titleOf('termination'));
  B.clause(`Either party may end this Agreement for any reason by giving the other at least ${v(ag.terminationNoticeDays, 'notice days')} days' written notice.`);
  B.clause('Either party may end this Agreement by written notice if the other commits a material breach and, where the breach can be put right, does not put it right within 15 days of a written notice that describes it.');
  B.clause('The Company may end this Agreement at once by written notice if the Vendor breaches clause ' + ref('conf') + ' or clause ' + ref('data') + '. Either party may end this Agreement at once by written notice if the other becomes insolvent, cannot pay its debts as they fall due, or has an insolvency' + (indiv ? '' : ' or winding-up') + ' process begun against it.');
  // individual: the notice mechanics, because the Notices section is not in this format
  if (indiv) {
    const toCompany = company.noticesEmail
      ? `by email to ${company.noticesEmail}`
      : `in writing to the Company's registered office at ${v(company.registeredOffice, 'registered office')}, and it takes effect when it is delivered there`;
    B.clause(`A notice under clause ${ref('termination')}, including a notice of a breach, must be in writing. A notice to the Company shall be sent ${toCompany}, and to the Vendor by email to ${v(vd.email, 'vendor email')}. A notice sent by email takes effect on the day the email is sent, unless it names a later date, and has no effect if it is returned undelivered.`);
  }

  // ---------------------------------------------------------------- consequences
  B.section('consequences', titleOf('consequences'));
  B.clause('When this Agreement ends:', {
    subs: [
      'the Company shall pay the Fee for work that it has accepted up to the date the Agreement ends;',
      'the Vendor shall hand over to the Company all Deliverables and work in progress;',
      'the Vendor shall return or delete Confidential Information as clause ' + ref('conf') + ' requires; and',
      'rights that a party has already earned are not affected.'
    ]
  });
  const surviving = SURVIVING.filter(has).map((id) => `${ref(id)} (${titleOf(id)})`);
  B.clause(`Clauses ${joinList(surviving)}, and any other clause that is meant to continue, survive the end of this Agreement.`);

  // ---------------------------------------------------------------- enterprise only: force majeure, disputes, law, notices
  if (has('fm')) {
    B.section('fm', titleOf('fm'));
    B.clause('A party is not in breach of this Agreement, and is not liable for delay, to the extent that it is prevented by an event beyond its reasonable control. Such events include natural disaster, epidemic, war, terrorism, an order of a government or authority, and a widespread failure of power or telecommunications. They do not include a lack of money or a strike by the affected party\'s own staff.');
    B.clause('The affected party shall tell the other promptly in writing, shall take reasonable steps to limit the effect, and shall resume performance as soon as it can. Its obligations that are affected are suspended while the event continues.');
    B.clause('If the event continues for more than 60 days, either party may end this Agreement by written notice. The Company\'s duty to pay for work that it has already accepted continues.');
  }

  if (has('dispute')) {
    B.section('dispute', titleOf('dispute'));
    B.clause('If a dispute arises out of or in connection with this Agreement, a party shall give the other written notice of it. The parties shall then try in good faith to settle it by discussion between their senior representatives for 30 days from that notice.');
    B.clause('If the dispute is not settled in that time, it shall be referred to arbitration under the Arbitration and Conciliation Act, 1996, before a sole arbitrator. The parties shall appoint the arbitrator by mutual consent. If they have not agreed on an arbitrator within 15 days of a party\'s written request to do so, the arbitrator shall be appointed by the court that has power to do so under that Act.');
    B.clause('The seat and venue of the arbitration shall be New Delhi, and the language of the arbitration shall be English. The award is final and binds the parties.');
    B.clause('Subject to the arbitration clause, the courts at New Delhi have exclusive jurisdiction over matters connected with this Agreement, including interim relief and enforcement of an award. Each party shall continue to perform its obligations that are not in dispute while a dispute is being resolved.');
  }

  if (has('governing')) {
    B.section('governing', titleOf('governing'));
    B.clause('This Agreement is governed by the laws of India.');
  }

  if (has('notices')) {
    B.section('notices', titleOf('notices'));
    const notifyEmail = company.noticesEmail ? ` and by email to ${company.noticesEmail}` : '';
    B.clause('A notice under this Agreement must be in writing and sent to the other party at:', {
      subs: [
        `for the Company: ${v(company.legalName, 'company name')}, ${v(company.registeredOffice, 'registered office')}${notifyEmail}; and`,
        `for the Vendor: ${v(vd.contactPerson || vd.signatoryName, 'contact person')}, ${v(addr, 'vendor address')}, by email to ${v(vd.email, 'vendor email')}.`
      ]
    });
    B.clause('A notice from the Vendor that ends this Agreement, or complains of a breach, must be sent to the Company\'s registered office' + (company.noticesEmail ? ' and also to the Company\'s email address shown above' : '') + '.');
    B.clause('A notice is treated as received: if delivered by hand, when it is delivered; if sent by registered post or courier, on the third business day after it is sent; and if sent by email, when it is sent, unless it is sent after 6 pm or on a day that is not a business day where the recipient is, in which case it is treated as received on the next business day. An email notice is not received if the sender gets a message that it could not be delivered.');
    B.clause('A party may change its notice details by giving notice to the other.');
  }

  // ---------------------------------------------------------------- general
  B.section('general', titleOf('general'));
  if (indiv) {
    B.clause('Entire agreement. This Agreement is the whole agreement between the parties about its subject and replaces earlier dealings. It can be changed only in writing signed by both parties.');
    B.clause('Assignment. Neither party may assign this Agreement or its rights without the other\'s written consent.');
    B.clause('Severability and waiver. If a part of this Agreement is invalid or cannot be enforced, the rest continues in force. A delay or failure to enforce a right is not a waiver of it, and a waiver is effective only in writing.');
    B.clause('Counterparts. Signed counterparts, including electronic copies, are as valid as an original.');
  } else {
  B.clause('Entire agreement. This Agreement is the whole agreement between the parties about its subject and replaces everything said or written before it.');
  B.clause('Amendment. This Agreement can be changed only in writing signed by both parties.');
  B.clause('Assignment. Neither party may assign or transfer its rights or duties under this Agreement without the other\'s prior written consent.');
  B.clause('Severability. If a part of this Agreement is found to be invalid or cannot be enforced, the rest continues in force.');
  B.clause('Waiver. A delay or failure to enforce a right is not a waiver of it. A waiver is effective only if it is in writing.');
  B.clause('Counterparts. This Agreement may be signed in counterparts, and a signed copy sent electronically is as valid as an original.');
  B.clause('Third parties. No one other than the parties has a right to enforce this Agreement.');
  }

  // ---------------------------------------------------------------- signature
  // The Company side has no signing space: its name, designation, the agreement date and the place are printed.
  // The vendor side keeps its signature space and blank date and place lines.
  const place = ag.placeOfExecution || company.letterheadLocation;
  B.add({
    t: 'signature',
    company: {
      name: v(company.legalName, 'company name'),
      signer: v(company.founderName, 'founder name'),
      designation: v(company.founderDesignation, 'founder designation'),
      date: ag.effectiveDate ? formatDate(ag.effectiveDate) : v('', 'effective date'),
      place: v(place, 'place of signing')
    },
    vendor: indiv
      ? { heading: 'The Vendor', name: v(vd.name, 'vendor name'), signer: v(vd.signatoryName, 'vendor name'), designation: '' }
      : { name: v(vd.name, 'vendor name'), signer: v(vd.signatoryName, 'signatory name'), designation: v(vd.signatoryDesignation, 'signatory designation') },
    witnesses: ag.witnesses,
    stamp: ag.stampPaper ? 'To be executed on stamp paper of appropriate value as required by the law of the State of execution.' : ''
  });

  // ---------------------------------------------------------------- schedules
  // individual: Schedule A follows the signatures on the same page when it fits, to keep the agreement short
  B.add({ t: 'schedule', text: 'Schedule A - Scope, deliverables and timelines', ...(indiv ? { inline: true } : {}) });
  B.add({ t: 'para', text: v(sc.scope, 'scope of work') });
  if (sc.serviceLocation) B.add({ t: 'para', text: `Location or mode of delivery: ${sc.serviceLocation}` });
  if (sc.sla) B.add({ t: 'para', text: `Service levels and performance expectations: ${sc.sla}` });
  if (hasServices) {
    B.add({
      t: 'table',
      headers: ['No.', 'Deliverable', 'Due date'],
      widths: [0.1, 0.65, 0.25],
      rows: (sc.deliverables.length ? sc.deliverables : [{ description: '', dueDate: '' }]).map((d, i) => [String(i + 1), v(d.description, 'deliverable'), d.dueDate ? formatDate(d.dueDate) : 'As agreed in writing'])
    });
  }
  if (hasGoods) {
    B.add({ t: 'para', text: `Goods: ${v(sc.goodsItems, 'goods details')}` });
    B.add({ t: 'para', text: `Delivery location: ${v(sc.goodsDelivery, 'delivery location')}` });
  }
  B.add({ t: 'para', text: `Acceptance period: ${v(sc.acceptanceDays, 'acceptance days')} days.` });

  B.add({ t: 'schedule', text: 'Schedule B - Commercial and payment schedule' });
  const structureLabel = { 'one-time': 'One-time payment', recurring: 'Recurring payment', milestone: 'Milestone payments' }[pay.structure] || v('', 'payment structure');
  B.add({
    t: 'table',
    headers: ['Item', 'Details'],
    widths: [0.3, 0.7],
    rows: [
      ['Payment structure', structureLabel],
      ['Fee', feeSentence(input, ctx)],
      ['Timing', timingSentences(input, ctx).join(' ')],
      ['GST', { inclusive: 'Fee is inclusive of GST', exclusive: 'Fee is exclusive of GST', not_applicable: 'No GST charged' }[pay.gstTreatment] || v('', 'GST treatment')],
      ['Tax invoice', pay.invoiceRequired ? 'Required for each payment' : 'Not required'],
      ['Expenses', pay.expensesReimbursable ? 'Reimbursable with prior written approval and receipts' : 'Not reimbursable']
    ]
  });
  if (pay.structure === 'milestone') {
    const total = pay.milestones.reduce((n, m) => n + (m.amountPaise || 0), 0);
    B.add({
      t: 'table',
      headers: ['No.', 'Milestone', 'Due date', 'Amount'],
      widths: [0.08, 0.5, 0.2, 0.22],
      totalRow: true,
      rows: [
        ...(pay.milestones.length ? pay.milestones : [{ title: '', description: '', dueDate: '', amountPaise: null }]).map((m, i) => [
          String(i + 1),
          `${v(m.title, 'milestone')}${m.description ? `\n${m.description}` : ''}`,
          m.dueDate ? formatDate(m.dueDate) : 'As agreed in writing',
          m.amountPaise === null ? v('', 'amount') : formatINR(m.amountPaise)
        ]),
        ['', 'Total', '', formatINR(total)]
      ]
    });
  }

  if (ag.personalData) {
    B.add({ t: 'schedule', text: `Schedule ${dataLetter} - Data processing details` });
    B.add({
      t: 'table',
      headers: ['Item', 'Details'],
      widths: [0.3, 0.7],
      rows: [
        ['Categories of Personal Data', v(sc.dpCategories, 'categories of data')],
        ['Purpose of processing', v(sc.dpPurpose, 'purpose')],
        ['Duration of processing', v(sc.dpDuration, 'duration')],
        ['Security measures', v(sc.dpSecurity, 'security measures')]
      ]
    });
  }

  if (specialPresent) {
    B.add({ t: 'schedule', text: `Schedule ${specialLetter} - Additional special terms` });
    B.add({ t: 'para', text: 'These terms apply together with the clauses of this Agreement. They prevail over a clause only where they say so expressly and name that clause.' });
    B.add({ t: 'para', text: sc.specialTerms });
  }
}

module.exports = {
  version: 'v2',
  legalReview: { status: 'pending' },
  SECTIONS,
  coreSectionCount,
  build
};
