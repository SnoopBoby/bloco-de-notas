// Reduz imagens antes de cifrar: no máximo 1600 px no lado maior, em WebP (ou JPEG).
// Uma foto de celular de 4 MB costuma cair para 150 a 400 KB.

const MAX_SIDE = 1600;

export async function compressImage(file) {
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') {
    return { mime: file.type, data: await fileToBase64(file) };
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  let blob = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.82));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
  return { mime: blob.type, data: await fileToBase64(blob), width: w, height: h };
}

function fileToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
