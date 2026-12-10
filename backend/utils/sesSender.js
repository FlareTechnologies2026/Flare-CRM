const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');

// The only file that knows about Amazon SES.
//
// Credentials come from the SDK's default provider chain (the EC2 instance role in production). No access keys are
// read here or anywhere else. Nothing happens on import: the client is created on the first send.
//
// A BatchSender is: async (emails, idempotencyKey) => BatchResult, where
//   email  = { from, to: [addr], subject, html, text, attachments?: [{ filename, content, contentType }] }
//   result = { kind: 'ok', ids: (string|null)[], rejected: [{ index, message }] }
//          | { kind: 'rate' | 'quota' | 'transient' | 'fatal', message, done?: { ids, rejected, handled } }
// `done` lists the emails of this call that SES already accepted or definitively rejected before sending stopped;
// every email whose index is not in `done.handled` was not sent.

const NOT_CONFIGURED = 'Email sending is not configured (SES_REGION / SES_CONFIGURATION_SET).';
const MAX_MESSAGE = 300;

const env = (name) => String(process.env[name] || '').trim();
const isConfigured = () => Boolean(env('SES_REGION') && env('SES_CONFIGURATION_SET'));

// Emails per second this process sends. Default 5, clamped to 1..50; anything that is not a number is ignored.
function sendRate() {
  const raw = env('SES_SEND_RATE');
  const n = raw === '' ? NaN : Number(raw);
  if (!Number.isFinite(n)) return 5;
  return Math.min(50, Math.max(1, n));
}

let client = null;
let clientRegion = null;
function getClient() {
  const region = env('SES_REGION');
  if (!client || clientRegion !== region) {
    // Standard retry mode: the SDK itself retries throttling and 5xx a few times before we see the error.
    client = new SESv2Client({ region, retryMode: 'standard', maxAttempts: 3 });
    clientRegion = region;
  }
  return client;
}

// Header-like values must never carry CR/LF (header injection).
const oneLine = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
const addressList = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(oneLine).filter(Boolean);
const utf8 = (data) => ({ Data: String(data), Charset: 'UTF-8' });

/** Maps a CRM email object to the input of SES v2 SendEmailCommand. Pure. */
function buildSendInput(email) {
  const destination = { ToAddresses: addressList(email.to) };
  const cc = addressList(email.cc);
  const bcc = addressList(email.bcc);
  if (cc.length) destination.CcAddresses = cc;
  if (bcc.length) destination.BccAddresses = bcc;

  const body = {};
  if (email.html != null && email.html !== '') body.Html = utf8(email.html);
  if (email.text != null && email.text !== '') body.Text = utf8(email.text);

  const simple = { Subject: utf8(oneLine(email.subject)), Body: body };
  if (email.attachments && email.attachments.length) {
    simple.Attachments = email.attachments.map((a) => ({
      FileName: oneLine(a.filename),
      RawContent: Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content == null ? '' : a.content),
      ...(a.contentType ? { ContentType: oneLine(a.contentType) } : {}),
      ContentDisposition: 'ATTACHMENT',
      // Attachments are arbitrary bytes (PDF, CSV, .ics), so always base64 in the MIME part.
      ContentTransferEncoding: 'BASE64'
    }));
  }

  const input = {
    FromEmailAddress: oneLine(email.from),
    Destination: destination,
    Content: { Simple: simple },
    ConfigurationSetName: env('SES_CONFIGURATION_SET')
  };
  const replyTo = addressList(email.replyTo);
  if (replyTo.length) input.ReplyToAddresses = replyTo;
  return input;
}

/** Sends one email. Resolves to { id } (the SES MessageId) or throws the SDK error. */
async function sendOne(email, { client: injected } = {}) {
  const out = await (injected || getClient()).send(new SendEmailCommand(buildSendInput(email)));
  return { id: (out && out.MessageId) || null };
}

const RATE_NAMES = ['TooManyRequestsException', 'ThrottlingException', 'Throttling'];
const FATAL_NAMES = [
  'AccountSuspendedException', 'SendingPausedException', 'MailFromDomainNotVerifiedException', 'NotFoundException',
  'AccessDeniedException', 'UnrecognizedClientException'
];
const TRANSIENT_NAMES = ['InternalFailure', 'InternalServiceErrorException', 'ServiceUnavailable', 'ServiceUnavailableException', 'TimeoutError', 'RequestTimeout', 'RequestTimeoutException'];
const NETWORK_CODES = ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'EPIPE'];
const CREDENTIALS_MESSAGE =
  'Could not get AWS credentials. Check that the EC2 instance has its IAM role attached and that the instance metadata ' +
  'hop limit is 2 (the app runs in a Docker container, which needs the extra hop to reach the role).';

// "Name <a@b.com>" -> "a@b.com"
const bareAddress = (v) => {
  const s = oneLine(v).toLowerCase();
  const m = /<([^>]+)>/.exec(s);
  return m ? m[1].trim() : s;
};

// MessageRejected / BadRequest: is it this recipient's problem, or our sender setup? `email` (optional) is the email
// that was being sent; it is what tells the two apart. When unsure, it is treated as a setup problem (stop and tell).
function rejectionIsRecipients(message, email) {
  const text = message.toLowerCase();
  const from = email ? bareAddress(email.from) : '';
  const fromDomain = from.includes('@') ? from.split('@').pop() : '';
  const recipients = email ? [...addressList(email.to), ...addressList(email.cc), ...addressList(email.bcc)].map(bareAddress) : [];

  if (from && text.includes(from)) return false; // our sender address is named
  if (recipients.some((r) => text.includes(r))) return true; // e.g. sandbox: "Email address is not verified ... lead@x.com"
  if (fromDomain && text.includes(fromDomain)) return false; // our domain is named
  if (/not verified/i.test(message)) return false; // an unverified identity that is not one of the recipients
  return /illegal address|invalid (recipient|to address|address)|recipient address|missing final '@domain'|domain contains illegal|local address contains/i.test(message);
}

/**
 * Classifies an SES / SDK error. Returns { kind, message, perRecipient? }:
 *   quota | rate | fatal | transient, or kind 'rejected' with perRecipient: true for a problem with this recipient only.
 * The message is truncated and never contains credentials or the email body.
 */
function classifySesError(err, email) {
  const e = err || {};
  const name = String(e.name || e.Code || '');
  const code = String(e.code || '');
  const status = (e.$metadata && e.$metadata.httpStatusCode) || e.statusCode || null;
  const message = String(e.message || name || 'Unknown email provider error').slice(0, MAX_MESSAGE);
  const result = (kind, extra = {}) => ({ kind, message, ...extra });

  if (/daily message quota|sending quota exceeded/i.test(message)) return result('quota');
  // SES v2 documents LimitExceededException for SendEmail; treated as a quota (pause and resume later), not a retry loop.
  if (name === 'LimitExceededException') return result('quota');
  if (RATE_NAMES.includes(name) || status === 429 || /maximum sending rate/i.test(message)) return result('rate');

  if (name === 'CredentialsProviderError' || /could not load credentials/i.test(message)) {
    return { kind: 'fatal', message: CREDENTIALS_MESSAGE };
  }
  if (FATAL_NAMES.includes(name)) return result('fatal');

  if (name === 'MessageRejected') {
    return rejectionIsRecipients(message, email) ? result('rejected', { perRecipient: true }) : result('fatal');
  }
  if (name === 'BadRequestException') {
    return rejectionIsRecipients(message, email) ? result('rejected', { perRecipient: true }) : result('fatal');
  }

  if (TRANSIENT_NAMES.includes(name) || NETWORK_CODES.includes(code) || NETWORK_CODES.includes(name)) return result('transient');
  if (status === null || status >= 500) return result('transient');
  // Any other 4xx: a request SES refuses will keep being refused, so stop and tell.
  return result('fatal');
}

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nextSlot = 0; // shared by every batch in this process, so concurrent broadcasts together stay under the rate

/**
 * Sends a chunk of broadcast emails one SendEmail call each, paced to SES_SEND_RATE per second.
 * Stops at the first rate / quota / transient / fatal problem and reports what was already handled.
 */
// `idempotencyKey` is accepted for the BatchSender contract and deliberately unused: SES has no idempotency keys.
// Duplicate sends are prevented by the caller recording every accepted email (see `done`) before it retries.
async function sesBatchSender(emails, idempotencyKey, opts = {}) {
  void idempotencyKey;
  if (!isConfigured()) return { kind: 'fatal', message: NOT_CONFIGURED };

  const sesClient = opts.client || getClient();
  const sleep = opts.sleep || realSleep;
  const rate = sendRate();
  const interval = 1000 / rate;
  const ids = emails.map(() => null);
  const rejected = [];
  const handled = [];
  let next = 0;
  let problem = null;

  const worker = async () => {
    while (!problem && next < emails.length) {
      const i = next++;
      const now = Date.now();
      const wait = nextSlot - now;
      nextSlot = Math.max(now, nextSlot) + interval;
      if (wait > 0) await sleep(wait);
      if (problem) return; // email i was not sent, so it is not in `handled`
      try {
        ids[i] = (await sendOne(emails[i], { client: sesClient })).id;
        handled.push(i);
      } catch (err) {
        const p = classifySesError(err, emails[i]);
        if (p.perRecipient) {
          rejected.push({ index: i, message: p.message });
          handled.push(i);
        } else if (!problem) {
          problem = p;
        }
      }
    }
  };
  const workers = Math.max(1, Math.min(Math.floor(rate), 5, emails.length));
  await Promise.all(Array.from({ length: workers }, worker));

  rejected.sort((a, b) => a.index - b.index);
  if (!problem) return { kind: 'ok', ids, rejected };
  return { kind: problem.kind, message: problem.message, done: { ids, rejected, handled: handled.sort((a, b) => a - b) } };
}

module.exports = { isConfigured, buildSendInput, sendOne, classifySesError, sesBatchSender, NOT_CONFIGURED };
