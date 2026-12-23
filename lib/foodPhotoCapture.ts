/**
 * A captured meal photo, made ready to send (lib/foodPhoto has the rules).
 *
 * One JPEG pass: the camera's photo is decoded to an Image with its
 * orientation applied (Photo.toImageAsync), redrawn at the upload size, and
 * encoded once at PHOTO_JPEG_QUALITY. The redraw is done even when the photo
 * is already small, because drawing is what bakes the orientation into the
 * pixels: a model reading a sideways photo reads it worse, and an EXIF flag
 * alone may not be honoured.
 *
 * A photo from the gallery (pickPhoto) goes through the same resize and
 * encode. It comes from the phone's own picker, which needs no permission
 * and hands over only the one photo the user chose.
 */

import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { loadImage, type Image as NitroImage } from 'react-native-nitro-image';
import type { Photo } from 'react-native-vision-camera';

import {
  centerDistanceM, fitLongEdge, PHOTO_JPEG_QUALITY, PHOTO_PICK_QUALITY, photoScaleFrom, pickedPhoto,
  type PhotoScale, type PhotoShot,
} from '@/lib/foodPhoto';

type ImagePicker = typeof import('expo-image-picker');

let pickerModule: ImagePicker | null | undefined;
/** The gallery picker, or null on a binary built before it was added. Asked
 *  of the native side first (null, not a throw): an OTA can reach a binary
 *  without the module, and there the gallery button is simply not shown. */
export function loadPicker(): ImagePicker | null {
  if (pickerModule !== undefined) return pickerModule;
  if (!requireOptionalNativeModule('ExponentImagePicker')) return (pickerModule = null);
  try {
    pickerModule = require('expo-image-picker') as ImagePicker;
  } catch {
    pickerModule = null;
  }
  return pickerModule;
}

/** This binary can pick a photo from the gallery. */
export function canPickPhoto(): boolean {
  return loadPicker() !== null;
}

/**
 * The photo's real-world scale from its depth data, or null. Only a sensor
 * that measures in metres counts (accuracy "absolute": LiDAR); a two-camera
 * depth map is relative and would be a wrong number said with confidence.
 * Never throws: scale is a hint, and a photo without one is still a photo.
 */
export async function readPhotoScale(photo: Photo): Promise<PhotoScale | null> {
  try {
    const depth = photo.depth;
    if (!depth || !depth.isValid || depth.depthDataAccuracy !== 'absolute') return null;
    const metres = depth.pixelFormat === 'depth-32-bit' ? depth : await depth.convertAsync('depth-32-bit');
    try {
      const values = new Float32Array(metres.getDepthData());
      const distance = centerDistanceM(values, metres.width, metres.height, Math.floor(metres.bytesPerRow / 4));
      const cal = photo.calibrationData ?? depth.cameraCalibrationData;
      const lens = cal
        ? { matrix: cal.cameraIntrinsicMatrix, width: cal.intrinsicMatrixReferenceDimensions.width, height: cal.intrinsicMatrixReferenceDimensions.height }
        : null;
      return photoScaleFrom(distance, lens);
    } finally {
      if (metres !== depth) metres.dispose();
    }
  } catch {
    return null;
  }
}

/** An Image redrawn at the upload size and encoded once. Does not dispose
 *  the image it is given. */
async function shotFromImage(image: NitroImage, scale: PhotoScale | null): Promise<PhotoShot> {
  const size = fitLongEdge(image.width, image.height);
  if (!size) throw new Error('empty photo');
  const small = await image.resizeAsync(size.width, size.height);
  try {
    const path = await small.saveToTemporaryFileAsync('jpg', PHOTO_JPEG_QUALITY);
    const uri = path.startsWith('file://') ? path : `file://${path}`;
    try {
      const data = await new File(uri).base64();
      return { media_type: 'image/jpeg', data, uri, width: small.width, height: small.height, ...(scale ? { scale } : {}) };
    } catch (e) {
      // The file is written but will never be a shot: remove it here.
      discardShots([{ uri }]);
      throw e;
    }
  } finally {
    small.dispose();
  }
}

export async function preparePhoto(photo: Photo): Promise<PhotoShot> {
  // Before the photo is disposed below.
  const scale = await readPhotoScale(photo);
  // The photo is disposed however this ends, a failed decode included.
  let image: Awaited<ReturnType<Photo['toImageAsync']>>;
  try {
    image = await photo.toImageAsync();
  } catch (e) {
    photo.dispose();
    throw e;
  }
  try {
    return await shotFromImage(image, scale);
  } finally {
    image.dispose();
    photo.dispose();
  }
}

/**
 * One photo from the gallery, made ready like a camera shot. null when the
 * user closed the picker without choosing. Throws when the chosen file could
 * not be read. The picker's own copy of the photo is removed either way: only
 * our resized file is kept, and that goes when the meal is sent or dropped.
 */
export async function pickPhoto(): Promise<PhotoShot | null> {
  if (canPickPhoto()) return pickPhotoFrom('library');
  const result = await DocumentPicker.getDocumentAsync({
    type: 'image/*', copyToCacheDirectory: true, multiple: false,
  });
  const asset = result.canceled ? undefined : result.assets[0];
  return asset ? preparePickedPhoto(asset) : null;
}

/** The phone's camera said no (and the user must turn it on in Settings). */
export class CameraDeniedError extends Error {}

/**
 * One photo from the gallery or the phone's own camera screen (the Drona chat
 * paperclip), made ready like a camera shot. The camera asks the phone for
 * permission directly: no message of ours goes before it. null when the user
 * closed the picker without choosing.
 */
export async function pickPhotoFrom(source: 'library' | 'camera'): Promise<PhotoShot | null> {
  const picker = loadPicker();
  if (!picker) return null;
  const options = {
    mediaTypes: ['images'] as ['images'],
    allowsMultipleSelection: false,
    quality: PHOTO_PICK_QUALITY,
    exif: false,
  };
  let result: unknown;
  if (source === 'camera') {
    const perm = await picker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new CameraDeniedError('camera denied');
    result = await picker.launchCameraAsync(options);
  } else {
    result = await picker.launchImageLibraryAsync(options);
  }
  const picked = pickedPhoto(result);
  return picked ? preparePickedPhoto(picked) : null;
}

async function preparePickedPhoto(picked: { uri: string }): Promise<PhotoShot> {
  try {
    const image = await loadImage({ filePath: picked.uri });
    try {
      // No depth data on a stored photo, so no measured scale.
      return { ...(await shotFromImage(image, null)), picked: true };
    } finally {
      image.dispose();
    }
  } finally {
    discardShots([picked]);
  }
}

/** Remove the resized files once they are sent or thrown away. */
export function discardShots(shots: { uri: string }[]): void {
  for (const s of shots) {
    // A kept Retry copy carries no file.
    if (!s.uri) continue;
    try {
      const f = new File(s.uri);
      if (f.exists) f.delete();
    } catch {
      // Best effort: a leftover cache file is not worth an error.
    }
  }
}
