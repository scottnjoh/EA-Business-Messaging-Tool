/** iPhones save photos as HEIC, which Windows and Android browsers can't show. */
const isHeic = (f: File) => /^image\/hei[cf]/.test(f.type) || /\.hei[cf]$/i.test(f.name);
/** The longest side. iPhones refuse to draw much more, and it is plenty for a big screen. */
const MOST = 4096;

/**
 * A HEIC photo as a JPEG, which opens everywhere. Only devices that can show HEIC can turn it into
 * something else, and those are the ones that make them. Anything else is sent as it is.
 */
export async function shareablePhoto(file: File): Promise<File> {
  if (!isHeic(file)) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, MOST / Math.max(img.naturalWidth, img.naturalHeight));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const jpeg = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/jpeg', 0.9));
    if (!jpeg?.size || jpeg.type !== 'image/jpeg') return file;
    return new File([jpeg], file.name.replace(/\.hei[cf]$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}
