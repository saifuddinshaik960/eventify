export const MAX_IMAGE_CHARS = 2_500_000;

/**
 * Resizes an image File in the browser to ~900px max dimension JPEG data URL.
 */
export function shrinkImageToJpeg(file, maxDim = 900, quality = 0.75) {
  return new Promise((resolve, reject) => {
    if (!file || !String(file.type || '').startsWith('image/')) {
      reject(new Error('Please select a JPG, PNG, or WebP image file.'));
      return;
    }

    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const longest = Math.max(img.width, img.height) || 1;
        const scale = Math.min(1, maxDim / longest);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Could not process image in this browser.');
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (dataUrl.length > MAX_IMAGE_CHARS) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.5);
        }
        if (dataUrl.length > MAX_IMAGE_CHARS) {
          throw new Error('Image is still too large after resizing. Try a smaller photo.');
        }
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read this image. Use a JPG, PNG, or WebP photo.'));
    };

    img.src = url;
  });
}
