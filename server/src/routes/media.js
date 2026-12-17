import { Router } from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';

const router = Router();
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']);

router.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).end();
    const id = new mongoose.Types.ObjectId(req.params.id);
    const db = mongoose.connection.db;
    const file = await db.collection('media.files').findOne({ _id: id });
    const ownerId = file?.metadata?.owner;
    const contentType = file?.metadata?.contentType;
    if (!file || file.length <= 0 || !ownerId || !TYPES.has(contentType)) return res.status(404).end();
    const owner = await User.findOne({ _id: ownerId, role: 'teacher' }).select('_id').lean();
    if (!owner) return res.status(404).end();

    const total = file.length;
    const range = req.headers.range;
    let start = 0;
    let end = total - 1;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) {
        res.set('Content-Range', `bytes */${total}`);
        return res.status(416).end();
      }
      if (!match[1]) {
        const suffix = Number(match[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) {
          res.set('Content-Range', `bytes */${total}`);
          return res.status(416).end();
        }
        start = Math.max(0, total - suffix);
      } else {
        start = Number(match[1]);
        if (match[2]) end = Number(match[2]);
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= total || end < start) {
        res.set('Content-Range', `bytes */${total}`);
        return res.status(416).end();
      }
      end = Math.min(end, total - 1);
      res.status(206);
      res.set('Content-Range', `bytes ${start}-${end}/${total}`);
    }

    res.set({
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
      'Content-Length': String(end - start + 1),
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff'
    });
    const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: 'media' });
    const stream = bucket.openDownloadStream(id, { start, end: end + 1 });
    stream.on('error', next);
    stream.pipe(res);
  } catch (error) {
    next(error);
  }
});

export default router;
