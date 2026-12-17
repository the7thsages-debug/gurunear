import multer from 'multer';
import crypto from 'crypto';
import mongoose from 'mongoose';

const IMAGES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const VIDEOS = { 'video/mp4': '.mp4', 'video/webm': '.webm' };

// Free Atlas clusters hold 512 MB in total (accounts, plans AND media), so uploads are kept small
// and refused once media reaches MAX_MEDIA_MB. All three are adjustable with environment variables.
const MAX_IMAGE_MB = Number(process.env.MAX_IMAGE_MB) || 2;
const MAX_VIDEO_MB = Number(process.env.MAX_VIDEO_MB) || 15;
const MAX_MEDIA_MB = Number(process.env.MAX_MEDIA_MB) || 350;

let usageCache = { at: 0, bytes: 0 };
async function mediaBytes() {
  if (Date.now() - usageCache.at < 30000) return usageCache.bytes;
  const [row] = await mongoose.connection.db.collection('media.files')
    .aggregate([{ $group: { _id: null, bytes: { $sum: '$length' } } }]).toArray();
  usageCache = { at: Date.now(), bytes: row?.bytes || 0 };
  return usageCache.bytes;
}

function gridStorage(allowed) {
  return {
    async _handleFile(req, file, callback) {
      try {
        if ((await mediaBytes()) >= MAX_MEDIA_MB * 1024 * 1024) {
          file.stream.resume(); // discard the incoming data
          return callback(Object.assign(new Error('Storage is full right now. Please try again later.'), { status: 507, expose: true }));
        }
      } catch (error) {
        file.stream.resume();
        return callback(error);
      }
      const extension = allowed[file.mimetype];
      const filename = `${crypto.randomUUID()}${extension}`;
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
      const upload = bucket.openUploadStream(filename, {
        metadata: { owner: String(req.user._id), contentType: file.mimetype }
      });
      let completed = false;
      const finish = (error, info) => {
        if (completed) return;
        completed = true;
        callback(error, info);
      };
      const abort = (error) => {
        upload.abort().catch(() => {}); // removes any chunks already written
        finish(error);
      };
      file.stream.once('error', abort);
      // multer's size limit truncates the stream: stop and clean up instead of leaving a half-written file.
      file.stream.once('limit', () => abort(Object.assign(new Error('That file is too large.'), { code: 'LIMIT_FILE_SIZE' })));
      file.stream.once('close', () => { if (file.stream.truncated) abort(Object.assign(new Error('That file is too large.'), { code: 'LIMIT_FILE_SIZE' })); });
      upload.once('error', finish);
      upload.once('finish', () => {
        if (upload.length <= 0) {
          bucket.delete(upload.id).then(
            () => finish(Object.assign(new Error('The uploaded file is empty.'), { status: 400 })),
            finish
          );
          return;
        }
        usageCache.at = 0; // refresh the usage figure on the next upload
        finish(null, {
          id: upload.id,
          filename,
          url: `/api/media/${upload.id}`,
          size: upload.length
        });
      });
      file.stream.pipe(upload);
    },
    _removeFile(_req, file, callback) {
      if (!file.id) return callback(null);
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
      bucket.delete(new mongoose.Types.ObjectId(file.id)).then(() => callback(null), callback);
    }
  };
}

function make(allowed, maxMB, label, files = 1) {
  return multer({
    storage: gridStorage(allowed),
    fileFilter: (_req, file, cb) =>
      allowed[file.mimetype] ? cb(null, true) : cb(Object.assign(new Error(`Only ${label} files are allowed.`), { status: 400 })),
    limits: { fileSize: maxMB * 1024 * 1024, files },
  });
}

export const image = make(IMAGES, MAX_IMAGE_MB, 'JPG, PNG or WebP', 10);
export const video = make(VIDEOS, MAX_VIDEO_MB, 'MP4 or WebM');
export const uploadLimits = { MAX_IMAGE_MB, MAX_VIDEO_MB, MAX_MEDIA_MB };

export async function removeFile(url) {
  const match = /^\/api\/media\/([a-f\d]{24})$/i.exec(String(url || ''));
  if (!match) return;
  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
  await bucket.delete(new mongoose.Types.ObjectId(match[1]));
}
