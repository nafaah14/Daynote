/**
 * Transaction SMS sent from the phone (functions/_lib/phoneSms.js): what waits for review, and
 * the phone key the automation on the phone sends with each message.
 */
import { api } from './db/cloud';

export const PHONE_SMS_URL = '/api/finance/sms';

/** [{ id, text, from, receivedAt }] — messages not reviewed yet. */
export const waitingPhoneSms = async () => (await api(PHONE_SMS_URL)).messages;

/** Reviewed: added to Finance or set aside. */
export const markPhoneSmsTaken = (ids) => api(`${PHONE_SMS_URL}/taken`, { method: 'POST', body: { ids } });

/** [{ at, result, text, masked, contentType, length, firstAt, reviewedAt }] — newest first, 30 days. */
export const phoneSmsLog = async () => (await api(`${PHONE_SMS_URL}/log`)).log;

/** Clear History; messages waiting for review stay. */
export const clearPhoneSmsLog = () => api(`${PHONE_SMS_URL}/log`, { method: 'DELETE' });

/** { createdAt, lastUsedAt, lastResult } or null. */
export const phoneKeyInfo = async () => (await api('/api/finance/phone-key')).key;

/** A new key (the old one stops working). Returned once — the server keeps only its hash. */
export const makePhoneKey = async () => (await api('/api/finance/phone-key', { method: 'POST', body: {} })).key;

export const removePhoneKey = () => api('/api/finance/phone-key', { method: 'DELETE' });
