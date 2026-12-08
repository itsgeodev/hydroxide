import {
  IMAGE_MIME_TYPES,
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_IMAGES_PER_REQUEST,
  MAX_IMAGE_FILE_BYTES,
  imageAttachmentName,
} from '../../shared/chat-images.js';

const IMAGE_DIMENSIONS = [1600, 1000];
const MAX_DATA_LENGTH = Math.ceil(MAX_CHAT_IMAGE_BYTES / 3) * 4 + 'data:image/jpeg;base64,'.length;

export async function prepareChatImage(file) {
  const name = imageAttachmentName(file.name);
  const mimeType = file.type.toLowerCase();
  const supported = !mimeType || mimeType === 'application/octet-stream'
    ? /\.(png|jpe?g|webp|gif|avif)$/i.test(name)
    : IMAGE_MIME_TYPES.includes(mimeType);
  if (!supported)
    throw new Error(`${name} must be a PNG, JPEG, WebP, GIF, or AVIF image.`);
  if (file.size > MAX_IMAGE_FILE_BYTES)
    throw new Error(`${name} exceeds the 20 MB file limit.`);
  const bitmap = await file.arrayBuffer()
    .then((bytes) => createImageBitmap(new Blob([bytes], { type: mimeType })))
    .catch(() => {
      throw new Error(`Could not open ${name}. Choose a readable image file.`);
    });
  const canvas = document.createElement('canvas');
  try {
    const context = canvas.getContext('2d');
    const longestSide = Math.max(bitmap.width, bitmap.height);
    for (const dimension of IMAGE_DIMENSIONS) {
      const scale = Math.min(1, dimension / longestSide);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      if (mimeType === 'image/png') {
        const dataUrl = canvas.toDataURL('image/png');
        if (dataUrl !== 'data:,' && dataUrl.length <= MAX_DATA_LENGTH)
          return { id: crypto.randomUUID(), name, dataUrl };
      }
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      let dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      if (dataUrl.length > MAX_DATA_LENGTH)
        dataUrl = canvas.toDataURL('image/jpeg', 0.65);
      if (dataUrl !== 'data:,' && dataUrl.length <= MAX_DATA_LENGTH)
        return { id: crypto.randomUUID(), name, dataUrl };
    }
    throw new Error(`Could not prepare ${name}. Try a smaller image.`);
  } finally {
    bitmap.close();
  }
}

export async function loadConversationImages(history, readImage, freshImages = []) {
  const latestIds = new Set(history.at(-1)?.attachments?.map((image) => image.id));
  const imageIds = [...new Set(history.slice().reverse().flatMap((message) =>
    (message.attachments || []).map((image) => image.id),
  ))].slice(0, MAX_CHAT_IMAGES_PER_REQUEST);
  const fresh = new Map(freshImages.map((image) => [image.id, image]));
  const entries = await Promise.all(imageIds.map(async (id) => {
    const image = fresh.get(id) || await readImage(id);
    if (!image?.dataUrl && latestIds.has(id))
      throw new Error('An image attached to this message could not be read.');
    return [id, image?.dataUrl];
  }));
  return new Map(entries.filter(([, dataUrl]) => dataUrl));
}
