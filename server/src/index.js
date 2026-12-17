import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import path from 'path';
import rateLimit from 'express-rate-limit';
import { fileURLToPath } from 'url';
import auth from './routes/auth.js';
import media from './routes/media.js';
import planner from './routes/planner.js';
import teachers from './routes/teachers.js';
import { aiStatus } from './services/aiProvider.js';
import { startCleanupJob } from './services/cleanup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '../..');
const PORT = process.env.PORT || 5000;
const app = express();
const pages = new Set(['index', 'account', 'info', 'home', 'upload', 'portfolio', 'planner']);
const localFrontendOrigins = new Set(['http://localhost:5500', 'http://127.0.0.1:5500']);
app.set('trust proxy', 1);

if (!process.env.MONGO_URI) throw new Error('MONGO_URI must be configured.');
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set to a secret of at least 32 characters.');
}

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'same-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (process.env.NODE_ENV !== 'production' && localFrontendOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  next();
});
app.use(express.json({ limit: '1mb' }));

const databaseReady = () => mongoose.connection.readyState === 1;

// Always answers (even while the database is down) so Render's health check and port scan succeed.
app.get('/api/health', (_req, res) => res.json({ ok: true, database: databaseReady(), ai: aiStatus().enabled }));

// While the database is unavailable, API calls fail fast with a clear message instead of hanging.
app.use('/api', (_req, res, next) => {
  if (databaseReady()) return next();
  res.set('Retry-After', '10');
  return res.status(503).json({ message: 'The database is not reachable right now. Please try again in a moment.' });
});
// Generous overall limit per IP (auth and AI routes have stricter ones of their own).
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many requests. Please wait a moment and try again.' }
}));
app.use('/api/auth', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many account requests. Please wait and try again.' }
}), auth);
app.use('/api/teachers', teachers);
app.use('/api/planner', planner);
app.use('/api/media', media);
app.use('/api', (_req, res) => res.status(404).json({ message: 'API route not found.' }));

app.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(WEB_ROOT, 'index.html'));
});
app.get('/:page.html', (req, res, next) => {
  if (!pages.has(req.params.page)) return next();
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(WEB_ROOT, `${req.params.page}.html`));
});
app.get('/planner.css', (_req, res) => res.sendFile(path.join(WEB_ROOT, 'planner.css')));
app.get('/planner.js', (_req, res) => res.sendFile(path.join(WEB_ROOT, 'planner.js')));
app.use('/css', express.static(path.join(WEB_ROOT, 'css'), { dotfiles: 'deny', index: false }));
app.use('/js', express.static(path.join(WEB_ROOT, 'js'), { dotfiles: 'deny', index: false }));
app.use('/image', express.static(path.join(WEB_ROOT, 'image'), { dotfiles: 'deny', index: false }));
app.use((_req, res) => res.status(404).send('Page not found.'));

app.use((err, _req, res, _next) => {
  console.error(err.message);
  const isUploadLimit = typeof err.code === 'string' && err.code.startsWith('LIMIT_');
  const status = err.status || (isUploadLimit || err.code === 'LIMIT_FILE_SIZE' ? 400 : 500);
  const message = err.code === 'LIMIT_FILE_SIZE'
    ? 'That file is too large.'
    : isUploadLimit ? 'The upload exceeds the allowed file or field limits.'
      : status >= 500 && !err.expose ? 'The server could not process the request.' : err.message || 'Something went wrong.';
  res.status(status).json({ message });
});

// Start listening immediately, then connect to MongoDB in the background and keep retrying.
// (Exiting on the first failed connection makes Render restart in a loop and hides the real error.)
const server = app.listen(PORT, () => console.log(`GuruNear is listening on port ${PORT}`));

mongoose.set('strictQuery', true);
mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected; the driver will try to reconnect.'));
mongoose.connection.on('reconnected', () => console.log('MongoDB reconnected.'));
mongoose.connection.on('error', (error) => console.error('MongoDB error:', error.message));

async function connectWithRetry(attempt = 1) {
  try {
    await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
      maxPoolSize: 10
    });
    console.log('Connected to MongoDB.');
    startCleanupJob();
  } catch (error) {
    // Typical causes: wrong password, special characters not URL-encoded, or Atlas Network Access
    // not allowing Render (add 0.0.0.0/0 on the free plan).
    console.error(`MongoDB connection attempt ${attempt} failed: ${error.message}`);
    const delay = Math.min(30000, 2000 * attempt);
    setTimeout(() => connectWithRetry(attempt + 1), delay);
  }
}
connectWithRetry();

function shutdown(signal) {
  console.log(`${signal} received, shutting down.`);
  server.close(() => mongoose.connection.close().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));
