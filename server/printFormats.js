const images = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);
const office = new Set(['doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp']);

export function attachmentPrintKind(filename) {
  const extension = /\.([a-z0-9]+)$/i.exec(filename || '')?.[1].toLowerCase();
  if (images.has(extension)) return 'image';
  if (extension === 'pdf') return 'pdf';
  if (extension === 'txt' || extension === 'csv') return 'text';
  if (office.has(extension)) return 'office';
  return null;
}
