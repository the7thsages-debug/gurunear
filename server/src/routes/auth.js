import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import User from '../models/User.js';
import { sign, requireAuth, publicUser } from '../middleware/auth.js';

const r = Router();
const ROLES = ['student', 'teacher'];
const session = (u) => ({ token: sign(u), user: publicUser(u) });
const credentials = (body = {}) => {
  const email = String(body.email || '').trim().toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'Enter a valid email address.' };
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    return { error: 'Password must be 72 bytes or fewer.' };
  }
  return { email, password };
};
const guestSessionLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many new sessions. Please wait and try again.' }
});

r.post('/register', async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { email, password, error } = credentials(body);
    if (error) return res.status(400).json({ message: error });
    if (!ROLES.includes(body.role)) return res.status(400).json({ message: 'Choose student or teacher.' });
    if (password.length < 8) return res.status(400).json({ message: 'Choose a password with at least 8 characters.' });

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({ email, passwordHash, role: body.role });
    res.status(201).json(session(user));
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'An account with this email already exists. Sign in instead.' });
    next(error);
  }
});

r.post('/login', async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { email, password, error } = credentials(body);
    if (error) return res.status(400).json({ message: error });
    if (!password) return res.status(400).json({ message: 'Enter your password.' });

    const user = await User.findOne({ email });
    if (!user || user.isGuest || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ message: 'Email or password is incorrect.' });
    }
    if (body.role !== user.role) {
      return res.status(403).json({ message: `This account is registered as a ${user.role}. Choose the ${user.role} option to continue.` });
    }
    res.json(session(user));
  } catch (error) {
    next(error);
  }
});

r.post('/guest', guestSessionLimit, async (req, res, next) => {
  try {
    const { role } = req.body;
    if (!ROLES.includes(role)) return res.status(400).json({ message: 'Choose student or teacher.' });
    const user = await User.create({
      role,
      email: `guest-${randomUUID()}@anonymous.invalid`,
      isGuest: true
    });
    res.status(201).json(session(user));
  } catch (error) {
    next(error);
  }
});

r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

// Information page for both roles
r.put('/profile', requireAuth, async (req, res, next) => {
  try {
    const u = req.user;
    const fields = ['name', 'country', 'state', 'district', 'board', 'stream'];
    if (u.role === 'teacher') fields.push('subject');
    for (const f of fields) {
      const v = String(req.body[f] || '').trim();
      if (!v) return res.status(400).json({ message: `Please fill in: ${f}.` });
      u[f] = v.slice(0, 80);
    }
    u.region = String(req.body.region || '').trim().slice(0, 80);
    u.onboarded = true;
    await u.save();
    res.json({ user: publicUser(u) });
  } catch (e) { next(e); }
});

export default r;
