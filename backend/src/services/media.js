import { v2 as cloudinary } from 'cloudinary';

/**
 * Configures optional Cloudinary media storage; falls back cleanly to data URLs
 * when Cloudinary credentials are not configured in local/test environments.
 */
export function createMediaService({
  cloudinaryUrl = process.env.CLOUDINARY_URL || '',
  cloudName = process.env.CLOUDINARY_CLOUD_NAME || '',
  apiKey = process.env.CLOUDINARY_API_KEY || '',
  apiSecret = process.env.CLOUDINARY_API_SECRET || '',
  uploader = null,
} = {}) {
  const hasExplicitConfig = Boolean(cloudName && apiKey && apiSecret);
  const enabled = Boolean(uploader || cloudinaryUrl || hasExplicitConfig);

  let activeUploader = uploader;
  if (!activeUploader && enabled) {
    if (hasExplicitConfig) {
      cloudinary.config({
        cloud_name: cloudName,
        api_key: apiKey,
        api_secret: apiSecret,
        secure: true,
      });
    } else if (cloudinaryUrl) {
      cloudinary.config({
        secure: true,
      });
    }
    activeUploader = cloudinary.uploader;
  }

  async function uploadImage(dataUrl, { folder }) {
    if (!dataUrl || typeof dataUrl !== 'string') {
      return { url: null, public_id: null };
    }
    if (!enabled || !activeUploader) {
      return { url: dataUrl, public_id: null };
    }

    const result = await activeUploader.upload(dataUrl, {
      folder,
      resource_type: 'image',
    });

    if (!result?.secure_url) {
      throw new Error('Media upload did not return a secure_url');
    }

    return {
      url: result.secure_url,
      public_id: result.public_id || null,
    };
  }

  return {
    enabled,
    uploadCoverImage(dataUrl) {
      return uploadImage(dataUrl, { folder: 'eventify/covers' });
    },
    uploadIdCardImage(dataUrl) {
      return uploadImage(dataUrl, { folder: 'eventify/id-cards' });
    },
  };
}
