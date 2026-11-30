/**
 * security/main — one fixed document, not the records collection. Holds only the PIN salt +
 * verifier (never the PIN or the derived key) plus whether biometric unlock is enrolled on
 * some device. The server accepts only those four fields (functions/api, SECURITY_KEYS).
 *
 * Kept separate from repo.jsx's records: this doc isn't part of the record envelope (no
 * type/title/tags/etc.), it's account-level like the sign-in itself.
 */
import { getDocument, setDocument } from './cloud';

export function getSecurityDoc() {
  return getDocument('security', 'main');
}

export async function setSecurityDoc(data) {
  await setDocument('security', 'main', data, { merge: true });
}
