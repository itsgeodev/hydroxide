export const MAX_CHAT_IMAGES_PER_MESSAGE = 4;
export const MAX_CHAT_IMAGES_PER_REQUEST = 8;
export const MAX_CHAT_IMAGE_BYTES = 768 * 1024;
export const MAX_CHAT_REQUEST_BYTES = 16 * 1024 * 1024;
export const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024;
export const IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
];

export function readImageDataUrl(dataUrl, maxBytes = MAX_IMAGE_FILE_BYTES) {
  if (typeof dataUrl !== 'string') throw new Error('The image file is invalid.');
  const oversized = () =>
    new Error(maxBytes === MAX_IMAGE_FILE_BYTES
      ? 'An image exceeds the 20 MB file limit.'
      : 'An attachment exceeds the 768 KB image limit.');
  if (dataUrl.length > Math.ceil(maxBytes / 3) * 4 + 32) throw oversized();
  const match = /^data:(image\/(?:png|jpeg|webp|gif|avif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match || match[2].length % 4 === 1 || (match[2].endsWith('=') && match[2].length % 4 !== 0))
    throw new Error('Images must be raster image files with valid base64 data.');
  const [, mimeType, data] = match;
  const bytes = Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  if (bytes > maxBytes) throw oversized();

  const prefix = atob(data.slice(0, 64));
  const starts = (signature) => signature.every((byte, index) => prefix.charCodeAt(index) === byte);
  const matchesType = {
    'image/png': () => starts([137, 80, 78, 71, 13, 10, 26, 10]),
    'image/jpeg': () => starts([255, 216, 255]),
    'image/webp': () => prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP',
    'image/gif': () => /^GIF8[79]a/.test(prefix),
    'image/avif': () => prefix.slice(4, 8) === 'ftyp' && /avif|avis/.test(prefix.slice(8, 32)),
  };
  if (!matchesType[mimeType]())
    throw new Error('The image data does not match its raster file type.');
  return { mimeType, data };
}

export function imageAttachmentName(name) {
  return (typeof name === 'string' && name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160)) || 'Image';
}

export function normalizeImageAttachments(input) {
  if (!Array.isArray(input) || input.length > MAX_CHAT_IMAGES_PER_MESSAGE)
    throw new Error('The image attachments in this workspace are invalid.');
  const ids = new Set();
  return input.map((attachment) => {
    if (typeof attachment?.id !== 'string' || !/^[\w-]{1,100}$/.test(attachment.id) || ids.has(attachment.id))
      throw new Error('An image attachment in this workspace is invalid or duplicated.');
    ids.add(attachment.id);
    return { id: attachment.id, name: imageAttachmentName(attachment.name) };
  });
}
