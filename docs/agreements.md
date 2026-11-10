# Agreements: how it works

## What it is
Authorised users open **Agreements**, click **Generate Agreement**, fill a grouped form while a live PDF preview shows the agreement, then generate and download the final PDF. Every generated agreement is tracked in a register by a small record (the form values and the company details used). **The PDF itself is not stored**: it is rebuilt from the record whenever it is viewed or downloaded. The module does not depend on the billing flag or on `quotes.*` / `invoices.*`. The template is a drafting aid, not certified legal advice: `legalReview.status` is `pending` and a banner says so on the page and in the dialog (it is never printed on the PDF).

## One pipeline, one renderer
`form values` -> `normaliseInput` + `checkInput` (`services/agreements/input.js`) -> `buildDocumentModel` (`model.js` + `templates/vendor/v2.js`) -> `renderPdf` (`render.js`, PDFKit, the only code that draws).
- The preview (`POST /preview`) and the final agreement use the same validator, model and renderer. A preview of incomplete input still renders, as a watermarked DRAFT with highlighted `[placeholders]`, and returns `issues` (field + message, never the typed value). Draft and final differ only by the watermark, the placeholders and the reference line (`Ref: DRAFT`).
- Generation (`POST /`) re-validates everything from scratch, refuses incomplete input, renders once in memory to prove it can be drawn (the bytes are thrown away), then inserts the record. If rendering or saving fails no record exists. The reference number comes from an atomic per-year counter, so a failed attempt can leave a gap.
- Viewing and downloading (`GET /:id/pdf`) rebuild the PDF from the record with the recorded template version, the company details saved with it and the record's creation date, so the file is byte-for-byte the same every time. Nothing is written to storage, and a later change to the company details never alters an old agreement.
- Fonts are Carlito (SIL OFL, metric-compatible with Calibri), bundled in `backend/assets/fonts/` with its licence. It has the rupee sign but no Indic scripts, so text it cannot print (for example Devanagari) is refused with a message instead of printing boxes. The logo is `backend/assets/logo.png` (a copy of `frontend/public/logo.png.png`).
- Layout rules: A4; full header on page 1, compact header after; header, footer, curves and "Page n of N" drawn after layout; a heading is never the last thing on a page; no clause leaves one line alone; table rows never split and the header row repeats; the signature block never splits.

## Template versions
The clause text lives in `services/agreements/templates/vendor/v2.js` (and `payment.v2.js` for the payment wording). `v1.js` and `payment.js` are the first release and are kept so that agreements made with them still rebuild exactly as before. A released version is immutable: `templates/manifest.json` holds the SHA-256 of each file and a test fails if one changes. To change the wording add `v3.js`, register it in `templates/index.js` and the manifest. New agreements use the latest version. An old agreement is always rebuilt with the template version recorded on it, and released versions never change (the manifest test), so it prints exactly as before.

## Two document formats (template v2)
The vendor type alone decides the format; the server derives it (`formatOf` in `input.js`) and the client cannot send one. **Individual** vendors get the short agreement; every other type (proprietorship, partnership, LLP, company, other) gets the full **enterprise** agreement, which is the v1 text word for word (a test compares them).
- The short format leaves out Vendor obligations and relationship, Representations and warranties, Compliance with laws, Indemnity, Limitation of liability, Force majeure, Dispute resolution, Governing law and Notices. The rest is numbered 1..N with no gaps (10 core sections, 11 with the optional non-solicitation clause). One table in `v2.js` (`SECTIONS`) tags each section with its formats and drives the builder, the list of clauses that survive termination (computed from the clauses present) and the section count shown in the form.
- Cross-references are tokens resolved after numbering, so a reference to a section that is absent is a build error. Schedules in the short format are lettered consecutively. The enterprise format keeps v1's fixed letters A to D.
- Individual-only wording (marked `individual` in `v2.js`): a statement that the Vendor is at least 18, that the Vendor is an independent service provider responsible for their own taxes, that the services are performed personally (no subcontracting without consent), that the Deliverables are original work, notice mechanics inside Termination (email to the notices email in the company details, or the registered office if there is none; effective the day the email is sent), a disputed-invoice sentence that does not mention a dispute clause, and no wording about personnel or winding-up.
- **Length:** the individual agreement is kept to 5 pages for a typical agreement (any payment structure, services, goods or both). To get there its clauses are worded more briefly than the enterprise ones (the sections and their protections are the same, with fewer sub-clauses and a shorter list of definitions), it has one short recital instead of three, Schedule A follows the signatures on the same page, and it is set slightly tighter (10 pt text, `model.compact`, template v2 only). Optional extras (Schedule C, special terms, non-solicitation, witness lines) or a long scope add pages.
- Fields that do not apply to an individual (contact person, CIN/LLPIN, micro/small-enterprise toggle and Udyam number, subcontracting, custom liability cap, signatory name and designation) are hidden in the form and dropped by the server before validation and storage; the signatory is the vendor's own name. An individual's address must be in India.
- `agreementFormat` (`individual` or `enterprise`) is stored on each new record. Records made before it existed have no value, are shown as Standard and still rebuild from template v1.

## Signature block
From template v2 the Company side has no signing space or line: it prints "For <legal name>", the founder's name and designation, then the **Date** (the agreement date) and the **Place** (the form's place of signing, else the letterhead location in the company details; one of them must exist). The vendor side keeps its signature space and line, its name (and designation for an enterprise), and blank Date and Place lines. Agreements made with v1 keep the old block. Because the Company side has no signing space, FLARE's execution has to be shown some other way (ink beside the name, a company stamp, or an electronic signature added later); this module does not add one.

## Company details (superadmin)
`CompanyProfile` (one document, `_id: 'company'`): legal entity, brand, CIN, registered office, **letterhead location (display only, separate from the registered office)**, website, founder name and designation (the Company signs as "For <entity>" with this person, never an "authorised signatory"), reference prefix, optional notices email, and `verified` (+ by/at). Nothing is seeded. Only a superadmin can write it (`PUT /api/agreements/company-profile`), every change is audited, and saving without asking for verification clears an earlier verification. **Generating is blocked until the details are complete and verified.** There is no company GSTIN anywhere.

## Who can do what
| Permission | Allows |
| --- | --- |
| `agreements.view` | The register, open and download PDFs, the company details (read) |
| `agreements.create` | Preview and generate (also needs `view` to see the register) |
| `agreements.delete` | Void an agreement (soft, with a reason; the record stays and its PDF can still be rebuilt) |
| superadmin | Everything, plus editing the company details |

The three names are in `utils/permissions.js`, the enum in `models/User.js`, the Joi list in `middleware/validate.js` and `frontend/src/utils/permissionGroups.js`. They are in no default access level; an administrator grants them in User Management. There is no `agreements.edit`: agreements are immutable.

## API (all under `/api/agreements`, each with Joi, login and a permission)
`GET /` register (page, limit, search by vendor or reference, status) · `GET /config` · `GET /company-profile` · `PUT /company-profile` (superadmin) · `POST /preview` · `POST /` · `GET /:id` · `GET /:id/pdf[?disposition=inline]` (rebuilt on demand, 30 per minute per user) · `POST /:id/void`.
- Preview: 60 per minute per user, one render at a time per user (a second one gets 429 and the browser retries with the latest form), body at most 256 KB, and every string and list has a length cap.
- PDFs are served only by the authenticated route with safe headers (`Content-Disposition`, `nosniff`, `sandbox` CSP, `Cache-Control: private, no-store`). There are no storage keys any more. Audit entries (`entity: 'agreement'`: generate, view/download, void, company-details change) and logs never contain vendor names, PAN, GSTIN, addresses or amounts.

## Data
- `agreements`: immutable (`immutable: true` on every field except `status` and the void trio, and hooks that refuse any other update, replace or delete). A revised agreement is a **new** record linked by `supersedes` (`version` + 1); the old one stays viewable. Money is integer paise. Fields: reference, version, supersedes, status, templateVersion, `agreementFormat`, `input` (the normalised form values), `company` (the company details used), the register columns, createdBy and createdAt, and the void trio.
- `agreementcounters`: one document per year.
- `companyprofiles`: one document.
- Size: about **2 KB per agreement** (measured), with no PDF or file stored, so agreements no longer use the document storage quota.
- Voided agreements stay in the register and their PDF can still be rebuilt.

## Payment wording
Generated by the server from the structured fields (one-time, recurring, milestone), never from free text; the extra-conditions box can only add to it. No interest, penalty, late fee or deduction appears unless a user-entered field creates it. Recurring day windows are days 1 to 28 (or "last day of the month"), first day not after the last, monthly payments only. For a micro or small enterprise vendor, acceptance days plus payment days must not exceed 45 (to be confirmed by counsel).

## The preview in the browser
The page's Content-Security-Policy (helmet's default) blocks `blob:` and `data:` iframes, and it must not be loosened. The PDF is therefore fetched with the user's token and drawn with pdf.js (`pdfjs-dist`, loaded on first use; its worker is a same-origin file). The preview is debounced (800 ms), the previous request is aborted, only the latest answer is used, and renders are never queued. Below the `lg` breakpoint the dialog has Details and Preview tabs; "Open in new tab" and "Download draft" are the fallbacks.

## Not done, by design
E-signing, vendor emails or portal, approval workflow, editing a generated agreement, a template editor, client-side PDF generation, currencies other than INR, PAN waiver for foreign vendors, and uploading a signed scan (that would need file storage, which this module deliberately does not use).

## For counsel (legal-review items)
Short (individual) format: leaving out governing law and dispute resolution (an Indian address is required instead, so Indian law and courts apply by default); the notice mechanics and the day a notice takes effect; the four added sentences (independent provider, personal performance, original work, 18 years old; the age rule rests on the Indian Contract Act, 1872 s.11 and the Indian Majority Act, 1875 s.3, which are UNVERIFIED here); the loss of the performance standard, anti-bribery and conflict-of-interest clauses; that the Company may give "reasonable written instructions" (clause 2.2(c)), which sits uneasily with an independent-contractor label; and the absence of any signing space for FLARE.
Full format: Liability cap and its carve-outs; indemnity; 15-day cure and 30-day convenience-notice defaults; 60-day force-majeure termination; arbitration (sole arbitrator by consent, else the court; seat and courts New Delhi); data protection against the DPDP timeline and the 48-hour incident notice; IP vesting on payment; the 45-day micro/small enterprise rule and the absence of a statutory-interest sentence; stamping; the optional non-solicitation (term plus 6 months); 3-year confidentiality survival; and every statute named in the template (Companies Act 2013, Information Technology Act 2000, Digital Personal Data Protection Act 2023, Arbitration and Conciliation Act 1996), none of which was verified against a primary source.
