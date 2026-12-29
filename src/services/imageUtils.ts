const MAX_DIMENSION = 640;
const MAX_BASE64_CHARS = 260_000;

export async function compressImageToBase64(file: File, quality = 0.65): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Formato de imagen inválido.'));
    image.src = dataUrl;
  });

  let { width, height } = img;
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    if (width >= height) {
      height = Math.round((height * MAX_DIMENSION) / width);
      width = MAX_DIMENSION;
    } else {
      width = Math.round((width * MAX_DIMENSION) / height);
      height = MAX_DIMENSION;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('El navegador no soporta compresión de imágenes.');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  let q = quality;
  let result = canvas.toDataURL('image/jpeg', q);
  while (result.length > MAX_BASE64_CHARS && q > 0.35) {
    q -= 0.1;
    result = canvas.toDataURL('image/jpeg', q);
  }

  if (result.length > MAX_BASE64_CHARS) {
    throw new Error('La imagen comprimida excede el límite permitido (260 KB). Intenta con una foto más ligera.');
  }

  return result;
}

export function estimateBase64Kb(base64: string): number {
  return Math.round((base64.length * 0.75) / 1024);
}
