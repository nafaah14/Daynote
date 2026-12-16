/** Saving and sharing a PDF from the browser. */

export const pdfName = (title) => `${(title || 'Canvas').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Canvas'}.pdf`;

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function canShareFile(blob, name) {
  try {
    return !!navigator.canShare?.({ files: [new File([blob], name, { type: blob.type || 'application/pdf' })] });
  } catch {
    return false;
  }
}

/** The phone's share sheet with the file. False when it can't (then download instead). */
export async function shareBlob(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/pdf' });
  if (!navigator.canShare?.({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file], title: name });
  } catch (e) {
    if (e?.name !== 'AbortError') throw e;
  }
  return true;
}
