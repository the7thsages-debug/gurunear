import { Router } from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Review from '../models/Review.js';
import { requireAuth, requireRole, publicUser } from '../middleware/auth.js';
import { image, video, removeFile } from '../middleware/upload.js';

const r = Router();
const norm = (s) => (s || '').trim().toLowerCase();
const PHONE = /^\+?[0-9 ()-]{7,16}$/;
const CARD = 'name subject region district state country board stream cardPhoto gallery videos centre monthly entry platformRating';
const mine = [requireAuth, requireRole('teacher')];

// Search terms are user input: escape them so they match literally (no invalid-regex 500s, no ReDoS).
const escapeRegex = (value) => String(value).trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const contains = (value) => new RegExp(escapeRegex(value), 'i');
const CARD_PROJECTION = Object.fromEntries(CARD.split(' ').map((field) => [field, 1]));

// A lower-cased, trimmed field expression, for comparing locations in the database.
const lc = (field) => ({ $toLower: { $trim: { input: { $ifNull: [field, ''] } } } });

// Home page: teachers, nearest first. match: 4 = same locality, 3 = district, 2 = state, 1 = country.
// Sorting, rating filter and paging all happen in MongoDB so page 2 really continues page 1.
r.get('/', requireAuth, async (req, res, next) => {
  try {
    const me = req.user;
    const q = { role: 'teacher', setupDone: true };
    if (req.query.subject) q.subject = contains(req.query.subject);
    if (req.query.board) q.board = contains(req.query.board);
    if (req.query.class) q.stream = contains(req.query.class);
    if (req.query.location) {
      const location = contains(req.query.location);
      q.$or = [{ region: location }, { district: location }, { state: location }, { country: location }];
    }
    if (req.query.minFee || req.query.maxFee) {
      q.monthly = {};
      if (req.query.minFee) q.monthly.$gte = Math.max(0, Number(req.query.minFee) || 0);
      if (req.query.maxFee) q.monthly.$lte = Math.max(0, Number(req.query.maxFee) || 0);
    }
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 12));
    const minRating = Math.min(5, Math.max(0, Number(req.query.minRating) || 0));

    const myCountry = norm(me.country);
    const myState = norm(me.state);
    const myDistrict = norm(me.district);
    const myRegion = norm(me.region);
    const sameCountry = { $eq: [lc('$country'), myCountry] };
    const sameState = { $and: [sameCountry, { $eq: [lc('$state'), myState] }] };
    const sameDistrict = { $and: [sameState, { $eq: [lc('$district'), myDistrict] }] };
    const sameRegion = { $and: [sameDistrict, { $eq: [lc('$region'), myRegion] }] };

    const pipeline = [
      { $match: q },
      {
        $addFields: {
          match: {
            $switch: {
              branches: [
                ...(myRegion ? [{ case: sameRegion, then: 4 }] : []),
                { case: sameDistrict, then: 3 },
                { case: sameState, then: 2 },
                { case: sameCountry, then: 1 },
              ],
              default: 0,
            },
          },
          boardMatch: { $eq: [lc('$board'), norm(me.board)] },
        },
      },
      {
        $lookup: {
          from: Review.collection.name,
          localField: '_id',
          foreignField: 'teacher',
          pipeline: [{ $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }],
          as: 'stats',
        },
      },
      {
        $addFields: {
          avgRating: { $round: [{ $ifNull: [{ $first: '$stats.avg' }, 0] }, 1] },
          reviewCount: { $ifNull: [{ $first: '$stats.count' }, 0] },
        },
      },
      ...(minRating ? [{ $match: { avgRating: { $gte: minRating } } }] : []),
      { $sort: { match: -1, boardMatch: -1, platformRating: -1, _id: 1 } },
      {
        $facet: {
          data: [
            { $skip: (page - 1) * limit },
            { $limit: limit },
            { $project: { ...CARD_PROJECTION, match: 1, boardMatch: 1, avgRating: 1, reviewCount: 1 } },
          ],
          total: [{ $count: 'n' }],
        },
      },
    ];
    const [result] = await User.aggregate(pipeline);
    res.set({
      'X-Page': String(page),
      'X-Limit': String(limit),
      'X-Total-Count': String(result?.total?.[0]?.n || 0),
    });
    res.json(result?.data || []);
  } catch (e) { next(e); }
});

// A teacher's own draft portfolio is available only to that authenticated teacher.
r.get('/me', mine, async (req, res, next) => {
  try {
    const reviews = await Review.find({ teacher: req.user._id })
      .sort('-createdAt')
      .select('author authorName rating text createdAt')
      .lean();
    res.json({ teacher: publicUser(req.user), reviews });
  } catch (e) { next(e); }
});

// ---- the logged-in teacher edits their own portfolio ----
r.put('/me', mine, async (req, res, next) => {
  try {
    const u = req.user;
    const { name, subject, centre, about, phone, monthly, entry, mapQuery } = req.body;
    if (name !== undefined) u.name = String(name).trim().slice(0, 80);
    if (subject !== undefined) u.subject = String(subject).trim().slice(0, 60);
    if (centre !== undefined) u.centre = String(centre).trim().slice(0, 100);
    if (about !== undefined) u.about = String(about).trim().slice(0, 3000);
    if (mapQuery !== undefined) u.mapQuery = String(mapQuery).trim().slice(0, 500);
    if (monthly !== undefined) {
      const fee = Number(monthly);
      if (!Number.isFinite(fee) || fee <= 0) return res.status(400).json({ message: 'Enter a monthly fee above 0.' });
      u.monthly = fee;
    }
    if (entry !== undefined) {
      const fee = Number(entry);
      if (!Number.isFinite(fee) || fee < 0) return res.status(400).json({ message: 'Enter an entry fee of 0 or more.' });
      u.entry = fee;
    }
    if (phone !== undefined) {
      const p = String(phone).trim();
      if (p && !PHONE.test(p)) return res.status(400).json({ message: 'Enter a valid phone number.' });
      u.phone = p;
    }
    await u.save();
    res.json({ user: publicUser(u) });
  } catch (e) { next(e); }
});

r.post('/me/card', mine, image.single('photo'), async (req, res, next) => {
  let uploadedUrl;
  let saved = false;
  try {
    if (!req.file) return res.status(400).json({ message: 'Choose a photo first.' });
    uploadedUrl = req.file.url;
    const previousPhoto = req.user.cardPhoto;
    req.user.cardPhoto = uploadedUrl;
    await req.user.save();
    saved = true;
    if (previousPhoto) await removeFile(previousPhoto);
    res.json({ user: publicUser(req.user) });
  } catch (e) {
    if (uploadedUrl && !saved) await removeFile(uploadedUrl).catch((error) => console.error('Could not clean up uploaded photo:', error.message));
    next(e);
  }
});

r.post('/me/gallery', mine, image.array('photos', 10), async (req, res, next) => {
  const uploadedUrls = [];
  let saved = false;
  try {
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ message: 'Choose at least one photo.' });
    uploadedUrls.push(...files.map((file) => file.url));
    if (req.user.gallery.length + files.length > 10) {
      await Promise.all(uploadedUrls.map((url) => removeFile(url)));
      return res.status(400).json({ message: 'You can keep at most 10 sliding photos. Delete one first.' });
    }
    req.user.gallery.push(...uploadedUrls);
    await req.user.save();
    saved = true;
    res.json({ user: publicUser(req.user) });
  } catch (e) {
    if (!saved) await Promise.all(uploadedUrls.map((url) => removeFile(url).catch((error) => console.error('Could not clean up gallery photo:', error.message))));
    next(e);
  }
});

r.delete('/me/gallery', mine, async (req, res, next) => {
  try {
    const { url } = req.body;
    if (!req.user.gallery.includes(url)) return res.status(404).json({ message: 'Photo not found.' });
    req.user.gallery = req.user.gallery.filter((g) => g !== url);
    await req.user.save();
    await removeFile(url);
    res.json({ user: publicUser(req.user) });
  } catch (e) { next(e); }
});

r.post('/me/videos', mine, video.single('video'), async (req, res, next) => {
  let uploadedUrl;
  let saved = false;
  try {
    const title = String(req.body.title || req.file?.originalname?.replace(/\.[^.]+$/, '') || 'Demo class').trim().slice(0, 100);
    if (!req.file) return res.status(400).json({ message: 'Choose a video first.' });
    if (!title) return res.status(400).json({ message: 'Give the demo class a title, such as "Class 10 Physics: Light".' });
    uploadedUrl = req.file.url;
    const previousVideos = req.user.videos.map((item) => item.url);
    req.user.videos = [{ title, url: uploadedUrl }];
    await req.user.save();
    saved = true;
    await Promise.all(previousVideos.map((url) => removeFile(url)));
    res.json({ user: publicUser(req.user) });
  } catch (e) {
    if (uploadedUrl && !saved) {
      await removeFile(uploadedUrl).catch((error) => console.error('Could not clean up uploaded video:', error.message));
    }
    next(e);
  }
});

r.delete('/me/videos/:index', mine, async (req, res, next) => {
  try {
    const v = req.user.videos[Number(req.params.index)];
    if (!v) return res.status(404).json({ message: 'Video not found.' });
    req.user.videos.splice(Number(req.params.index), 1);
    await req.user.save();
    await removeFile(v.url);
    res.json({ user: publicUser(req.user) });
  } catch (e) { next(e); }
});

// Publishes the portfolio so students can see it.
r.post('/me/finish', mine, async (req, res, next) => {
  try {
    const u = req.user;
    if (!u.name || !u.subject || !u.cardPhoto || !u.phone || !u.about ||
        !Number.isFinite(u.monthly) || u.monthly <= 0 || !Number.isFinite(u.entry) || u.entry < 0) {
      return res.status(400).json({ message: 'Complete your name, subject, photo, contact number, bio and valid fees before publishing.' });
    }
    u.setupDone = true;
    await u.save();
    res.json({ user: publicUser(u) });
  } catch (e) { next(e); }
});

// ---- public portfolio (for logged-in users) ----
r.get('/:id', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Teacher not found.' });
    const teacher = await User.findOne({ _id: req.params.id, role: 'teacher', setupDone: true }).select('-passwordHash -email').lean();
    if (!teacher) return res.status(404).json({ message: 'Teacher not found.' });
    const reviews = await Review.find({ teacher: teacher._id }).sort('-createdAt').select('author authorName rating text createdAt').lean();
    const avg = reviews.length ? +(reviews.reduce((s, x) => s + x.rating, 0) / reviews.length).toFixed(1) : 0;
    res.json({ teacher, reviews, avgRating: avg, reviewCount: reviews.length });
  } catch (e) { next(e); }
});

r.post('/:id/reviews', requireAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id) || String(req.user._id) === id) return res.status(400).json({ message: 'You cannot review this profile.' });
    if (!(await User.exists({ _id: id, role: 'teacher', setupDone: true }))) return res.status(404).json({ message: 'Teacher not found.' });
    const rating = Math.round(Number(req.body.rating));
    const text = String(req.body.text || '').trim();
    if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ message: 'Choose a rating from 1 to 5.' });
    if (text.length < 3 || text.length > 600) return res.status(400).json({ message: 'Write between 3 and 600 characters.' });
    await Review.findOneAndUpdate(
      { teacher: id, author: req.user._id },
      { rating, text, authorName: req.user.name || 'Guest' },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

export default r;
