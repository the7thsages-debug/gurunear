import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    profile: { type: mongoose.Schema.Types.Mixed, required: true },
    plan: { type: mongoose.Schema.Types.Mixed, required: true },
    lessons: { type: mongoose.Schema.Types.Mixed, default: {} },
    progress: {
      done: { type: mongoose.Schema.Types.Mixed, default: {} },
      xp: { type: Number, default: 0, min: 0 },
      streak: { type: Number, default: 0, min: 0 },
      lastDay: { type: String, default: '' }
    }
  },
  { timestamps: true }
);

export default mongoose.model('StudyPlan', schema);
