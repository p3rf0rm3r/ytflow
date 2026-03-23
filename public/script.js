// State
let translations = {};
let currentLang = localStorage.getItem('ytlang') || navigator.language.split('-')[0] || 'fr';
const supportedLangs = ['fr', 'en', 'es', 'ar', 'pt', 'hi'];

// Elements
const langSelector = document.getElementById('lang-selector');
const form = document.getElementById('download-form');
const urlInput = document.getElementById('yt-url');
const statusMsg = document.getElementById('status-msg');
const resultArea = document.getElementById('result-area');
const formatSelector = document.getElementById('format-selector');
const btnDownloadActual = document.getElementById('btn-download-actual');
const cookieBanner = document.getElementById('cookie-banner');
const cookieAcceptBtn = document.getElementById('cookie-accept');

// Initialization
async function init() {
  if (!supportedLangs.includes(currentLang)) {
    currentLang = 'fr'; // Fallback
  }
  langSelector.value = currentLang;
  await loadTranslations(currentLang);
  
  if (!localStorage.getItem('cookie_consent')) {
    cookieBanner.classList.remove('hidden');
  }

  setupEventListeners();
}

async function loadTranslations(lang) {
  try {
    const res = await fetch(`/locales/${lang}.json`);
    translations = await res.json();
    applyTranslations();
    document.documentElement.lang = lang;
    if (lang === 'ar') {
      document.documentElement.dir = 'rtl';
    } else {
      document.documentElement.dir = 'ltr';
    }
  } catch (err) {
    console.error('Failed to load translations', err);
  }
}

function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (translations[key]) el.textContent = translations[key];
  });
  
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (translations[key]) el.setAttribute('placeholder', translations[key]);
  });
}

function setupEventListeners() {
  langSelector.addEventListener('change', (e) => {
    currentLang = e.target.value;
    localStorage.setItem('ytlang', currentLang);
    loadTranslations(currentLang);
  });

  cookieAcceptBtn.addEventListener('click', () => {
    localStorage.setItem('cookie_consent', 'true');
    cookieBanner.classList.add('hidden');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = urlInput.value.trim();
    if (!url) return;

    statusMsg.textContent = translations['analyzing'] || 'Analyzing...';
    resultArea.classList.add('hidden');
    document.getElementById('btn-fetch').disabled = true;

    try {
      const res = await fetch('/api/info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      const data = await res.json();
      
      if (!res.ok) {
        throw new Error(data.error || translations['error_server']);
      }

      displayVideoInfo(data);
      statusMsg.textContent = '';
    } catch (err) {
      statusMsg.textContent = err.message || translations['error_invalid_url'];
      statusMsg.style.color = 'var(--error)';
    } finally {
      document.getElementById('btn-fetch').disabled = false;
    }
  });

  btnDownloadActual.addEventListener('click', async () => {
    const url = urlInput.value.trim();
    const formatId = formatSelector.value;
    if (!formatId || !url) return;

    btnDownloadActual.disabled = true;
    try {
      const res = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, formatId })
      });
      const data = await res.json();
      
      if (!res.ok) {
        throw new Error(data.error || 'Download failed');
      }

      const rawMsg = translations['error_server_busy'] || 'Server busy...';
      statusMsg.textContent = data.position ? rawMsg.replace('{pos}', data.position) : 'Download added to queue!';
      statusMsg.style.color = '#10b981'; // Success green
      
      // Basic queuing info update loop could go here using SSE
    } catch (err) {
      statusMsg.textContent = err.message;
      statusMsg.style.color = 'var(--error)';
    } finally {
      btnDownloadActual.disabled = false;
    }
  });
}

function displayVideoInfo(info) {
  document.getElementById('video-thumb').src = info.thumbnail;
  document.getElementById('video-title').textContent = info.title;
  document.getElementById('video-duration').textContent = info.duration;
  
  formatSelector.innerHTML = '';
  // Only display relevant formats (video+audio or combined)
  const formats = info.formats.filter(f => f.vcodec !== 'none' && f.acodec !== 'none' || f.format_note);
  
  // Deduplicate essentially and pick some good ones
  formats.slice(-10).forEach(f => {
    const opt = document.createElement('option');
    opt.value = f.format_id;
    opt.textContent = `${f.resolution || f.ext} - ${f.format_note || ''} (${Math.round((f.filesize || 0)/1024/1024)}MB)`;
    formatSelector.appendChild(opt);
  });
  
  resultArea.classList.remove('hidden');
}

// Start app
init();
