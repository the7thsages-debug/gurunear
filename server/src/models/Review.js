import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String, required: true },
    rating: { type: Number, min: 1, max: 5, required: true },
    text: { type: String, required: true, maxlength: 600 },
  },
  { timestamps: true }
);
schema.index({ teacher: 1, author: 1 }, { unique: true }); // one review per person, editable

export default mongoose.model('Review', schema);
