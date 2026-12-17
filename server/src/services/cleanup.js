import mongoose from 'mongoose';
import User from '../models/User.js';
import StudyPlan from '../models/StudyPlan.js';
import Review from '../models/Review.js';

// Anonymous guest sessions are unrecoverable once their 7-day token expires (see README),
// so keeping them only fills the free 512 MB Atlas cluster. Remove stale ones, with their data.
const GUEST_MAX_AGE_DAYS = Number(process.env.GUEST_MAX_AGE_DAYS) || 14;

export async function cleanupGuests() {
  const cutoff = new Date(Date.now() - GUEST_MAX_AGE_DAYS * 24 * 60 * 60 * 1000);
  const stale = await User.find({ isGuest: true, updatedAt: { $lt: cutoff } })
    .select('_id cardPhoto gallery videos')
    .limit(200)
    .lean();
  if (!stale.length) return 0;

  const ids = stale.map((u) => u._id);
  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
  const mediaIds = stale
    .flatMap((u) => [u.cardPhoto, ...(u.gallery || []), ...(u.videos || []).map((v) => v.url)])
    .map((url) => /^\/api\/media\/([a-f\d]{24})$/i.exec(String(url || ''))?.[1])
    .filter(Boolean);
  for (const id of mediaIds) {
    await bucket.delete(new mongoose.Types.ObjectId(id)).catch(() => {}); // already gone is fine
  }
  await Promise.all([
    StudyPlan.deleteMany({ user: { $in: ids } }),
    Review.deleteMany({ $or: [{ author: { $in: ids } }, { teacher: { $in: ids } }] }),
  ]);
  const result = await User.deleteMany({ _id: { $in: ids }, isGuest: true });
  return result.deletedCount;
}

export function startCleanupJob() {
  const run = () => cleanupGuests()
    .then((n) => { if (n) console.log(`Cleaned up ${n} stale guest account(s).`); })
    .catch((error) => console.error('Guest cleanup failed:', error.message));
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, 24 * 60 * 60 * 1000).unref();
}
