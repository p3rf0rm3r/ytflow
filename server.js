require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const xss = require('xss');
const cron = require('node-cron');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const winston = require('winston');

const app = express();
const PORT = process.env.PORT || 3000;

// Setup Winston logging
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/access.log' }),
    new winston.transports.File({ filename: 'logs/download.log', level: 'warn' }), // Hack: use warn for download logs
    new winston.transports.Console({ format: winston.format.simple() })
  ]
});

// Create directories if they don't exist
['downloads', 'logs', 'public/locales'].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// --- Security & Performance Middleware ---

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https://i.ytimg.com"],
      connectSrc: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Global Rate Limiting (100 req/min)
const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  message: { error: "Too many requests, please try again later." }
});
app.use(globalLimiter);

// Specific Rate Limits
const infoLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 30,
  message: { error: "Rate limit exceeded for /api/info" }
});

const downloadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 10,
  message: { error: "Rate limit exceeded for /api/download" }
});

// Basic HTTP logging
app.use((req, res, next) => {
  logger.info({ path: req.path, method: req.method, ip: req.ip });
  next();
});

// Static files with Cache-Control
app.use(express.static('public', {
  setHeaders: (res, path) => {
    if (path.match(/\.(css|js|svg|woff2|png|jpg|webp)$/)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  }
}));

// --- Load Management & Queue ---
const downloadQueue = [];
let activeDownloads = 0;
const MAX_GLOBAL_DOWNLOADS = 20;
const MAX_IP_DOWNLOADS = 3;
const ipDownloadCounts = new Map();

function processQueue() {
  if (activeDownloads >= MAX_GLOBAL_DOWNLOADS || downloadQueue.length === 0) return;

  const jobIndex = downloadQueue.findIndex(job => {
    const ipCount = ipDownloadCounts.get(job.ip) || 0;
    return ipCount < MAX_IP_DOWNLOADS;
  });

  if (jobIndex === -1) return; // No eligible jobs right now

  const job = downloadQueue.splice(jobIndex, 1)[0];
  
  activeDownloads++;
  const currentIpCount = ipDownloadCounts.get(job.ip) || 0;
  ipDownloadCounts.set(job.ip, currentIpCount + 1);

  job.execute().finally(() => {
    activeDownloads--;
    ipDownloadCounts.set(job.ip, ipDownloadCounts.get(job.ip) - 1);
    processQueue();
  });
}

// Check disk space (stub for full command)
function checkDiskSpace() {
  return new Promise((resolve) => {
    exec("df -k .", (err, stdout) => {
      if (err) return resolve(true); // Ignore error and allow
      const lines = stdout.split('\n');
      if (lines.length > 1) {
        const parts = lines[1].trim().split(/\s+/);
        const freeKb = parseInt(parts[3], 10);
        const freeGb = freeKb / (1024 * 1024);
        return resolve(freeGb > 2);
      }
      resolve(true);
    });
  });
}

// Cron Job for cleanup (every 15 mins)
cron.schedule('*/15 * * * *', () => {
  logger.info("Running scheduled cleanup task");
  const uploadDir = path.join(__dirname, 'downloads');
  fs.readdir(uploadDir, (err, files) => {
    if (err) return logger.error("Error reading downloads directory for cleanup", { error: err });
    const now = Date.now();
    files.forEach(file => {
      const filePath = path.join(uploadDir, file);
      fs.stat(filePath, (err, stats) => {
        if (err) return;
        // Delete if older than 30 mins (1800000 ms)
        if (now - stats.mtimeMs > 1800000 && file !== '.gitkeep') {
          fs.unlink(filePath, err => {
            if (!err) logger.info(`Deleted old file: ${file}`);
          });
        }
      });
    });
  });
});

// URL Validation Regex
const ytRegex = /^(https?:\/\/)?(www\.)?(youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|music\.youtube\.com\/watch\?v=)[a-zA-Z0-9_-]{11}(.*)?$/;

// --- API Routes ---

app.post('/api/info', infoLimiter, (req, res) => {
  // Validate URL
  const { url } = req.body;
  if (!url || !ytRegex.test(url)) {
    return res.status(400).json({ error: "Invalid YouTube URL" });
  }

  // Get video info via yt-dlp
  // Note: timeout is 30s as per instructions
  const safeUrl = xss(url);
  exec(`npx yt-dlp -j "${safeUrl}"`, { timeout: 30000 }, (err, stdout, stderr) => {
    if (err) {
      logger.error("Error analyzing video", { error: stderr });
      return res.status(500).json({ error: "Could not analyze video or video is unavailable." });
    }
    try {
      const data = JSON.parse(stdout);
      // Check length (> 3 hours = 10800 seconds)
      if (data.duration > 10800) {
        return res.status(400).json({ error: "Video too long (> 3 hours)" });
      }
      res.json({ title: data.title, thumbnail: data.thumbnail, duration: data.duration, formats: data.formats });
    } catch (e) {
      res.status(500).json({ error: "Error parsing video data." });
    }
  });
});

app.post('/api/download', downloadLimiter, async (req, res) => {
  const { url, formatId } = req.body;
  if (!url || !ytRegex.test(url) || !formatId) {
    return res.status(400).json({ error: "Invalid request parameters" });
  }

  const hasSpace = await checkDiskSpace();
  if (!hasSpace) {
    return res.status(503).json({ error: "Server out of space, please try again later." });
  }

  const safeUrl = xss(url);
  const safeFormatId = xss(formatId);
  const ip = req.ip;

  const ipCount = ipDownloadCounts.get(ip) || 0;
  if (ipCount >= MAX_IP_DOWNLOADS) {
    return res.status(429).json({ error: "Too many concurrent downloads for your IP address." });
  }

  const outputFilename = `video_${Date.now()}_%(id)s.%(ext)s`;
  const outputPath = path.join(__dirname, 'downloads', outputFilename);

  const fileId = `dl_${Date.now()}`;
  
  const executeDownload = () => {
    return new Promise((resolve, reject) => {
      logger.warn({ message: "Download started", url: safeUrl, format: safeFormatId, ip });
      
      // SSE setup or standard download... to keep it simple, we download to disk then serve
      // Timeout 10 mins (600000 ms)
      const child = exec(`npx yt-dlp -f "${safeFormatId}" -o "${outputPath}" "${safeUrl}"`, { timeout: 600000 }, (err, stdout, stderr) => {
        if (err) {
          logger.error("Download failed", { error: stderr });
          resolve(false);
        } else {
          logger.warn({ message: "Download finished", url: safeUrl });
          resolve(true); 
          // Note: Since this is a simple implementation, it doesn't stream to client immediately.
          // True implementation might use WebSockets or SSE during this phase.
        }
      });
    });
  };

  downloadQueue.push({ ip, execute: executeDownload, id: fileId });
  const position = downloadQueue.length;
  processQueue();

  res.json({ message: "Download queued", id: fileId, position });
});

// Admin Route
app.get('/admin', (req, res) => {
  const token = req.query.token;
  if (token !== process.env.ADMIN_TOKEN) {
    return res.status(403).send("Forbidden");
  }
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Error Pages handling
app.use((req, res, next) => {
  res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

app.use((err, req, res, next) => {
  logger.error(err.stack);
  res.status(500).sendFile(path.join(__dirname, 'public', '500.html'));
});

app.listen(PORT, () => {
  logger.info(`Server running on port ${PORT}`);
});
