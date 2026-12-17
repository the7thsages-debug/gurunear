# GuruNear

GuruNear is an online teacher-discovery and study-planning application. The Express service serves the website and API from one origin; MongoDB Atlas stores accounts, guest sessions, teacher portfolios, reviews, study plans, lesson content, and uploaded media.

## Deploy to Render and MongoDB Atlas

1. Create a MongoDB Atlas cluster and database user. Configure Atlas Network Access to allow the Render service to connect. Use Render static outbound IPs when available; otherwise, Atlas may require `0.0.0.0/0`, so protect the cluster with a strong database password.
2. Push this project to a GitHub repository and create a Render Blueprint using the root `render.yaml`.
3. Set the Blueprint's `MONGO_URI` to the Atlas connection string. Render generates a strong `JWT_SECRET`.
4. Deploy the service. Render installs the server dependencies and runs `npm start` from `server/`.
5. Check `https://<your-render-service>.onrender.com/api/health`; it should return JSON with `"ok":true` and `"database":true` (and an `"ai"` availability flag).

The site and API share the Render origin. No Live Server, localhost API, or separate planner process is needed. Render's local filesystem is not used for uploads: images and demo videos are stored in MongoDB GridFS.

## Costs

The Render Blueprint selects the **Free** web-service plan, MongoDB Atlas offers the **Free M0** cluster (512 MB), and AI can use Gemini or Groq free-tier access. Keep the Render service and Atlas cluster on their free plans, stay within provider quotas, and do not enable paid features or attach a payment method if the project must remain at $0. Free services can sleep or be temporarily unavailable, and free AI quotas can be exhausted; retry later or use the other configured provider.

The default Render `onrender.com` address does not require buying a domain; do not purchase a custom domain if the project must remain at $0.

## Free AI setup (Gemini and Groq)

AI lesson generation and lesson Q&A use Google Gemini and/or Groq through Node 20's built-in `fetch`; no paid API or extra npm dependency is required. Create a free-tier key from Google AI Studio and/or Groq, then set the key(s) as private Render environment variables. `AI_PROVIDER` selects the preferred provider (`gemini` or `groq`); if both providers are configured, the other is used as a fallback for retryable failures. Gemini defaults to `gemini-3.5-flash-lite`, which is currently listed as free-tier by Google. Groq requires an explicit `GROQ_MODEL`; choose only a model offered to your account's free plan. Keep the provider account on its free plan and do not enable paid billing.

Google may use prompts sent through Gemini's free tier to improve its products. Do not include passwords, contact details, private student/teacher information, or other sensitive data in AI prompts.

Set these Render environment variables:

| Variable | Purpose |
|---|---|
| `MONGO_URI` | Atlas connection string; keep private |
| `JWT_SECRET` | Signing secret (the Blueprint generates one) |
| `AI_PROVIDER` | Preferred free AI provider: `gemini` or `groq` (default: `gemini`) |
| `GEMINI_API_KEY` | Optional Gemini free-tier key |
| `GROQ_API_KEY` | Optional Groq free-tier key |
| `GEMINI_MODEL` | Optional Gemini model override (default: `gemini-3.5-flash-lite`) |
| `GROQ_MODEL` | Required when using Groq; select a model your free plan allows |
| `MAX_IMAGE_MB` | Per-image upload cap; default `2` |
| `MAX_VIDEO_MB` | Per-video upload cap; default `15` |
| `MAX_MEDIA_MB` | Total media storage cap; default `350` |

Set at least one AI key to enable AI. Never put API keys in browser code or commit them to the repository.

## Local server development

Requirements: Node.js 20+ and a MongoDB Atlas database. If you installed Node.js while VS Code was open, restart VS Code so its terminal can find `node` and `npm`.

1. In VS Code, choose **Terminal > Run Task > GuruNear: Install server dependencies** (or run `npm ci` in `server/`).
2. Copy `.env.example` to `.env`; set `MONGO_URI` and a private random `JWT_SECRET` of at least 32 characters. Optionally set a free-tier AI key and provider in the local environment.
3. Choose **Terminal > Run Task > GuruNear: Start local server** (or run `npm run dev` in `server/`), then open `http://localhost:5000`.

To use VS Code Live Server at `http://127.0.0.1:5500`, keep the Express server running in a second terminal. The browser app routes API calls from that local Live Server origin to `http://127.0.0.1:5000`; this requires a working MongoDB connection. The development API only permits the `localhost:5500` and `127.0.0.1:5500` origins.

The application requires a live connection to MongoDB; it does not switch to demo accounts or offline plan storage if the database or AI service is unavailable. The UI displays an error or the explicit AI-disabled status instead.

## Privacy and account security

- Selecting Student or Teacher opens the account page, where users can sign in or create an account. Email addresses are not verified; passwords are hashed on the server. Profile, portfolio, review, and plan queries are scoped to the signed-in account. Existing anonymous guest sessions remain private to the browser that created them.
- The browser stores only the signed session token and minimal profile summary in `localStorage`; account and guest profiles, plans, progress, and media are stored server-side. Account holders can sign in again on another device; anonymous guest sessions cannot be recovered after browser storage is cleared, changing devices, or token expiry.
- GuruNear does not request GPS, read device identifiers, or scan files. A user-selected photo/video is uploaded only after the user picks it. Browser viewport/reduced-motion settings are used locally for layout and animation.
- Student location is stored in the account or guest profile and used server-side to sort nearby teachers; it is not included in teacher listings. Published teacher locations and portfolio details, including the contact number, are visible to other GuruNear visitors.
- “Start over” clears the current browser token and returns to the landing page; it does not delete server-side account or guest data. Guest sessions cannot be restored after clearing browser data, changing devices, starting over, or token expiry.
- Portfolio media is stored in GridFS and served through opaque media URLs. Anyone with a media URL can access that file, so treat published portfolio media as public if its URL is shared.
- The browser loads app assets from GuruNear itself; no Google Fonts, Cloudflare, or jsDelivr assets are requested. The landing-page bird animation uses local copies of Vanta.js 0.5.24 and Three.js r134 in `js/vendor/`; their license notices are included there. Render necessarily receives normal connection metadata (such as IP address) to serve the site; hosting providers may keep operational logs.
- `MONGO_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, and `GROQ_API_KEY` belong only in private environment configuration; never put them in browser code or source control.

## Main files

| Purpose | File |
|---|---|
| Website pages | `index.html`, `info.html`, `home.html`, `upload.html`, `portfolio.html`, `planner.html` |
| Shared browser API helpers | `js/app.js` |
| Study planner UI | `planner.js`, `planner.css` |
| Express server and API routes | `server/src/` |
| Render deployment configuration | `render.yaml` |
