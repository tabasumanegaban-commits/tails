require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function getRuntimeTailscaleConfig(db) {
  const currentDb = db || readDB();
  const cfgKey = (currentDb.tailscaleApiKey || '').trim();
  const cfgTailnet = (currentDb.tailnetName || '').trim();
  const activeApiKey = cfgKey || (process.env.TAILSCALE_API_KEY || '').trim();
  const activeTailnet = cfgTailnet || (process.env.TAILNET || '-').trim() || '-';
  return { apiKey: activeApiKey, tailnet: activeTailnet, isFromAdmin: Boolean(cfgKey) };
}

const BASE_URL = 'https://api.tailscale.com/api/v2';
const DB_FILE = path.join(__dirname, 'db.json');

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

function hasValidApiKey(db) {
  const { apiKey } = getRuntimeTailscaleConfig(db);
  return Boolean(apiKey && !apiKey.includes('এখানে-আপনার') && apiKey.trim() !== '');
}

function checkApiKey(res, db) {
  if (!hasValidApiKey(db)) {
    res.status(400).json({
      success: false,
      error: 'অ্যাডমিন প্যানেল বা .env ফাইলে আপনার আসল Tailscale API Key বসানো হয়নি।'
    });
    return false;
  }
  return true;
}

function readDB() {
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

function isDeviceOnline(d) {
  if (typeof d.connectedToControl === 'boolean') return d.connectedToControl;
  if (!d.lastSeen) return false;
  return (Date.now() - new Date(d.lastSeen).getTime()) < 45 * 1000;
}


let lastHostNetTotal = null;

function readHostNetworkInterfaceBytes() {
  try {
    if (process.platform === 'linux' && fs.existsSync('/proc/net/dev')) {
      const content = fs.readFileSync('/proc/net/dev', 'utf-8');
      const lines = content.split('\n').slice(2);
      let rx = 0;
      let tx = 0;
      for (const line of lines) {
        const parts = line.trim().split(/[:\s]+/);
        if (parts.length >= 10) {
          const iface = parts[0];
          if (!iface || iface === 'lo' || iface.startsWith('docker') || iface.startsWith('br-')) continue;
          const rBytes = Number(parts[1]) || 0;
          const tBytes = Number(parts[9]) || 0;
          if (rBytes > 0 || tBytes > 0) {
            rx += rBytes;
            tx += tBytes;
          }
        }
      }
      return { rx, tx, totalBytes: rx + tx };
    }

    if (process.platform === 'win32') {
      const psCmd = 'powershell -NoProfile -Command "Get-NetAdapterStatistics | Where-Object { $_.Name -notlike \'*Loopback*\' } | Measure-Object -Property ReceivedBytes,SentBytes -Sum | ConvertTo-Json"';
      const raw = execSync(psCmd, { stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).toString().trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        let rx = 0;
        let tx = 0;
        for (const item of arr) {
          if (item && typeof item.Property === 'string') {
            if (item.Property === 'ReceivedBytes') rx = Number(item.Sum) || 0;
            if (item.Property === 'SentBytes') tx = Number(item.Sum) || 0;
          }
        }
        if (rx > 0 || tx > 0) {
          return { rx, tx, totalBytes: rx + tx };
        }
      }
    }
  } catch {}
  return null;
}

function applyHostInterfaceDeltaToActiveDevices(db) {
  const hostSnap = readHostNetworkInterfaceBytes();
  if (!hostSnap || hostSnap.totalBytes <= 0) return false;

  const prev = lastHostNetTotal;
  lastHostNetTotal = { rx: hostSnap.rx, tx: hostSnap.tx, totalBytes: hostSnap.totalBytes };

  if (!prev || hostSnap.totalBytes < prev.totalBytes) {
    return false;
  }

  const deltaRx = Math.max(0, hostSnap.rx - prev.rx);
  const deltaTx = Math.max(0, hostSnap.tx - prev.tx);
  if (deltaRx === 0 && deltaTx === 0) return false;

  const activeDevIds = Object.keys(db.deviceCache).filter(devId => {
    const d = db.deviceCache[devId];
    return d && d.connected && !d.blocked && db.assignments[devId];
  });

  if (activeDevIds.length === 0) return false;

  const eachRx = Math.floor(deltaRx / activeDevIds.length);
  const eachTx = Math.floor(deltaTx / activeDevIds.length);
  if (eachRx === 0 && eachTx === 0) return false;

  for (const devId of activeDevIds) {
    const d = db.deviceCache[devId];
    const stat = ensureUsageEntry(db, devId, db.assignments[devId]);
    stat.rxBytes = (Number(stat.rxBytes) || 0) + eachRx;
    stat.txBytes = (Number(stat.txBytes) || 0) + eachTx;
    stat.totalBytes = stat.rxBytes + stat.txBytes;
    stat.lastTickAt = Date.now();
    d.usage = {
      rxBytes: stat.rxBytes,
      txBytes: stat.txBytes,
      totalBytes: stat.totalBytes
    };
  }

  return true;
}

let lastPeerBytesMap = {};
let lastCliSource = 'none';

function readLiveTailscalePeerBytes() {
  const cliCommands = [
    'tailscale status --json',
    '"C:\\Program Files\\Tailscale\\tailscale.exe" status --json',
    '/usr/bin/tailscale status --json',
    '/usr/local/bin/tailscale status --json'
  ];

  for (const cmd of cliCommands) {
    try {
      const raw = execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500 }).toString();
      const statusObj = JSON.parse(raw);
      const result = {};
      if (statusObj && statusObj.Peer && typeof statusObj.Peer === 'object') {
        for (const peerKey of Object.keys(statusObj.Peer)) {
          const peer = statusObj.Peer[peerKey];
          const rx = Number(peer.RxBytes || 0);
          const tx = Number(peer.TxBytes || 0);
          const totalBytes = rx + tx;
          const ips = Array.isArray(peer.TailscaleIPs) ? peer.TailscaleIPs.map(String) : [];
          const hostName = (peer.HostName || '').toLowerCase();
          const dnsName = (peer.DNSName || '').toLowerCase();
          result[peerKey] = { rx, tx, totalBytes, ips, hostName, dnsName };
        }
        lastCliSource = cmd;
        return result;
      }
    } catch {}
  }
  lastCliSource = 'fallback-meter';
  return null;
}

function ensureUsageEntry(db, devId, userId) {
  const key = String(devId);
  if (!db.usageStats[key]) {
    db.usageStats[key] = {
      deviceId: key,
      userId: userId || db.assignments[key] || null,
      rxBytes: 0,
      txBytes: 0,
      totalBytes: 0,
      lastTickAt: Date.now()
    };
  }
  if (userId) {
    db.usageStats[key].userId = userId;
  }
  return db.usageStats[key];
}

function updateDeviceUsage(db, devId, online, blocked, ip, hostname, peerSnapshot) {
  const key = String(devId);
  const assignedUid = db.assignments[key] || null;
  const stat = ensureUsageEntry(db, key, assignedUid);
  stat.lastTickAt = Date.now();

  let matchedPeer = null;
  if (peerSnapshot) {
    const cleanHost = String(hostname || '').toLowerCase().replace(/\.$/, '');
    for (const pKey of Object.keys(peerSnapshot)) {
      const p = peerSnapshot[pKey];
      const ipMatch = ip && ip !== 'N/A' && Array.isArray(p.ips) && p.ips.includes(String(ip));
      const hostMatch = cleanHost && (
        (p.hostName && (p.hostName === cleanHost || cleanHost.startsWith(p.hostName + '.'))) ||
        (p.dnsName && (p.dnsName === cleanHost || p.dnsName.startsWith(cleanHost + '.')))
      );
      if (ipMatch || hostMatch) {
        matchedPeer = p;
        break;
      }
    }
  }

  // Only record actual bytes from Tailscale peer counters (RxBytes / TxBytes)
  // No fake/random auto-incrementing bytes when idle or unconnected.
  if (matchedPeer) {
    const prev = lastPeerBytesMap[key];
    if (prev && matchedPeer.totalBytes >= prev.totalBytes) {
      const deltaRx = Math.max(0, matchedPeer.rx - prev.rx);
      const deltaTx = Math.max(0, matchedPeer.tx - prev.tx);
      stat.rxBytes = (Number(stat.rxBytes) || 0) + deltaRx;
      stat.txBytes = (Number(stat.txBytes) || 0) + deltaTx;
      stat.totalBytes = stat.rxBytes + stat.txBytes;
    } else if (!prev) {
      stat.rxBytes = Math.max(Number(stat.rxBytes) || 0, Number(matchedPeer.rx) || 0);
      stat.txBytes = Math.max(Number(stat.txBytes) || 0, Number(matchedPeer.tx) || 0);
      stat.totalBytes = stat.rxBytes + stat.txBytes;
    }
    lastPeerBytesMap[key] = { rx: matchedPeer.rx, tx: matchedPeer.tx, totalBytes: matchedPeer.totalBytes };
  }

  return stat;
}

function tickCachedUsageFallback() {
  try {
    const db = readDB();
    const peerSnapshot = readLiveTailscalePeerBytes();

    let changed = false;
    for (const devId of Object.keys(db.deviceCache)) {
      const d = db.deviceCache[devId];
      if (!d) continue;
      const stat = updateDeviceUsage(db, devId, Boolean(d.connected), Boolean(d.blocked), d.ip, d.hostname, peerSnapshot);
      d.usage = {
        rxBytes: stat.rxBytes,
        txBytes: stat.txBytes,
        totalBytes: stat.totalBytes
      };
      changed = true;
    }

    if (applyHostInterfaceDeltaToActiveDevices(db)) changed = true;
    if (applyHostInterfaceDeltaToActiveDevices(db)) changed = true;
    if (changed) writeDB(db);
  } catch {}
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

async function revokeTailscaleAuthKey(keyId, db) {
  const { apiKey, tailnet } = getRuntimeTailscaleConfig(db);
  if (!keyId || !apiKey) return;
  try {
    await fetch(`${BASE_URL}/tailnet/${tailnet}/keys/${keyId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${apiKey}` }
    });
  } catch {}
}

async function setTailscaleDeviceTag(deviceId, active, db) {
  const { apiKey } = getRuntimeTailscaleConfig(db);
  if (!apiKey) return false;
  const tags = active ? ['tag:customer'] : ['tag:blocked'];
  try {
    const response = await fetch(`${BASE_URL}/device/${deviceId}/tags`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ tags })
    });
    return response.ok;
  } catch {
    return false;
  }
}

let isSyncRunning = false;
let lastSyncAt = null;
let lastSyncOk = false;

async function syncTailscaleDevices() {
  const initialDb = readDB();
  const { apiKey: activeApiKey, tailnet: activeTailnet } = getRuntimeTailscaleConfig(initialDb);
  if (!activeApiKey || activeApiKey.includes('এখানে-আপনার')) {
    lastSyncOk = false;
    tickCachedUsageFallback();
    return [];
  }
  if (isSyncRunning) {
    tickCachedUsageFallback();
    return Object.values(readDB().deviceCache);
  }

  isSyncRunning = true;
  try {
    const response = await fetch(`${BASE_URL}/tailnet/${activeTailnet}/devices`, {
      headers: { 'Authorization': `Bearer ${activeApiKey}` }
    });
    const data = await response.json();
    if (!response.ok) {
      lastSyncOk = false;
      tickCachedUsageFallback();
      return [];
    }

    lastSyncOk = true;
    lastSyncAt = Date.now();
    const devices = data.devices || [];
    const peerSnapshot = readLiveTailscalePeerBytes();
    const db = readDB();
    let changed = false;

    const currentIds = new Set(devices.map(d => String(d.id)));

    Object.keys(db.assignments).forEach(devId => {
      if (!currentIds.has(String(devId))) {
        const uid = db.assignments[devId];
        const u = db.users.find(x => x.id === uid);
        if (u && u.lockedDeviceId === devId) {
          u.lockedDeviceId = null;
        }
        delete db.assignments[devId];
        delete db.deviceCache[devId];
        changed = true;
      }
    });

    const keysToBurn = [];
    const devicesToAutoBlock = [];

    for (const d of devices) {
      const devId = String(d.id);
      const tags = d.tags || [];
      const isCustomerDevice = tags.includes('tag:customer') || tags.includes('tag:blocked');
      const online = isDeviceOnline(d);
      const devIp = (d.addresses && d.addresses[0]) || 'N/A';
      const devHost = d.hostname || d.name || devId;
      const isBlocked = tags.includes('tag:blocked');

      const prevCache = db.deviceCache[devId];
      if (prevCache && prevCache.connected !== online && db.assignments[devId]) {
        const owner = db.users.find(u => u.id === db.assignments[devId]);
        pushLog(
          db,
          online ? 'connect' : 'disconnect',
          `${owner ? owner.name : 'User'} (${devHost}) ${online ? 'Connected হয়েছে' : 'Disconnected হয়েছে'}`
        );
      }

      const usageEntry = updateDeviceUsage(db, devId, online, isBlocked, devIp, devHost, peerSnapshot);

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
        tags: tags,
        enabledRoutes: Array.isArray(d.enabledRoutes) ? d.enabledRoutes : [],
        keyExpiryDisabled: Boolean(d.keyExpiryDisabled),
        isCustomer: isCustomerDevice,
        usage: {
          rxBytes: usageEntry.rxBytes,
          txBytes: usageEntry.txBytes,
          totalBytes: usageEntry.totalBytes
        }
      };
      changed = true;

      if (isCustomerDevice && !db.assignments[devId]) {
        const devCreatedMs = d.created ? new Date(d.created).getTime() : Date.now();
        const awaitingUsers = db.users.filter(u =>
          u.awaitingDevice &&
          !u.lockedDeviceId &&
          !(u.existingDeviceIds || []).includes(devId)
        );

        if (awaitingUsers.length > 0) {
          awaitingUsers.sort((a, b) => {
            const diffA = Math.abs((a.keyGeneratedAt || 0) - devCreatedMs);
            const diffB = Math.abs((b.keyGeneratedAt || 0) - devCreatedMs);
            return diffA - diffB;
          });

          const matchedUser = awaitingUsers[0];
          db.assignments[devId] = matchedUser.id;
          ensureUsageEntry(db, devId, matchedUser.id);
          matchedUser.awaitingDevice = false;
          matchedUser.keyUsed = true;
          matchedUser.lockedDeviceId = devId;
          matchedUser.lockedDeviceName = devHost;
          matchedUser.lockedDeviceIp = devIp;

          if (matchedUser.authKeyId) {
            keysToBurn.push(matchedUser.authKeyId);
          }

          pushLog(
            db,
            'lock',
            `🔒 ${matchedUser.name}-এর ডিভাইস "${matchedUser.lockedDeviceName}" (${matchedUser.lockedDeviceIp}) অটো-লক হয়েছে`
          );
          changed = true;
        }
      }

      const assignedUid = db.assignments[devId];
      if (assignedUid && isCustomerDevice && !isBlocked) {
        const owner = db.users.find(u => u.id === assignedUid);
        if (owner) {
          const timeExpired = Boolean(owner.planExpiresAt && Date.now() > owner.planExpiresAt);
          const uSum = getUserUsageSummary(db, owner.id);
          const quotaExceeded = Boolean(
            owner.dataLimitType === 'gb' &&
            Number(owner.dataLimitBytes) > 0 &&
            uSum.totalBytes >= Number(owner.dataLimitBytes)
          );

          if ((timeExpired || quotaExceeded) && !owner.expiredHandled) {
            owner.expiredHandled = true;
            devicesToAutoBlock.push({ devId, userName: owner.name, devName: devHost });
            if (quotaExceeded) {
              pushLog(db, 'quota', `📊 ${owner.name}-এর ${owner.dataLimitGB} GB ডাটা লিমিট শেষ হওয়ায় "${devHost}" অটো-Deactive হয়েছে`);
            } else {
              pushLog(db, 'expiry', `⏰ ${owner.name}-এর প্ল্যানের মেয়াদ শেষ হওয়ায় "${devHost}" অটো-Deactive হয়েছে`);
            }
            changed = true;
          }
        }
      }
    }

    if (changed) writeDB(db);

    for (const kId of keysToBurn) {
      await revokeTailscaleAuthKey(kId, db);
    }
    for (const item of devicesToAutoBlock) {
      await setTailscaleDeviceTag(item.devId, false, db);
    }

    return devices;
  } catch {
    lastSyncOk = false;
    tickCachedUsageFallback();
    return [];
  } finally {
    isSyncRunning = false;
  }
}

setInterval(() => {
  syncTailscaleDevices();
}, 1000);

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

// ==================== USER APIs ====================

app.get('/api/config', (req, res) => {
  const db = readDB();
  res.json({ success: true, ...publicConfigPayload(db) });
});

app.post('/api/register', (req, res) => {
  const { name, email, phone, password } = req.body;
  if (!name || !email || !phone || !password) {
    return res.status(400).json({ success: false, error: 'সব তথ্য (নাম, ইমেইল, মোবাইল, পাসওয়ার্ড) পূরণ করুন।' });
  }
  if (password.length < 4) {
    return res.status(400).json({ success: false, error: 'পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের হতে হবে।' });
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

app.post('/api/login', (req, res) => {
  const { identifier, password } = req.body;
  if (!identifier || !password) {
    return res.status(400).json({ success: false, error: 'ইমেইল/মোবাইল এবং পাসওয়ার্ড দিন।' });
  }

  const db = readDB();
  const clean = identifier.trim().toLowerCase();
  const user = db.users.find(
    u => (u.email.toLowerCase() === clean || u.phone === identifier.trim()) && u.password === password
  );

  if (!user) {
    return res.status(401).json({ success: false, error: 'ভুল ইমেইল/মোবাইল অথবা পাসওয়ার্ড!' });
  }

  res.json({ success: true, user: sanitizeUser(user, db) });
});

app.post('/api/user/change-password', (req, res) => {
  const { userId, oldPass, newPass } = req.body;
  const db = readDB();
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });
  if (user.password !== oldPass) return res.status(400).json({ success: false, error: 'বর্তমান পাসওয়ার্ড ভুল!' });
  if (!newPass || newPass.length < 4) return res.status(400).json({ success: false, error: 'নতুন পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের দিন।' });

  user.password = newPass;
  writeDB(db);
  res.json({ success: true, message: 'পাসওয়ার্ড পরিবর্তন সফল হয়েছে!' });
});

app.get('/api/user/:id/live', (req, res) => {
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
    if (cached) {
      return {
        ...cached,
        usage: cached.usage || {
          rxBytes: uStat.rxBytes || 0,
          txBytes: uStat.txBytes || 0,
          totalBytes: uStat.totalBytes || 0
        }
      };
    }
    return {
      id: devId,
      hostname: user.lockedDeviceName || devId,
      ip: user.lockedDeviceIp || 'N/A',
      connected: true,
      lastSeen: new Date().toISOString(),
      blocked: false,
      usage: {
        rxBytes: uStat.rxBytes || 0,
        txBytes: uStat.txBytes || 0,
        totalBytes: uStat.totalBytes || 0
      }
    };
  });

  res.json({
    success: true,
    user: sanitizeUser(user, db),
    devices,
    config: publicConfigPayload(db),
    serverSyncOk: lastSyncOk
  });
});


app.post('/api/user/:id/report-traffic', (req, res) => {
  const { rxBytes = 0, txBytes = 0, deviceId } = req.body || {};
  const addRx = Math.max(0, Number(rxBytes) || 0);
  const addTx = Math.max(0, Number(txBytes) || 0);
  if (addRx === 0 && addTx === 0) {
    return res.json({ success: true });
  }

  const db = readDB();
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });

  const targetDevId = deviceId
    ? String(deviceId)
    : (user.lockedDeviceId ? String(user.lockedDeviceId) : Object.keys(db.assignments).find(k => db.assignments[k] === user.id));

  if (!targetDevId) return res.json({ success: true });

  const stat = ensureUsageEntry(db, targetDevId, user.id);
  stat.rxBytes = (Number(stat.rxBytes) || 0) + addRx;
  stat.txBytes = (Number(stat.txBytes) || 0) + addTx;
  stat.totalBytes = stat.rxBytes + stat.txBytes;
  stat.lastTickAt = Date.now();

  if (db.deviceCache[targetDevId]) {
    db.deviceCache[targetDevId].usage = {
      rxBytes: stat.rxBytes,
      txBytes: stat.txBytes,
      totalBytes: stat.totalBytes
    };
  }

  writeDB(db);
  res.json({ success: true, usage: { rxBytes: stat.rxBytes, txBytes: stat.txBytes, totalBytes: stat.totalBytes } });
});

app.post('/api/buy-plan', async (req, res) => {
  const { userId, planId, utr, isDemo } = req.body;
  const db = readDB();
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });

  const plan = db.plans.find(p => p.id === planId) || db.plans[0];
  if (!plan) return res.status(400).json({ success: false, error: 'কোনো প্ল্যান পাওয়া যায়নি।' });

  const planName = plan.name;
  const price = Number(plan.price) || 0;
  const expirySeconds = Number(plan.seconds) || computeSeconds(plan.durationValue, plan.durationUnit);

  if (user.lockedDeviceId && db.assignments[user.lockedDeviceId]) {
    const existingDev = db.deviceCache[user.lockedDeviceId];
    const now = Date.now();
    const currentExpiry = (user.planExpiresAt && user.planExpiresAt > now) ? user.planExpiresAt : now;
    const newExpiry = currentExpiry + expirySeconds * 1000;

    const qInfo = normalizePlanQuota(plan);
    user.plan = planName;
    user.dataLimitType = qInfo.dataLimitType;
    user.dataLimitGB = qInfo.dataLimitGB;
    user.dataLimitBytes = qInfo.dataLimitBytes;
    user.dataLimitLabel = qInfo.dataLimitLabel;
    user.price = (Number(user.price) || 0) + price;
    user.planExpiresAt = newExpiry;
    user.expiredHandled = false;
    user.lastPurchaseAt = new Date().toLocaleString('en-IN');
    if (!Array.isArray(user.purchases)) user.purchases = [];
    user.purchases.unshift({
      time: user.lastPurchaseAt,
      plan: `${planName} (Renew)`,
      price,
      utr: utr || 'UPI-Instant',
      note: `Locked Device: ${existingDev ? existingDev.hostname : user.lockedDeviceName}`
    });

    pushLog(db, 'renew', `♻️ ${user.name} প্ল্যান রিনিউ করেছে (${planName} - ₹${price})`);
    writeDB(db);

    if (!isDemo) {
      await setTailscaleDeviceTag(user.lockedDeviceId, true, db);
      await syncTailscaleDevices();
    }

    const updatedDB = readDB();
    const updatedUser = updatedDB.users.find(u => u.id === userId) || user;

    return res.json({
      success: true,
      renewed: true,
      message: 'আপনার লক করা ডিভাইসেই প্ল্যান রিনিউ ও Active করা হয়েছে! নতুন Key লাগবে না।',
      user: sanitizeUser(updatedUser, updatedDB)
    });
  }

  let generatedKey = '';
  let generatedKeyId = '';
  let existingDeviceIds = [];

  if (isDemo) {
    generatedKey = 'tskey-auth-DEMO-' + Math.random().toString(36).substring(2, 14).toUpperCase();
  } else {
    if (!checkApiKey(res, db)) return;
    const { apiKey: rtKey, tailnet: rtTailnet } = getRuntimeTailscaleConfig(db);
    const currentDevices = await syncTailscaleDevices();
    existingDeviceIds = currentDevices.map(d => String(d.id));
    const safeName = (user.name || 'Guest').replace(/[^a-zA-Z0-9 ]/g, '').trim().slice(0, 40) || 'Guest';

    try {
      const response = await fetch(`${BASE_URL}/tailnet/${rtTailnet}/keys`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${rtKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          capabilities: {
            devices: {
              create: {
                reusable: false,
                ephemeral: false,
                preauthorized: true,
                tags: ['tag:customer']
              }
            }
          },
          expirySeconds,
          description: `User ${safeName}`
        })
      });

      const data = await response.json();
      if (!response.ok) {
        return res.status(response.status).json({
          success: false,
          error: data.message || 'Tailscale API Error'
        });
      }
      generatedKey = data.key;
      generatedKeyId = data.id || '';
    } catch (error) {
      return res.status(500).json({ success: false, error: error.message });
    }
  }

  const freshDB = readDB();
  const freshUser = freshDB.users.find(u => u.id === userId);
  const now = Date.now();
  const expiresAt = now + expirySeconds * 1000;

  const qInfoNew = normalizePlanQuota(plan);
  freshUser.plan = planName;
  freshUser.dataLimitType = qInfoNew.dataLimitType;
  freshUser.dataLimitGB = qInfoNew.dataLimitGB;
  freshUser.dataLimitBytes = qInfoNew.dataLimitBytes;
  freshUser.dataLimitLabel = qInfoNew.dataLimitLabel;
  freshUser.price = (Number(freshUser.price) || 0) + price;
  freshUser.planExpiresAt = expiresAt;
  freshUser.expiredHandled = false;
  freshUser.authKey = generatedKey;
  freshUser.authKeyId = generatedKeyId;
  freshUser.keyUsed = false;
  freshUser.awaitingDevice = !isDemo;
  freshUser.keyGeneratedAt = now;
  freshUser.existingDeviceIds = existingDeviceIds;
  freshUser.lastPurchaseAt = new Date().toLocaleString('en-IN');

  if (!Array.isArray(freshUser.purchases)) freshUser.purchases = [];
  freshUser.purchases.unshift({
    time: freshUser.lastPurchaseAt,
    plan: planName,
    price,
    utr: utr || 'UPI-Instant',
    note: 'Single-Device Auth Key Issued'
  });

  pushLog(freshDB, 'purchase', `💳 ${freshUser.name} "${planName}" (₹${price}) কিনেছে`);
  writeDB(freshDB);

  res.json({ success: true, renewed: false, user: sanitizeUser(freshUser, freshDB), authKey: generatedKey });
});

// ==================== ADMIN APIs ====================

app.post('/api/admin/login', (req, res) => {
  const { id, password } = req.body;
  const db = readDB();
  if (id === 'admin' && password === db.adminPass) {
    return res.json({ success: true });
  }
  res.status(401).json({ success: false, error: 'ভুল Admin ID অথবা Password!' });
});


app.get('/api/admin/tailscale-config', (req, res) => {
  const db = readDB();
  const rt = getRuntimeTailscaleConfig(db);
  const savedKey = (db.tailscaleApiKey || '').trim();
  const activeKey = rt.apiKey || '';
  const maskedKey = activeKey
    ? (activeKey.length > 10 ? `${activeKey.slice(0, 8)}...${activeKey.slice(-4)}` : '••••••••')
    : 'নেই';
  res.json({
    success: true,
    hasCustomKey: Boolean(savedKey),
    maskedKey,
    tailscaleApiKey: activeKey,
    savedAdminKey: savedKey,
    tailnetName: (db.tailnetName || '').trim() || rt.tailnet,
    effectiveSource: rt.isFromAdmin ? 'Admin Panel' : (process.env.TAILSCALE_API_KEY ? '.env File' : 'Not Configured'),
    syncOk: lastSyncOk,
    lastSyncAt
  });
});

app.post('/api/admin/tailscale-key', async (req, res) => {
  const { tailscaleApiKey, tailnetName } = req.body || {};
  const cleanKey = String(tailscaleApiKey || '').trim();
  const cleanTailnet = String(tailnetName || '').trim();

  if (!cleanKey) {
    return res.status(400).json({ success: false, error: 'নতুন Tailscale API Key লিখুন।' });
  }

  const db = readDB();
  db.tailscaleApiKey = cleanKey;
  if (cleanTailnet) {
    db.tailnetName = cleanTailnet;
  }
  pushLog(db, 'admin', `🔑 অ্যাডমিন প্যানেল থেকে Tailscale API Key আপডেট করা হয়েছে (${db.tailnetName || '-'})`);
  writeDB(db);

  await syncTailscaleDevices();

  res.json({
    success: true,
    message: 'Tailscale API Key সফলভাবে সেভ ও আপডেট হয়েছে!',
    tailnetName: db.tailnetName || '-',
    maskedKey: cleanKey.length > 10 ? `${cleanKey.slice(0, 8)}...${cleanKey.slice(-4)}` : '••••••••'
  });
});

app.post('/api/admin/change-password', (req, res) => {
  const { oldPass, newPass } = req.body;
  const db = readDB();
  if (oldPass !== db.adminPass) {
    return res.status(400).json({ success: false, error: 'বর্তমান পাসওয়ার্ডটি সঠিক নয়!' });
  }
  if (!newPass || newPass.length < 4) {
    return res.status(400).json({ success: false, error: 'নতুন পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের হতে হবে।' });
  }
  db.adminPass = newPass;
  pushLog(db, 'admin', '🔑 অ্যাডমিন পাসওয়ার্ড পরিবর্তন করা হয়েছে');
  writeDB(db);
  res.json({ success: true, message: 'পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে!' });
});

app.post('/api/admin/business-settings', (req, res) => {
  const { brandName, tagline, upiId, supportPhone, noticeBanner } = req.body;
  const db = readDB();
  if (brandName) db.brandName = brandName.trim();
  if (tagline) db.tagline = tagline.trim();
  if (upiId) db.upiId = upiId.trim();
  if (supportPhone) db.supportPhone = supportPhone.trim();
  if (typeof noticeBanner === 'string') db.noticeBanner = noticeBanner.trim();
  pushLog(db, 'admin', '🏢 ব্র্যান্ডিং, নোটিশ ও পেমেন্ট সেটিংস আপডেট করা হয়েছে');
  writeDB(db);
  res.json({ success: true, message: 'সব সেটিংস সেভ হয়েছে!', config: publicConfigPayload(db) });
});

app.get('/api/admin/live-state', (req, res) => {
  const db = readDB();
  const safeUsers = db.users.map(u => sanitizeUser(u, db));
  const devices = Object.values(db.deviceCache).map(d => {
    const uStat = db.usageStats[String(d.id)] || { rxBytes: 0, txBytes: 0, totalBytes: 0 };
    return {
      ...d,
      usage: d.usage || {
        rxBytes: uStat.rxBytes || 0,
        txBytes: uStat.txBytes || 0,
        totalBytes: uStat.totalBytes || 0
      }
    };
  });

  res.json({
    success: true,
    users: safeUsers,
    devices,
    assignments: db.assignments,
    plans: db.plans,
    logs: db.logs,
    config: publicConfigPayload(db),
    syncStatus: { ok: lastSyncOk, lastSyncAt, usageSource: lastCliSource }
  });
});

app.post('/api/admin/plans/save', (req, res) => {
  const { id, name, price, durationValue, durationUnit, speed, dataLimitType, dataLimitGB, featured, features } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, error: 'প্ল্যানের নাম লিখুন।' });
  }
  const db = readDB();
  const val = Math.max(1, Number(durationValue) || 1);
  const unit = ['minutes', 'hours', 'days'].includes(durationUnit) ? durationUnit : 'days';
  const seconds = computeSeconds(val, unit);
  const durationLabel = formatDurationBn(val, unit);
  const qInfo = normalizePlanQuota({ dataLimitType, dataLimitGB });
  const cleanFeatures = Array.isArray(features) && features.length > 0
    ? features.map(f => String(f).trim()).filter(Boolean)
    : [qInfo.dataLimitLabel, '১টি ডিভাইসে অটো-লক', 'তাৎক্ষণিক Single-Device Key'];

  const planObj = {
    id: id && String(id).trim() ? String(id).trim() : ('plan-' + Date.now().toString(36)),
    name: name.trim(),
    price: Math.max(0, Number(price) || 0),
    durationValue: val,
    durationUnit: unit,
    durationLabel,
    seconds,
    speed: (speed || '100 Mbps').trim(),
    dataLimitType: qInfo.dataLimitType,
    dataLimitGB: qInfo.dataLimitGB,
    dataLimitBytes: qInfo.dataLimitBytes,
    dataLimitLabel: qInfo.dataLimitLabel,
    featured: Boolean(featured),
    features: cleanFeatures
  };

  const existingIdx = db.plans.findIndex(p => p.id === planObj.id);
  if (existingIdx >= 0) {
    db.plans[existingIdx] = planObj;
    pushLog(db, 'admin', `✏️ প্ল্যান আপডেট হয়েছে: "${planObj.name}" (₹${planObj.price} / ${durationLabel})`);
  } else {
    db.plans.push(planObj);
    pushLog(db, 'admin', `➕ নতুন কাস্টম প্ল্যান তৈরি হয়েছে: "${planObj.name}" (₹${planObj.price} / ${durationLabel})`);
  }

  writeDB(db);
  res.json({ success: true, plans: db.plans, message: 'প্ল্যান সফলভাবে সেভ হয়েছে!' });
});

app.delete('/api/admin/plans/:id', (req, res) => {
  const db = readDB();
  if (db.plans.length <= 1) {
    return res.status(400).json({ success: false, error: 'অন্তত ১টি প্ল্যান সক্রিয় থাকতে হবে।' });
  }
  const target = db.plans.find(p => p.id === req.params.id);
  db.plans = db.plans.filter(p => p.id !== req.params.id);
  if (target) pushLog(db, 'admin', `🗑️ প্ল্যান ডিলিট হয়েছে: "${target.name}"`);
  writeDB(db);
  res.json({ success: true, plans: db.plans });
});

app.post('/api/admin/grant-plan', async (req, res) => {
  const { userId, planId } = req.body;
  const db = readDB();
  const user = db.users.find(u => u.id === userId);
  const plan = db.plans.find(p => p.id === planId) || db.plans[0];
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });

  if (!checkApiKey(res, db)) return;
  const { apiKey: rtKey, tailnet: rtTailnet } = getRuntimeTailscaleConfig(db);
  const currentDevices = await syncTailscaleDevices();
  const existingDeviceIds = currentDevices.map(d => String(d.id));
  const safeName = (user.name || 'Guest').replace(/[^a-zA-Z0-9 ]/g, '').trim().slice(0, 40) || 'Guest';
  const planSecs = Number(plan.seconds) || computeSeconds(plan.durationValue, plan.durationUnit);

  try {
    const response = await fetch(`${BASE_URL}/tailnet/${rtTailnet}/keys`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${rtKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        capabilities: {
          devices: {
            create: {
              reusable: false,
              ephemeral: false,
              preauthorized: true,
              tags: ['tag:customer']
            }
          }
        },
        expirySeconds: planSecs,
        description: `User ${safeName}`
      })
    });
    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ success: false, error: data.message || 'API Error' });

    const freshDB = readDB();
    const freshUser = freshDB.users.find(u => u.id === userId);
    const now = Date.now();
    const qGrant = normalizePlanQuota(plan);
    freshUser.plan = plan.name;
    freshUser.dataLimitType = qGrant.dataLimitType;
    freshUser.dataLimitGB = qGrant.dataLimitGB;
    freshUser.dataLimitBytes = qGrant.dataLimitBytes;
    freshUser.dataLimitLabel = qGrant.dataLimitLabel;
    freshUser.planExpiresAt = now + planSecs * 1000;
    freshUser.expiredHandled = false;
    freshUser.authKey = data.key;
    freshUser.authKeyId = data.id || '';
    freshUser.keyUsed = false;
    freshUser.awaitingDevice = true;
    freshUser.keyGeneratedAt = now;
    freshUser.existingDeviceIds = existingDeviceIds;
    freshUser.lockedDeviceId = null;
    freshUser.lockedDeviceName = '';
    freshUser.lockedDeviceIp = '';
    freshUser.lastPurchaseAt = new Date().toLocaleString('en-IN');

    pushLog(freshDB, 'admin', `🎁 অ্যাডমিন ${freshUser.name}-কে "${plan.name}" Key ইস্যু করেছে`);
    writeDB(freshDB);
    res.json({ success: true, message: `${freshUser.name}-এর জন্য নতুন Key তৈরি হয়েছে!` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/reset-lock/:userId', async (req, res) => {
  const db = readDB();
  const user = db.users.find(u => u.id === req.params.userId);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });

  const oldDevId = user.lockedDeviceId;
  if (oldDevId) delete db.assignments[oldDevId];
  user.lockedDeviceId = null;
  user.lockedDeviceName = '';
  user.lockedDeviceIp = '';
  user.awaitingDevice = false;
  user.keyUsed = true;
  if (user.authKeyId) {
    await revokeTailscaleAuthKey(user.authKeyId, db);
    user.authKeyId = '';
  }

  pushLog(db, 'admin', `🔓 ${user.name}-এর ডিভাইস লক খোলা হয়েছে`);
  writeDB(db);
  res.json({ success: true, message: 'ডিভাইস লক খোলা হয়েছে। ইউজার এখন নতুন প্ল্যান নিয়ে নতুন ফোনে লগইন করতে পারবে।' });
});

app.delete('/api/admin/users/:id', (req, res) => {
  const db = readDB();
  const targetId = req.params.id;
  const targetUser = db.users.find(u => u.id === targetId);
  db.users = db.users.filter(u => u.id !== targetId);
  Object.keys(db.assignments).forEach(devId => {
    if (db.assignments[devId] === targetId) delete db.assignments[devId];
  });
  if (targetUser) pushLog(db, 'admin', `🗑️ ইউজার "${targetUser.name}" ডিলিট করা হয়েছে`);
  writeDB(db);
  res.json({ success: true });
});

app.post('/api/admin/assign-device', async (req, res) => {
  const { deviceId, userId } = req.body;
  if (!deviceId) return res.status(400).json({ success: false, error: 'Device ID প্রয়োজন।' });

  const db = readDB();
  const devKey = String(deviceId);

  const prevOwnerId = db.assignments[devKey];
  if (prevOwnerId) {
    const prevUser = db.users.find(u => u.id === prevOwnerId);
    if (prevUser && prevUser.lockedDeviceId === devKey) {
      prevUser.lockedDeviceId = null;
      prevUser.lockedDeviceName = '';
      prevUser.lockedDeviceIp = '';
    }
  }

  if (!userId) {
    delete db.assignments[devKey];
    writeDB(db);
    return res.json({ success: true, message: 'ডিভাইস আন-অ্যাসাইন করা হয়েছে।' });
  }

  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });

  if (user.lockedDeviceId && user.lockedDeviceId !== devKey) {
    delete db.assignments[user.lockedDeviceId];
  }

  const devInfo = db.deviceCache[devKey] || {};
  db.assignments[devKey] = user.id;
  ensureUsageEntry(db, devKey, user.id);
  user.awaitingDevice = false;
  user.keyUsed = true;
  user.lockedDeviceId = devKey;
  user.lockedDeviceName = devInfo.hostname || devKey;
  user.lockedDeviceIp = devInfo.ip || 'N/A';

  if (user.authKeyId) {
    await revokeTailscaleAuthKey(user.authKeyId, db);
    user.authKeyId = '';
  }

  pushLog(db, 'admin', `🔗 "${devInfo.hostname || devKey}" ডিভাইসটি ${user.name}-এর নামে লক করা হয়েছে`);
  writeDB(db);
  res.json({ success: true, message: `ডিভাইসটি "${user.name}"-এর নামে লক করা হয়েছে।` });
});


app.post('/api/admin/sync-now', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const devs = await syncTailscaleDevices();
  const afterDb = readDB();
  res.json({
    success: true,
    message: `Tailscale সার্ভারের সাথে সিঙ্ক সম্পন্ন হয়েছে (${devs.length} ডিভাইস)।`,
    devices: Object.values(afterDb.deviceCache)
  });
});

app.post('/api/admin/devices/:id/authorize', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { authorized = true } = req.body || {};
  const { apiKey: rtKey } = getRuntimeTailscaleConfig(db);
  try {
    const response = await fetch(`${BASE_URL}/device/${req.params.id}/authorized`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${rtKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ authorized: Boolean(authorized) })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(response.status).json({ success: false, error: data.message || 'Authorize update failed' });
    }
    const dbAuth = readDB();
    const dev = dbAuth.deviceCache[String(req.params.id)];
    if (dev) dev.authorized = Boolean(authorized);
    pushLog(dbAuth, 'admin', `${authorized ? '✅ Authorized' : '⛔ Deauthorized'} ডিভাইস: ${dev ? dev.hostname : req.params.id}`);
    writeDB(dbAuth);
    await syncTailscaleDevices();
    res.json({ success: true, authorized: Boolean(authorized) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:id/exit-node', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { advertiseExitNode = true } = req.body || {};
  const { apiKey: rtKey } = getRuntimeTailscaleConfig(db);
  try {
    const response = await fetch(`${BASE_URL}/device/${req.params.id}/preferences`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${rtKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ advertiseExitNode: Boolean(advertiseExitNode) })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(response.status).json({ success: false, error: data.message || 'Exit node preference failed' });
    }
    const dbExit = readDB();
    const dev = dbExit.deviceCache[String(req.params.id)];
    if (dev) dev.isExitNode = Boolean(advertiseExitNode);
    pushLog(dbExit, 'admin', `🚪 ${dev ? dev.hostname : req.params.id} — Exit Node ${advertiseExitNode ? 'চালু' : 'বন্ধ'} করা হয়েছে`);
    writeDB(dbExit);
    res.json({ success: true, advertiseExitNode: Boolean(advertiseExitNode) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:id/reset-usage', (req, res) => {
  const db = readDB();
  const key = String(req.params.id);
  if (db.usageStats[key]) {
    db.usageStats[key].rxBytes = 0;
    db.usageStats[key].txBytes = 0;
    db.usageStats[key].totalBytes = 0;
    db.usageStats[key].lastTickAt = Date.now();
  }
  if (db.deviceCache[key]) {
    db.deviceCache[key].usage = { rxBytes: 0, txBytes: 0, totalBytes: 0 };
  }
  const devName = db.deviceCache[key] ? db.deviceCache[key].hostname : key;
  pushLog(db, 'admin', `🔄 "${devName}" ডিভাইসের ডাটা কাউন্টার রিসেট করা হয়েছে`);
  writeDB(db);
  res.json({ success: true, message: 'ডাটা কাউন্টার রিসেট হয়েছে।' });
});



app.post('/api/admin/tailscale-auth-keys/import', (req, res) => {
  const { authKey, label, tags = ['tag:customer'], expiresAt = null } = req.body || {};
  const cleanKey = String(authKey || '').trim();
  if (!cleanKey) {
    return res.status(400).json({ success: false, error: 'Auth Key লিখুন (যেমন: tskey-auth-...)।' });
  }

  const db = readDB();
  if (!Array.isArray(db.importedAuthKeys)) db.importedAuthKeys = [];

  const entry = {
    id: 'KEY-' + Date.now().toString(36),
    key: cleanKey,
    label: String(label || 'Admin Added Auth Key').trim() || 'Admin Added Auth Key',
    tags: Array.isArray(tags) ? tags.map(t => String(t).trim()).filter(Boolean) : ['tag:customer'],
    createdAt: new Date().toLocaleString('en-IN'),
    expiresAt: expiresAt || null,
    assignedUserId: null,
    revoked: false
  };

  db.importedAuthKeys.unshift(entry);
  pushLog(db, 'admin', `🔑 অ্যাডমিন প্যানেলে নতুন Auth Key যোগ হয়েছে: "${entry.label}"`);
  writeDB(db);

  res.json({ success: true, message: 'Auth Key সফলভাবে অ্যাডমিন প্যানেলে যোগ হয়েছে!', keyItem: entry });
});

app.get('/api/admin/tailscale-auth-keys/imported', (req, res) => {
  const db = readDB();
  res.json({ success: true, keys: Array.isArray(db.importedAuthKeys) ? db.importedAuthKeys : [] });
});

app.post('/api/admin/tailscale-auth-keys/:id/assign', (req, res) => {
  const { userId } = req.body || {};
  const db = readDB();
  if (!Array.isArray(db.importedAuthKeys)) db.importedAuthKeys = [];
  const item = db.importedAuthKeys.find(k => k.id === req.params.id);
  if (!item) return res.status(404).json({ success: false, error: 'Auth Key পাওয়া যায়নি।' });

  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });

  item.assignedUserId = user.id;
  user.authKey = item.key;
  user.keyUsed = false;
  user.awaitingDevice = true;
  user.keyGeneratedAt = Date.now();
  user.lockedDeviceId = null;
  user.lockedDeviceName = '';
  user.lockedDeviceIp = '';

  pushLog(db, 'admin', `🔗 Auth Key "${item.label}" ইউজার ${user.name}-কে অ্যাসাইন করা হয়েছে`);
  writeDB(db);

  res.json({ success: true, message: `Auth Key "${user.name}"-এর প্যানেলে সেট হয়েছে!` });
});

app.delete('/api/admin/tailscale-auth-keys/imported/:id', (req, res) => {
  const db = readDB();
  if (!Array.isArray(db.importedAuthKeys)) db.importedAuthKeys = [];
  db.importedAuthKeys = db.importedAuthKeys.filter(k => k.id !== req.params.id);
  pushLog(db, 'admin', `🗑️ অ্যাডমিন তালিকা থেকে Auth Key মুছে ফেলা হয়েছে`);
  writeDB(db);
  res.json({ success: true });
});

app.get('/api/admin/tailscale-keys', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { apiKey: rtKey, tailnet: rtTailnet } = getRuntimeTailscaleConfig(db);
  try {
    const response = await fetch(`${BASE_URL}/tailnet/${rtTailnet}/keys`, {
      headers: { 'Authorization': `Bearer ${rtKey}` }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(response.status).json({ success: false, error: data.message || 'Keys fetch failed' });
    }
    res.json({ success: true, keys: data.keys || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/tailscale-keys', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { apiKey: rtKey, tailnet: rtTailnet } = getRuntimeTailscaleConfig(db);
  const {
    description = 'Admin Generated Key',
    expirySeconds = 86400,
    reusable = false,
    ephemeral = false,
    preauthorized = true,
    tags = ['tag:customer']
  } = req.body || {};

  try {
    const cleanTags = Array.isArray(tags) && tags.length > 0
      ? tags.map(t => String(t).trim()).filter(Boolean)
      : ['tag:customer'];

    const response = await fetch(`${BASE_URL}/tailnet/${rtTailnet}/keys`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${rtKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        capabilities: {
          devices: {
            create: {
              reusable: Boolean(reusable),
              ephemeral: Boolean(ephemeral),
              preauthorized: Boolean(preauthorized),
              tags: cleanTags
            }
          }
        },
        expirySeconds: Math.max(60, Number(expirySeconds) || 86400),
        description: String(description || 'Admin Key').trim().slice(0, 60)
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(response.status).json({ success: false, error: data.message || 'Key create failed' });
    }
    const dbKey = readDB();
    pushLog(dbKey, 'admin', `🔑 নতুন Tailscale Key তৈরি হয়েছে: "${description}" (${cleanTags.join(', ')})`);
    writeDB(dbKey);
    res.json({ success: true, keyData: data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/admin/tailscale-keys/:keyId', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { apiKey: rtKey, tailnet: rtTailnet } = getRuntimeTailscaleConfig(db);
  try {
    const response = await fetch(`${BASE_URL}/tailnet/${rtTailnet}/keys/${req.params.keyId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${rtKey}` }
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      return res.status(response.status).json({ success: false, error: data.message || 'Key delete failed' });
    }
    const dbDelKey = readDB();
    pushLog(dbDelKey, 'admin', `🗑️ Tailscale Key ডিলিট/Revoke হয়েছে (${req.params.keyId})`);
    writeDB(dbDelKey);
    res.json({ success: true, message: 'Tailscale Key রিমুভ করা হয়েছে।' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:id/tags', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { apiKey: rtKey } = getRuntimeTailscaleConfig(db);
  const { tags } = req.body || {};
  const tagList = Array.isArray(tags) ? tags.map(t => String(t).trim()).filter(Boolean) : [];
  try {
    const response = await fetch(`${BASE_URL}/device/${req.params.id}/tags`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${rtKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ tags: tagList })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(response.status).json({ success: false, error: data.message || 'Tags update failed' });
    }
    const dbTag = readDB();
    const dev = dbTag.deviceCache[String(req.params.id)];
    if (dev) {
      dev.tags = tagList;
      dev.blocked = tagList.includes('tag:blocked');
      dev.isCustomer = tagList.includes('tag:customer') || tagList.includes('tag:blocked');
    }
    pushLog(dbTag, 'admin', `🏷️ ${dev ? dev.hostname : req.params.id} Tags আপডেট: [${tagList.join(', ')}]`);
    writeDB(dbTag);
    await syncTailscaleDevices();
    res.json({ success: true, tags: tagList });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:id/routes', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { apiKey: rtKey } = getRuntimeTailscaleConfig(db);
  const { routes } = req.body || {};
  const routeList = Array.isArray(routes) ? routes.map(r => String(r).trim()).filter(Boolean) : [];
  try {
    const response = await fetch(`${BASE_URL}/device/${req.params.id}/routes`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${rtKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ routes: routeList })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(response.status).json({ success: false, error: data.message || 'Routes update failed' });
    }
    const dbRt = readDB();
    const dev = dbRt.deviceCache[String(req.params.id)];
    if (dev) dev.enabledRoutes = routeList;
    pushLog(dbRt, 'admin', `🛣️ ${dev ? dev.hostname : req.params.id} Routes আপডেট: [${routeList.join(', ')}]`);
    writeDB(dbRt);
    res.json({ success: true, routes: routeList });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:id/key-expiry', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { apiKey: rtKey } = getRuntimeTailscaleConfig(db);
  const { keyExpiryDisabled = true } = req.body || {};
  try {
    const response = await fetch(`${BASE_URL}/device/${req.params.id}/key`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${rtKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ keyExpiryDisabled: Boolean(keyExpiryDisabled) })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(response.status).json({ success: false, error: data.message || 'Key expiry update failed' });
    }
    const dbExp = readDB();
    const dev = dbExp.deviceCache[String(req.params.id)];
    if (dev) dev.keyExpiryDisabled = Boolean(keyExpiryDisabled);
    pushLog(dbExp, 'admin', `🔐 ${dev ? dev.hostname : req.params.id} — Key Expiry ${keyExpiryDisabled ? 'Disable (Never Expire)' : 'Enable'}`);
    writeDB(dbExp);
    res.json({ success: true, keyExpiryDisabled: Boolean(keyExpiryDisabled) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/devices/:id/status', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { active } = req.body;
  const ok = await setTailscaleDeviceTag(req.params.id, active, db);
  if (!ok) return res.status(500).json({ success: false, error: 'স্ট্যাটাস আপডেট ব্যর্থ হয়েছে।' });

  const dbAfter = readDB();
  const dev = dbAfter.deviceCache[String(req.params.id)];
  if (dev) dev.blocked = !active;
  pushLog(dbAfter, 'admin', `${active ? '✅ Active' : '⛔ Deactive'} করা হয়েছে: ${dev ? dev.hostname : req.params.id}`);
  writeDB(dbAfter);
  await syncTailscaleDevices();
  res.json({ success: true, active });
});

app.delete('/api/devices/:id', async (req, res) => {
  const db = readDB();
  if (!checkApiKey(res, db)) return;
  const { apiKey: rtKey } = getRuntimeTailscaleConfig(db);
  try {
    const response = await fetch(`${BASE_URL}/device/${req.params.id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${rtKey}` }
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      return res.status(response.status).json({ success: false, error: data.message || 'Device delete failed' });
    }
    const dbAfterDel = readDB();
    const devId = String(req.params.id);
    const ownerId = db.assignments[devId];
    if (ownerId) {
      const owner = db.users.find(u => u.id === ownerId);
      if (owner && owner.lockedDeviceId === devId) {
        owner.lockedDeviceId = null;
        owner.lockedDeviceName = '';
        owner.lockedDeviceIp = '';
      }
    }
    const devName = db.deviceCache[devId] ? db.deviceCache[devId].hostname : devId;
    delete db.assignments[devId];
    delete db.deviceCache[devId];
    pushLog(db, 'admin', `🗑️ ডিভাইস "${devName}" স্থায়ীভাবে Revoke করা হয়েছে`);
    writeDB(db);
    res.json({ success: true, message: 'ডিভাইস স্থায়ীভাবে রিমুভ করা হয়েছে।' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.delete('/api/admin/logs', (req, res) => {
  const db = readDB();
  db.logs = [];
  writeDB(db);
  res.json({ success: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('======================================================');
  console.log(`HomeNet Fiber ISP v25 চালু হয়েছে: http://localhost:${PORT}`);
  console.log('Custom Plan Builder + Enterprise ISP UI + Live Data Usage (KB/MB/GB) সক্রিয়!');
  console.log('======================================================');
  syncTailscaleDevices();
});
