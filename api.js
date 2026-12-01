require('dotenv').config();
const serverless = require('serverless-http');
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const app = express();
app.use(cors());
app.use(express.json());

// On serverless/Netlify, /var/task is read-only; use /tmp for writable state file
const DB_FILE = path.join(os.tmpdir(), 'homenet_isp_db.json');
const SEED_DB = path.join(__dirname, '..', '..', 'db.json');
const BASE_URL = 'https://api.tailscale.com/api/v2';

const DEFAULT_PLANS = [
  {
    id: 'plan-daily',
    name: 'Daily 5GB Turbo Pass',
    price: 29,
    durationValue: 24,
    durationUnit: 'hours',
    durationLabel: '২৪ ঘণ্টা',
    seconds: 86400,
    speed: '150 Mbps',
    dataLimitType: 'gb',
    dataLimitGB: 5,
    dataLimitLabel: '5 GB সীমা',
    featured: false,
    features: ['5 GB হাই-স্পিড ডাটা লিমিট', '১টি ডিভাইসে অটো-লক', 'তাৎক্ষণিক Single-Device Key']
  },
  {
    id: 'plan-weekly',
    name: 'Weekly 25GB Pro Fiber',
    price: 149,
    durationValue: 7,
    durationUnit: 'days',
    durationLabel: '৭ দিন',
    seconds: 604800,
    speed: '250 Mbps',
    dataLimitType: 'gb',
    dataLimitGB: 25,
    dataLimitLabel: '25 GB সীমা',
    featured: true,
    features: ['25 GB হাই-স্পিড ডাটা লিমিট', '১টি ডিভাইসে অটো-লক', 'লো-ল্যাটেন্সি গেমিং ও স্ট্রিমিং']
  },
  {
    id: 'plan-monthly',
    name: 'Monthly Ultra Unlimited',
    price: 499,
    durationValue: 30,
    durationUnit: 'days',
    durationLabel: '৩০ দিন',
    seconds: 2592000,
    speed: '500 Mbps',
    dataLimitType: 'unlimited',
    dataLimitGB: 0,
    dataLimitLabel: 'Unlimited GB',
    featured: false,
    features: ['Unlimited GB ডাটা ব্যবহার', '১টি ডিভাইসে অটো-লক', '২৪/৭ প্রায়োরিটি সাপোর্ট']
  }
];

function normalizePlanQuota(plan) {
  const limitType = (plan && plan.dataLimitType === 'unlimited') ? 'unlimited' : 'gb';
  const gbVal = limitType === 'unlimited' ? 0 : Math.max(0.1, Number(plan && plan.dataLimitGB) || 10);
  const limitBytes = limitType === 'unlimited' ? null : Math.round(gbVal * 1024 * 1024 * 1024);
  const dataLimitLabel = limitType === 'unlimited' ? 'Unlimited GB' : `${gbVal} GB সীমা`;
  return { dataLimitType: limitType, dataLimitGB: gbVal, dataLimitBytes: limitBytes, dataLimitLabel };
}

function computeSeconds(val, unit) {
  const n = Math.max(1, Number(val) || 1);
  if (unit === 'minutes') return n * 60;
  if (unit === 'hours') return n * 3600;
  return n * 86400;
}

function formatDurationBn(val, unit) {
  const n = Math.max(1, Number(val) || 1);
  if (unit === 'minutes') return `${n} মিনিট`;
  if (unit === 'hours') return `${n} ঘণ্টা`;
  return `${n} দিন`;
}

function readDB() {
  if (!fs.existsSync(DB_FILE)) {
    if (fs.existsSync(SEED_DB)) {
      try {
        const seeded = JSON.parse(fs.readFileSync(SEED_DB, 'utf-8'));
        fs.writeFileSync(DB_FILE, JSON.stringify(seeded, null, 2), 'utf-8');
      } catch {}
    }
  }
  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      adminPass: '12345',
      brandName: 'HomeNet Fiber ISP',
      tagline: 'ENTERPRISE REMOTE BROADBAND',
      upiId: 'homenet@upi',
      supportPhone: '+91 98765 43210',
      noticeBanner: '২৪/৭ হাই-স্পিড হোম এক্সিট নোড নেটওয়ার্ক চালু আছে — তাৎক্ষণিক অ্যাক্টিভেশন ও সিঙ্গেল-ডিভাইস সিকিউরিটি।',
      plans: DEFAULT_PLANS,
      users: [],
      assignments: {},
      deviceCache: {},
      usageStats: {},
      importedAuthKeys: [],
      logs: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    if (!parsed.adminPass) parsed.adminPass = '12345';
    if (!parsed.brandName) parsed.brandName = 'HomeNet Fiber ISP';
    if (!parsed.tagline) parsed.tagline = 'ENTERPRISE REMOTE BROADBAND';
    if (!parsed.upiId) parsed.upiId = 'homenet@upi';
    if (!parsed.supportPhone) parsed.supportPhone = '+91 98765 43210';
    if (typeof parsed.noticeBanner !== 'string') parsed.noticeBanner = '';
    if (!Array.isArray(parsed.plans) || parsed.plans.length === 0) parsed.plans = DEFAULT_PLANS;
    if (!Array.isArray(parsed.users)) parsed.users = [];
    if (!parsed.assignments || typeof parsed.assignments !== 'object') parsed.assignments = {};
    if (!parsed.deviceCache || typeof parsed.deviceCache !== 'object') parsed.deviceCache = {};
    if (!parsed.usageStats || typeof parsed.usageStats !== 'object') parsed.usageStats = {};
    if (!Array.isArray(parsed.importedAuthKeys)) parsed.importedAuthKeys = [];
    if (!Array.isArray(parsed.logs)) parsed.logs = [];
    return parsed;
  } catch {
    return {
      adminPass: '12345',
      brandName: 'HomeNet Fiber ISP',
      tagline: 'ENTERPRISE REMOTE BROADBAND',
      upiId: 'homenet@upi',
      supportPhone: '+91 98765 43210',
      noticeBanner: '',
      plans: DEFAULT_PLANS,
      users: [],
      assignments: {},
      deviceCache: {},
      usageStats: {},
      importedAuthKeys: [],
      logs: []
    };
  }
}

function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function pushLog(db, type, text) {
  db.logs.unshift({
    id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    time: new Date().toLocaleTimeString('en-IN', { hour12: true }),
    date: new Date().toLocaleDateString('en-IN'),
    type,
    text
  });
  if (db.logs.length > 120) db.logs = db.logs.slice(0, 120);
}

function getRuntimeTailscaleConfig(db) {
  const currentDb = db || readDB();
  const cfgKey = (currentDb.tailscaleApiKey || '').trim();
  const cfgTailnet = (currentDb.tailnetName || '').trim();
  const activeApiKey = cfgKey || (process.env.TAILSCALE_API_KEY || '').trim();
  const activeTailnet = cfgTailnet || (process.env.TAILNET || '-').trim() || '-';
  return { apiKey: activeApiKey, tailnet: activeTailnet, isFromAdmin: Boolean(cfgKey) };
}

function hasValidApiKey(db) {
  const { apiKey } = getRuntimeTailscaleConfig(db);
  return Boolean(apiKey && !apiKey.includes('এখানে-আপনার') && apiKey.trim() !== '');
}

function checkApiKey(res, db) {
  if (!hasValidApiKey(db)) {
    res.status(400).json({
      success: false,
      error: 'অ্যাডমিন প্যানেল বা Environment Variable-এ আপনার আসল Tailscale API Key বসানো হয়নি।'
    });
    return false;
  }
  return true;
}

function getUserUsageSummary(db, userId) {
  let rxBytes = 0;
  let txBytes = 0;
  let totalBytes = 0;
  for (const key of Object.keys(db.usageStats)) {
    const uStat = db.usageStats[key];
    if (uStat && (uStat.userId === userId || db.assignments[key] === userId)) {
      rxBytes += Number(uStat.rxBytes || 0);
      txBytes += Number(uStat.txBytes || 0);
      totalBytes += Number(uStat.totalBytes || 0);
    }
  }
  return { rxBytes, txBytes, totalBytes };
}

function sanitizeUser(u, db) {
  const { password, ...safe } = u;
  if (db) {
    safe.usage = getUserUsageSummary(db, u.id);
  }
  return safe;
}

function publicConfigPayload(db) {
  return {
    brandName: db.brandName,
    tagline: db.tagline,
    upiId: db.upiId,
    supportPhone: db.supportPhone,
    noticeBanner: db.noticeBanner,
    plans: db.plans
  };
}

function isDeviceOnline(d) {
  if (typeof d.connectedToControl === 'boolean') return d.connectedToControl;
  if (!d.lastSeen) return false;
  return (Date.now() - new Date(d.lastSeen).getTime()) < 45 * 1000;
}

async function syncTailscaleDevices() {
  const db = readDB();
  const { apiKey: activeApiKey, tailnet: activeTailnet } = getRuntimeTailscaleConfig(db);
  if (!activeApiKey || activeApiKey.includes('এখানে-আপনার')) {
    return [];
  }
  try {
    const response = await fetch(`${BASE_URL}/tailnet/${activeTailnet}/devices`, {
      headers: { 'Authorization': `Bearer ${activeApiKey}` }
    });
    const data = await response.json();
    if (!response.ok) return [];
    const devices = data.devices || [];
    let changed = false;
    for (const d of devices) {
      const devId = String(d.id);
      const tags = d.tags || [];
      const isCustomerDevice = tags.includes('tag:customer') || tags.includes('tag:blocked');
      const online = isDeviceOnline(d);
      const devIp = (d.addresses && d.addresses[0]) || 'N/A';
      const devHost = d.hostname || d.name || devId;
      const isBlocked = tags.includes('tag:blocked');
      const prevUsage = (db.deviceCache[devId] && db.deviceCache[devId].usage) || (db.usageStats[devId] || { rxBytes: 0, txBytes: 0, totalBytes: 0 });
      db.deviceCache[devId] = {
        id: devId,
        hostname: devHost,
        ip: devIp,
        os: d.os || 'Device',
        connected: online,
        lastSeen: d.lastSeen || null,
        blocked: isBlocked,
        authorized: typeof d.authorized === 'boolean' ? d.authorized : true,
        isExitNode: Boolean(d.isExitNode),
        tags,
        enabledRoutes: Array.isArray(d.enabledRoutes) ? d.enabledRoutes : [],
        keyExpiryDisabled: Boolean(d.keyExpiryDisabled),
        isCustomer: isCustomerDevice,
        usage: {
          rxBytes: Number(prevUsage.rxBytes) || 0,
          txBytes: Number(prevUsage.txBytes) || 0,
          totalBytes: Number(prevUsage.totalBytes) || 0
        }
      };
      changed = true;
    }
    if (changed) writeDB(db);
    return devices;
  } catch {
    return [];
  }
}

// Mount routes under both /api and /.netlify/functions/api
const router = express.Router();

router.get('/config', (req, res) => {
  const db = readDB();
  res.json({ success: true, ...publicConfigPayload(db) });
});

router.post('/register', (req, res) => {
  const { name, email, phone, password } = req.body;
  if (!name || !email || !phone || !password) {
    return res.status(400).json({ success: false, error: 'সব তথ্য পূরণ করুন।' });
  }
  const db = readDB();
  const exists = db.users.find(
    u => u.email.toLowerCase() === email.trim().toLowerCase() || u.phone === phone.trim()
  );
  if (exists) {
    return res.status(400).json({ success: false, error: 'এই ইমেইল বা মোবাইল নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা আছে।' });
  }
  const newUser = {
    id: 'USR-' + Date.now().toString().slice(-6),
    name: name.trim(),
    email: email.trim().toLowerCase(),
    phone: phone.trim(),
    password,
    plan: 'কোনো প্ল্যান নেওয়া হয়নি',
    price: 0,
    planExpiresAt: null,
    expiredHandled: false,
    authKey: '',
    authKeyId: '',
    keyUsed: false,
    awaitingDevice: false,
    lockedDeviceId: null,
    lockedDeviceName: '',
    lockedDeviceIp: '',
    purchases: [],
    createdAt: new Date().toLocaleString('en-IN')
  };
  db.users.unshift(newUser);
  pushLog(db, 'register', `নতুন ইউজার রেজিস্টার করেছে: ${newUser.name} (${newUser.phone})`);
  writeDB(db);
  res.json({ success: true, user: sanitizeUser(newUser, db) });
});

router.post('/login', (req, res) => {
  const { identifier, password } = req.body;
  const db = readDB();
  const clean = (identifier || '').trim().toLowerCase();
  const user = db.users.find(
    u => (u.email.toLowerCase() === clean || u.phone === (identifier || '').trim()) && u.password === password
  );
  if (!user) return res.status(401).json({ success: false, error: 'ভুল ইমেইল/মোবাইল অথবা পাসওয়ার্ড!' });
  res.json({ success: true, user: sanitizeUser(user, db) });
});

router.post('/user/change-password', (req, res) => {
  const { userId, oldPass, newPass } = req.body;
  const db = readDB();
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });
  if (user.password !== oldPass) return res.status(400).json({ success: false, error: 'বর্তমান পাসওয়ার্ড ভুল!' });
  user.password = newPass;
  writeDB(db);
  res.json({ success: true, message: 'পাসওয়ার্ড পরিবর্তন সফল হয়েছে!' });
});

router.get('/user/:id/live', (req, res) => {
  const db = readDB();
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });
  const assignedDeviceIds = Object.keys(db.assignments).filter(devId => db.assignments[devId] === user.id);
  if (user.lockedDeviceId && !assignedDeviceIds.includes(String(user.lockedDeviceId))) {
    assignedDeviceIds.push(String(user.lockedDeviceId));
  }
  const devices = assignedDeviceIds.map(devId => {
    const cached = db.deviceCache[devId];
    const uStat = db.usageStats[devId] || { rxBytes: 0, txBytes: 0, totalBytes: 0 };
    return cached || {
      id: devId,
      hostname: user.lockedDeviceName || devId,
      ip: user.lockedDeviceIp || 'N/A',
      connected: false,
      lastSeen: null,
      blocked: false,
      usage: { rxBytes: uStat.rxBytes || 0, txBytes: uStat.txBytes || 0, totalBytes: uStat.totalBytes || 0 }
    };
  });
  res.json({ success: true, user: sanitizeUser(user, db), devices, config: publicConfigPayload(db), serverSyncOk: true });
});

router.post('/user/:id/report-traffic', (req, res) => {
  const { rxBytes = 0, txBytes = 0, deviceId } = req.body || {};
  const addRx = Math.max(0, Number(rxBytes) || 0);
  const addTx = Math.max(0, Number(txBytes) || 0);
  const db = readDB();
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });
  const targetDevId = deviceId ? String(deviceId) : (user.lockedDeviceId ? String(user.lockedDeviceId) : `DEV-${user.id}`);
  if (!db.usageStats[targetDevId]) {
    db.usageStats[targetDevId] = { deviceId: targetDevId, userId: user.id, rxBytes: 0, txBytes: 0, totalBytes: 0, lastTickAt: Date.now() };
  }
  db.usageStats[targetDevId].rxBytes += addRx;
  db.usageStats[targetDevId].txBytes += addTx;
  db.usageStats[targetDevId].totalBytes = db.usageStats[targetDevId].rxBytes + db.usageStats[targetDevId].txBytes;
  writeDB(db);
  res.json({ success: true, usage: db.usageStats[targetDevId] });
});

router.post('/buy-plan', async (req, res) => {
  const { userId, planId, utr, isDemo } = req.body;
  const db = readDB();
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });
  const plan = db.plans.find(p => p.id === planId) || db.plans[0];
  const expirySeconds = Number(plan.seconds) || computeSeconds(plan.durationValue, plan.durationUnit);
  const qInfo = normalizePlanQuota(plan);

  let generatedKey = 'tskey-auth-NETLIFY-' + Math.random().toString(36).substring(2, 14).toUpperCase();
  let generatedKeyId = '';
  if (!isDemo && hasValidApiKey(db)) {
    const { apiKey: rtKey, tailnet: rtTailnet } = getRuntimeTailscaleConfig(db);
    try {
      const response = await fetch(`${BASE_URL}/tailnet/${rtTailnet}/keys`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${rtKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          capabilities: { devices: { create: { reusable: false, ephemeral: false, preauthorized: true, tags: ['tag:customer'] } } },
          expirySeconds,
          description: `User ${user.name}`
        })
      });
      const data = await response.json();
      if (response.ok && data.key) {
        generatedKey = data.key;
        generatedKeyId = data.id || '';
      }
    } catch {}
  }

  const now = Date.now();
  user.plan = plan.name;
  user.dataLimitType = qInfo.dataLimitType;
  user.dataLimitGB = qInfo.dataLimitGB;
  user.dataLimitBytes = qInfo.dataLimitBytes;
  user.dataLimitLabel = qInfo.dataLimitLabel;
  user.price = (Number(user.price) || 0) + (Number(plan.price) || 0);
  user.planExpiresAt = now + expirySeconds * 1000;
  user.authKey = generatedKey;
  user.authKeyId = generatedKeyId;
  user.keyUsed = false;
  user.awaitingDevice = true;
  if (!Array.isArray(user.purchases)) user.purchases = [];
  user.purchases.unshift({
    time: new Date().toLocaleString('en-IN'),
    plan: plan.name,
    price: plan.price,
    utr: utr || 'UPI-Instant',
    note: 'Auth Key Issued'
  });
  pushLog(db, 'purchase', `💳 ${user.name} "${plan.name}" (₹${plan.price}) কিনেছে`);
  writeDB(db);
  res.json({ success: true, renewed: false, user: sanitizeUser(user, db), authKey: generatedKey });
});

router.post('/admin/login', (req, res) => {
  const { id, password } = req.body;
  const db = readDB();
  if (id === 'admin' && password === db.adminPass) return res.json({ success: true });
  res.status(401).json({ success: false, error: 'ভুল Admin ID অথবা Password!' });
});

router.get('/admin/tailscale-config', (req, res) => {
  const db = readDB();
  const rt = getRuntimeTailscaleConfig(db);
  const savedKey = (db.tailscaleApiKey || '').trim();
  const activeKey = rt.apiKey || '';
  const maskedKey = activeKey ? (activeKey.length > 10 ? `${activeKey.slice(0, 8)}...${activeKey.slice(-4)}` : '••••••••') : 'নেই';
  res.json({
    success: true,
    hasCustomKey: Boolean(savedKey),
    maskedKey,
    tailscaleApiKey: activeKey,
    tailnetName: (db.tailnetName || '').trim() || rt.tailnet,
    effectiveSource: rt.isFromAdmin ? 'Admin Panel' : (process.env.TAILSCALE_API_KEY ? '.env File' : 'Not Configured')
  });
});

router.post('/admin/tailscale-key', async (req, res) => {
  const { tailscaleApiKey, tailnetName } = req.body || {};
  const cleanKey = String(tailscaleApiKey || '').trim();
  if (!cleanKey) return res.status(400).json({ success: false, error: 'নতুন Tailscale API Key লিখুন।' });
  const db = readDB();
  db.tailscaleApiKey = cleanKey;
  if (tailnetName) db.tailnetName = String(tailnetName).trim();
  pushLog(db, 'admin', `🔑 Tailscale API Key আপডেট হয়েছে`);
  writeDB(db);
  await syncTailscaleDevices();
  res.json({ success: true, message: 'Tailscale API Key সফলভাবে সেভ হয়েছে!' });
});

router.get('/admin/live-state', async (req, res) => {
  await syncTailscaleDevices();
  const db = readDB();
  res.json({
    success: true,
    users: db.users.map(u => sanitizeUser(u, db)),
    devices: Object.values(db.deviceCache),
    assignments: db.assignments,
    plans: db.plans,
    logs: db.logs,
    config: publicConfigPayload(db)
  });
});

router.post('/admin/plans/save', (req, res) => {
  const { id, name, price, durationValue, durationUnit, speed, dataLimitType, dataLimitGB, featured, features } = req.body;
  const db = readDB();
  const val = Math.max(1, Number(durationValue) || 1);
  const unit = ['minutes', 'hours', 'days'].includes(durationUnit) ? durationUnit : 'days';
  const qInfo = normalizePlanQuota({ dataLimitType, dataLimitGB });
  const planObj = {
    id: id && String(id).trim() ? String(id).trim() : ('plan-' + Date.now().toString(36)),
    name: String(name).trim(),
    price: Math.max(0, Number(price) || 0),
    durationValue: val,
    durationUnit: unit,
    durationLabel: formatDurationBn(val, unit),
    seconds: computeSeconds(val, unit),
    speed: (speed || '100 Mbps').trim(),
    dataLimitType: qInfo.dataLimitType,
    dataLimitGB: qInfo.dataLimitGB,
    dataLimitBytes: qInfo.dataLimitBytes,
    dataLimitLabel: qInfo.dataLimitLabel,
    featured: Boolean(featured),
    features: Array.isArray(features) && features.length ? features : [qInfo.dataLimitLabel, '১টি ডিভাইসে অটো-লক']
  };
  const idx = db.plans.findIndex(p => p.id === planObj.id);
  if (idx >= 0) db.plans[idx] = planObj;
  else db.plans.push(planObj);
  writeDB(db);
  res.json({ success: true, plans: db.plans, message: 'প্ল্যান সেভ হয়েছে!' });
});

router.delete('/admin/plans/:id', (req, res) => {
  const db = readDB();
  db.plans = db.plans.filter(p => p.id !== req.params.id);
  writeDB(db);
  res.json({ success: true, plans: db.plans });
});

router.post('/admin/business-settings', (req, res) => {
  const { brandName, tagline, upiId, supportPhone, noticeBanner } = req.body;
  const db = readDB();
  if (brandName) db.brandName = brandName.trim();
  if (tagline) db.tagline = tagline.trim();
  if (upiId) db.upiId = upiId.trim();
  if (supportPhone) db.supportPhone = supportPhone.trim();
  if (typeof noticeBanner === 'string') db.noticeBanner = noticeBanner.trim();
  writeDB(db);
  res.json({ success: true, message: 'সেটিংস সেভ হয়েছে!', config: publicConfigPayload(db) });
});

router.post('/admin/change-password', (req, res) => {
  const { oldPass, newPass } = req.body;
  const db = readDB();
  if (oldPass !== db.adminPass) return res.status(400).json({ success: false, error: 'বর্তমান পাসওয়ার্ড ভুল!' });
  db.adminPass = newPass;
  writeDB(db);
  res.json({ success: true, message: 'পাসওয়ার্ড আপডেট হয়েছে!' });
});

router.post('/admin/tailscale-auth-keys/import', (req, res) => {
  const { authKey, label } = req.body || {};
  const db = readDB();
  if (!Array.isArray(db.importedAuthKeys)) db.importedAuthKeys = [];
  const entry = {
    id: 'KEY-' + Date.now().toString(36),
    key: String(authKey || '').trim(),
    label: String(label || 'Admin Added Auth Key').trim(),
    createdAt: new Date().toLocaleString('en-IN')
  };
  db.importedAuthKeys.unshift(entry);
  writeDB(db);
  res.json({ success: true, message: 'Auth Key যোগ হয়েছে!', keyItem: entry });
});

router.get('/admin/tailscale-auth-keys/imported', (req, res) => {
  const db = readDB();
  res.json({ success: true, keys: db.importedAuthKeys || [] });
});

router.post('/admin/tailscale-auth-keys/:id/assign', (req, res) => {
  const { userId } = req.body || {};
  const db = readDB();
  const item = (db.importedAuthKeys || []).find(k => k.id === req.params.id);
  const user = db.users.find(u => u.id === userId);
  if (!item || !user) return res.status(404).json({ success: false, error: 'Key বা User পাওয়া যায়নি' });
  user.authKey = item.key;
  user.keyUsed = false;
  user.awaitingDevice = true;
  writeDB(db);
  res.json({ success: true, message: `${user.name}-এর প্যানেলে Auth Key সেট হয়েছে!` });
});

router.delete('/admin/tailscale-auth-keys/imported/:id', (req, res) => {
  const db = readDB();
  db.importedAuthKeys = (db.importedAuthKeys || []).filter(k => k.id !== req.params.id);
  writeDB(db);
  res.json({ success: true });
});

app.use('/api', router);
app.use('/.netlify/functions/api', router);
app.use('/', router);

module.exports.handler = serverless(app);
