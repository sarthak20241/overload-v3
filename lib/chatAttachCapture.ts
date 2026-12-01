/**
 * The Drona chat paperclip's native side: a photo from the camera or the
 * gallery (made ready like a meal photo: one JPEG at the upload size, turned
 * upright), or a PDF from the phone's own file picker. Rules and caps are in
 * lib/chatAttach.ts.
 *
 * No permission message of ours goes before the phone's: the gallery and
 * the file picker need none, and the camera asks the phone directly.
 */

import { File } from 'expo-file-system';
import { requireOptionalNativeModule } from 'expo-modules-core';

import { base64Bytes, type PendingChatFile } from '@/lib/chatAttach';
import { canPickPhoto, discardShots, pickPhotoFrom } from '@/lib/foodPhotoCapture';

export { CameraDeniedError } from '@/lib/foodPhotoCapture';

let seq = 0;
const nextId = () => `f${Date.now()}_${seq++}`;

type DocPicker = typeof import('expo-document-picker');
let docModule: DocPicker | null | undefined;
/** The file picker, or null on a binary without it. An OTA can reach any
 *  binary, so the native side is asked first (null, not a throw). */
function loadDocPicker(): DocPicker | null {
  if (docModule !== undefined) return docModule;
  if (!requireOptionalNativeModule('ExpoDocumentPicker')) return (docModule = null);
  try {
    docModule = require('expo-document-picker') as DocPicker;
  } catch {
    docModule = null;
  }
  return docModule;
}

/** This binary can take or choose a photo (expo-image-picker: builds after
 *  1.0.6). */
export function canAttachPhoto(): boolean {
  return canPickPhoto();
}

/** This binary can choose a PDF. */
export function canAttachPdf(): boolean {
  return loadDocPicker() !== null;
}

/** One photo, or null when the user closed the picker. */
export async function attachPhoto(source: 'camera' | 'library'): Promise<PendingChatFile | null> {
  const shot = await pickPhotoFrom(source);
  if (!shot) return null;
  return { id: nextId(), kind: 'image', media_type: 'image/jpeg', data: shot.data, bytes: base64Bytes(shot.data), uri: shot.uri };
}

/** One PDF, or null when the user closed the picker. */
export async function attachPdf(): Promise<PendingChatFile | null> {
  const picker = loadDocPicker();
  if (!picker) return null;
  const res = await picker.getDocumentAsync({
    type: 'application/pdf',
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (res.canceled || !res.assets?.[0]) return null;
  const asset = res.assets[0];
  const data = await new File(asset.uri).base64();
  return {
    id: nextId(),
    kind: 'pdf',
    media_type: 'application/pdf',
    data,
    bytes: base64Bytes(data),
    uri: asset.uri,
    name: asset.name || 'Document.pdf',
  };
}

/** Remove local copies once they are no longer needed (a removed chip). */
export function discardChatFiles(files: { uri: string }[]): void {
  discardShots(files);
}
