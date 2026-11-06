import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardBody } from '../common/Card';
import Badge from '../common/Badge';
import { agreementAPI } from '../../services/api';
import { errorMessage } from './agreementUtils';

const FIELDS = [
  ['legalName', 'Legal contracting entity', 200, 'The company named as a party on every agreement.'],
  ['brandName', 'Brand name', 100, 'Printed as "operating under the brand …" and in the header.'],
  ['cin', 'CIN', 30, ''],
  ['registeredOffice', 'Registered office address', 400, 'Used for the parties, notices and jurisdiction. Not the company name.'],
  ['letterheadLocation', 'Letterhead location', 100, 'Only the city shown in the header and footer. It is not the registered office.'],
  ['website', 'Website', 100, ''],
  ['founderName', 'Founder name', 100, 'Printed as the person signing for the Company.'],
  ['founderDesignation', 'Founder designation', 100, ''],
  ['referencePrefix', 'Reference prefix', 10, 'Letters and digits at the start of reference numbers.'],
  ['noticesEmail', 'Notices email (optional)', 200, 'Where formal notices to the Company are sent, in addition to the registered office.']
];

// Superadmin only: the legal entity printed on every agreement. Generating stays blocked until it is complete and verified.
const CompanyProfilePanel = ({ onChanged }) => {
  const [values, setValues] = useState(null);
  const [meta, setMeta] = useState({ verified: false, verifiedAt: null });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    agreementAPI.getProfile().then((res) => {
      const d = res.data.data || {};
      setValues(Object.fromEntries(FIELDS.map(([k]) => [k, d[k] || ''])));
      setMeta({ verified: !!d.verified, verifiedAt: d.verifiedAt || null });
    }).catch((e) => toast.error(errorMessage(e, 'Could not load the company details')));
  }, []);

  const save = async (verified) => {
    setBusy(true);
    try {
      const res = await agreementAPI.updateProfile({ ...values, verified });
      const d = res.data.data;
      setMeta({ verified: !!d.verified, verifiedAt: d.verifiedAt || null });
      toast.success(verified ? 'Company details saved and verified' : 'Company details saved. Verify them to allow generating.');
      onChanged();
    } catch (e) {
      const first = e.response?.data?.errors?.[0]?.message;
      toast.error(first || errorMessage(e, 'Could not save'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardBody>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Company details</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">The legal entity printed on every agreement. Only a superadmin can change it.</p>
          </div>
          <div className="flex items-center gap-3">
            <Badge variant={meta.verified ? 'success' : 'warning'} size="sm">{meta.verified ? '✓ Verified' : 'Not verified'}</Badge>
            <button type="button" className="btn btn-secondary !py-1 !text-sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Edit'}</button>
          </div>
        </div>
        {open && values && (
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); save(false); }}>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {FIELDS.map(([key, label, max, help]) => (
                <div key={key} className={key === 'registeredOffice' ? 'md:col-span-2' : ''}>
                  <label htmlFor={`cp-${key}`} className="label !mb-1 !text-xs">{label}</label>
                  <input id={`cp-${key}`} className="input !py-2 !text-sm" maxLength={max} value={values[key]} onChange={(e) => setValues({ ...values, [key]: e.target.value })} aria-describedby={help ? `cp-${key}-help` : undefined} />
                  {help && <p id={`cp-${key}-help`} className="mt-1 text-xs text-gray-500 dark:text-gray-400">{help}</p>}
                </div>
              ))}
            </div>
            <p className="text-xs text-gray-600 dark:text-gray-300">Check every value against the incorporation documents before verifying. Saving without verifying clears an earlier verification.</p>
            <div className="flex justify-end gap-3">
              <button type="submit" className="btn btn-secondary" disabled={busy}>Save</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save(true)}>Save and mark verified</button>
            </div>
          </form>
        )}
      </CardBody>
    </Card>
  );
};

export default CompanyProfilePanel;
