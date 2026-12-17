/* GuruNear shared browser helpers. Guest data is stored by the API; only the session token is local. */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const DB = {
  get(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value ?? fallback;
    } catch (error) {
      console.warn(`Could not read ${key} from browser storage.`, error);
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      console.error(`Could not save ${key} in browser storage.`, error);
      return false;
    }
  }
};

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const BOARDS = ['CBSE', 'ICSE', 'ISC', 'WBBSE', 'WBCHSE', 'Other State Board', 'IB / IGCSE', 'Other'];
const STREAMS = ['Science', 'Commerce', 'Arts / Humanities', 'Not applicable (Class 1–10)'];
const SUBJECTS = ['Mathematics', 'Physics', 'Chemistry', 'Biology', 'English', 'Bengali', 'Hindi', 'History', 'Geography', 'Economics', 'Accountancy', 'Computer Science'];
const LOC = {
  India: {
    'West Bengal': ['Kolkata', 'Howrah', 'Hooghly', 'North 24 Parganas', 'South 24 Parganas', 'Nadia', 'Burdwan', 'Darjeeling'],
    Delhi: ['New Delhi', 'South Delhi', 'North Delhi'],
    Maharashtra: ['Mumbai', 'Pune', 'Nagpur'],
    Karnataka: ['Bengaluru', 'Mysuru']
  },
  Bangladesh: {
    'Dhaka Division': ['Dhaka', 'Gazipur'],
    'Chattogram Division': ['Chattogram', "Cox's Bazar"]
  }
};

function getSession() {
  return DB.get('session', null);
}

function setSession(session) {
  if (!DB.set('session', session)) throw new Error('Could not save your private session in this browser.');
}

function clearSession() {
  localStorage.removeItem('session');
}

function sessionUser(user) {
  const fields = ['_id', 'email', 'isGuest', 'role', 'name', 'country', 'state', 'district', 'region',
    'board', 'stream', 'subject', 'onboarded', 'setupDone'];
  return Object.fromEntries(fields.filter((field) => user[field] !== undefined)
    .map((field) => [field, user[field]]));
}

window.addEventListener('storage', (event) => {
  if (event.key === 'session') window.location.replace('index.html');
});

async function apiRequest(path, options = {}) {
  const { auth = true, ...requestOptions } = options;
  const headers = new Headers(requestOptions.headers || {});
  const session = auth ? getSession() : null;
  if (session?.token) headers.set('Authorization', `Bearer ${session.token}`);
  const body = requestOptions.body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  let response;
  try {
    const localStaticServer = location.port === '5500' && ['localhost', '127.0.0.1'].includes(location.hostname);
    if (location.protocol === 'file:') {
      throw new Error('Open GuruNear through its web server before using this feature.');
    }
    const apiUrl = localStaticServer ? `http://${location.hostname}:5000${path}` : path;
    response = await fetch(apiUrl, {
      ...requestOptions,
      headers,
      body: body !== undefined && !(body instanceof FormData) ? JSON.stringify(body) : body,
      credentials: 'same-origin'
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Open GuruNear')) throw error;
    const localStaticServer = location.port === '5500' && ['localhost', '127.0.0.1'].includes(location.hostname);
    throw new Error(localStaticServer
      ? 'Could not reach GuruNear API on port 5000. Start the server and check its database connection.'
      : 'Could not reach GuruNear. Check your internet connection and try again.');
  }
  if (response.status === 401 && session?.token) {
    clearSession();
    window.location.replace('index.html');
    throw new Error('Your session expired. Please sign in again.');
  }
  let text;
  try {
    text = await response.text();
  } catch {
    if (response.status === 429) throw new Error('Too many requests. Please wait a moment and try again.');
    if (response.status === 503) throw new Error('GuruNear is temporarily unavailable. Please try again shortly.');
    throw new Error('The GuruNear response was interrupted. Check your connection and try again.');
  }
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (response.ok) throw new Error(`GuruNear returned an invalid response (HTTP ${response.status}).`);
      data = null;
    }
  }
  if (!response.ok) {
    const fallbackMessages = {
      401: 'Your email or password is incorrect. Check your details and try again.',
      429: 'Too many requests. Please wait a moment and try again.',
      503: 'GuruNear is temporarily unavailable. Please try again shortly.'
    };
    const message = typeof data?.message === 'string' ? data.message : '';
    throw new Error(message || fallbackMessages[response.status] || `GuruNear request failed (HTTP ${response.status}).`);
  }
  return data;
}

function saveGuestSession(data) {
  if (!data?.token || !data?.user?._id || data.user.isGuest !== true || !data.user.role) {
    throw new Error('The server returned an invalid private-session response.');
  }
  setSession({ token: data.token, user: sessionUser(data.user) });
}

const getProfile = (email) => {
  const user = getSession()?.user;
  return user && (!email || (user.email && user.email.toLowerCase() === String(email).toLowerCase())) ? user : null;
};

async function saveProfile(_email, profile) {
  const result = await apiRequest('/api/auth/profile', { method: 'PUT', body: profile });
  const session = getSession();
  setSession({ ...session, user: sessionUser(result.user) });
  return result.user;
}

function requireSession(role) {
  const session = getSession();
  if (!session?.token || !session?.user?._id || !session?.user?.role) {
    window.location.replace('index.html');
    return null;
  }
  if (role && session.user.role !== role) {
    window.location.replace('home.html');
    return null;
  }
  return { ...session.user, token: session.token };
}

function startOver() {
  try {
    clearSession();
  } finally {
    window.location.replace('index.html');
  }
}

function fillSelect(select, values, placeholder) {
  select.replaceChildren(new Option(placeholder, ''));
  values.forEach((value) => select.add(new Option(value, value)));
}

function linkLocation(country, state, district, saved = {}) {
  fillSelect(country, Object.keys(LOC), 'Select country / দেশ');
  const fillStates = () => fillSelect(state, Object.keys(LOC[country.value] || {}), 'Select state / রাজ্য');
  const fillDistricts = () => fillSelect(district, LOC[country.value]?.[state.value] || [], 'Select district / জেলা');
  country.addEventListener('change', () => {
    fillStates();
    fillDistricts();
  });
  state.addEventListener('change', fillDistricts);
  if (saved.country) {
    country.value = saved.country;
    fillStates();
    state.value = saved.state;
    fillDistricts();
    district.value = saved.district;
  }
}

function nav() {
  const session = getSession();
  const header = $('#nav');
  if (!header) return;
  const plannerLink = document.querySelector('.home-page')
    ? '<a class="planner-link" href="planner.html">Create your study plan</a>'
    : '';
  header.innerHTML = `<a class="logo" href="${session ? 'home.html' : 'index.html'}" aria-label="GuruNear home">
      <img class="logo-mark" src="image/gurunear-mark.jpg" alt="">
      <span class="logo-word">Guru<span>Near</span></span>
    </a>
    <div class="links">${session ? `${session.user.role === 'teacher' ? '<a class="icon" href="upload.html" title="My portfolio" aria-label="My portfolio">👤</a>' : ''}
      <a href="home.html" style="color:#fff">Home</a><button class="link" id="out" type="button">Start over</button>${plannerLink}` : ''}</div>`;
  $('#out')?.addEventListener('click', startOver);
}

function initials(name) {
  return String(name || '').split(/\s+/).map((word) => word[0] || '').join('').slice(0, 2).toUpperCase();
}

function svgImg(text, c1, c2, width = 800, height = 350) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="54%" font-family="sans-serif" font-size="${height / 3}" font-weight="800" fill="#fff" text-anchor="middle">${esc(text)}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function fileToData(file, max = 900) {
  return new Promise((resolve, reject) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      reject(new Error('Choose a JPG, PNG or WebP image.'));
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      reject(new Error('Images must be 2 MB or smaller.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Could not read the selected image.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('The selected file is not a readable image.'));
      image.onload = () => {
        try {
          const scale = Math.min(1, max / Math.max(image.width, image.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Could not process the selected image.');
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        } catch (error) {
          reject(error);
        }
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

async function dataUrlBlob(dataUrl) {
  try {
    const response = await fetch(dataUrl);
    if (!response.ok) throw new Error('Could not prepare the selected image for upload.');
    return await response.blob();
  } catch (error) {
    if (error instanceof Error && error.message === 'Could not prepare the selected image for upload.') throw error;
    throw new Error('Could not prepare the selected image for upload.');
  }
}

function normalizeTeacherResponse(raw, reviews = []) {
  const teacher = raw.teacher || raw;
  const viewer = getSession()?.user;
  return {
    ...teacher,
    id: String(teacher._id),
    photo: teacher.cardPhoto || '',
    gallery: Array.isArray(teacher.gallery) ? teacher.gallery : [],
    demoVideo: Array.isArray(teacher.videos) ? teacher.videos[0] || null : null,
    platform: teacher.platformRating ?? 4.5,
    reviews: reviews.map((review) => ({
      by: String(review.author),
      name: review.authorName,
      stars: review.rating,
      text: review.text,
      date: new Date(review.createdAt).getTime()
    })),
    isOwn: Boolean(viewer && String(viewer._id) === String(teacher._id))
  };
}

async function getTeachersWithPhotos({ mine = false, id, includeGallery = true } = {}) {
  if (mine) {
    const result = await apiRequest('/api/teachers/me');
    return [normalizeTeacherResponse(result, result.reviews || [])];
  }
  if (id) {
    const result = await apiRequest(`/api/teachers/${encodeURIComponent(id)}`);
    return [normalizeTeacherResponse(result, result.reviews || [])];
  }
  const teachers = await apiRequest('/api/teachers');
  return teachers.map((teacher) => normalizeTeacherResponse(teacher, teacher.reviews || []))
    .map((teacher) => includeGallery ? teacher : { ...teacher, gallery: [] });
}

async function saveTeacher(teacher) {
  return apiRequest('/api/teachers/me', {
    method: 'PUT',
    body: {
      name: teacher.name,
      subject: teacher.subject,
      centre: teacher.centre,
      about: teacher.about,
      phone: teacher.phone,
      monthly: teacher.monthly,
      entry: teacher.entry
    }
  });
}

async function uploadTeacherPhoto(dataUrl) {
  const form = new FormData();
  form.append('photo', await dataUrlBlob(dataUrl), 'profile.jpg');
  return apiRequest('/api/teachers/me/card', { method: 'POST', body: form });
}

async function uploadTeacherGallery(dataUrls) {
  if (!dataUrls.length) return;
  const form = new FormData();
  for (const [index, dataUrl] of dataUrls.entries()) {
    form.append('photos', await dataUrlBlob(dataUrl), `gallery-${index + 1}.jpg`);
  }
  return apiRequest('/api/teachers/me/gallery', { method: 'POST', body: form });
}

async function deleteTeacherGallery(url) {
  return apiRequest('/api/teachers/me/gallery', { method: 'DELETE', body: { url } });
}

async function saveDemoVideo(_email, file, title) {
  if (!['video/mp4', 'video/webm'].includes(file.type)) throw new Error('Choose an MP4 or WebM video.');
  if (file.size > 15 * 1024 * 1024) throw new Error('Demo videos must be 15 MB or smaller.');
  const form = new FormData();
  form.append('video', file, file.name);
  form.append('title', String(title || '').trim().slice(0, 100));
  return apiRequest('/api/teachers/me/videos', { method: 'POST', body: form });
}

async function removeDemoVideo() {
  return apiRequest('/api/teachers/me/videos/0', { method: 'DELETE' });
}

async function finishTeacherProfile() {
  return apiRequest('/api/teachers/me/finish', { method: 'POST', body: {} });
}

async function saveReview(teacherId, rating, text) {
  await apiRequest(`/api/teachers/${encodeURIComponent(teacherId)}/reviews`, {
    method: 'POST',
    body: { rating, text }
  });
  const result = await apiRequest(`/api/teachers/${encodeURIComponent(teacherId)}`);
  return normalizeTeacherResponse(result, result.reviews || []);
}
