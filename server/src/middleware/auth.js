import jwt from 'jsonwebtoken';
import User from '../models/User.js';

export const sign = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '7d' });

export async function requireAuth(req, res, next) {
  let id;
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    ({ id } = jwt.verify(token, process.env.JWT_SECRET));
  } catch {
    return res.status(401).json({ message: 'Your private session has expired. Start a new session.' });
  }
  try {
    const user = await User.findById(id);
    if (!user) return res.status(401).json({ message: 'Your private session has expired. Start a new session.' });
    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

export const requireRole = (role) => (req, res, next) =>
  req.user.role === role ? next() : res.status(403).json({ message: `Only ${role}s can do this.` });

export function publicUser(u) {
  const o = u.toObject ? u.toObject() : { ...u };
  delete o.passwordHash;
  if (o.isGuest) delete o.email;
  return o;
}
