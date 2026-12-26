export const maxReplyMediaBytes = 16_000_000;
export const maxReplyCaptionLength = 1024;
export const docxMimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const mediaLimits = {
  image: 5 * 1024 * 1024,
  document: 10 * 1024 * 1024,
  audio: maxReplyMediaBytes,
  video: maxReplyMediaBytes
};

const replyMediaTypes = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
  '.docx': docxMimeType,
  '.aac': 'audio/aac',
  '.amr': 'audio/amr',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.3gp': 'video/3gpp',
  '.mp4': 'video/mp4'
};

export const replyMediaAccept = Object.keys(replyMediaTypes).join(',');

export function getReplyMediaFormat(filename) {
  const extension = filename.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase();
  const mimeType = replyMediaTypes[extension];
  if (!mimeType) return null;
  const mediaType = mimeType.startsWith('application/') ? 'document' : mimeType.split('/')[0];
  return { extension, mimeType, mediaType, maxBytes: mediaLimits[mediaType] };
}
