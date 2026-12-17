import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    role: { type: String, enum: ['student', 'teacher'], required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    isGuest: { type: Boolean, default: false },
    passwordHash: String,

    // Information page
    name: { type: String, trim: true },
    country: String,
    state: String,
    district: String,
    region: String,
    board: String,
    stream: String,
    subject: String, // teachers only

    // Teacher portfolio
    phone: String,
    about: String,
    centre: String,
    monthly: { type: Number, min: 0 },
    entry: { type: Number, min: 0 },
    mapQuery: String,
    cardPhoto: String,
    gallery: [String],
    videos: [{ title: String, url: String }],
    platformRating: { type: Number, min: 0, max: 5, default: 4.5 }, // the rating given by GuruNear

    onboarded: { type: Boolean, default: false },
    setupDone: { type: Boolean, default: false },
  },
  { timestamps: true }
);
schema.index({ role: 1, setupDone: 1, subject: 1, board: 1 });
schema.index({ role: 1, setupDone: 1, country: 1, state: 1, district: 1, region: 1 });
schema.index({ role: 1, setupDone: 1, monthly: 1 });

export default mongoose.model('User', schema);
