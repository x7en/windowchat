/*
 * WindowChat Room Export — Bookmarklet Loader
 *
 * This script is loaded by a bookmarklet into the Lovable chat page.
 * It runs in that page's origin, so it can read localStorage (room ID,
 * encryption key, auth session) and make authenticated API calls to the
 * old Supabase project directly.
 *
 * Served at: https://windowchat.vercel.app/export-bookmarklet.js
 */
(function () {
  'use strict';

  if (window.__wcExportPanel) {
    var p = window.__wcExportPanel;
    p.style.display = p.style.display === 'none' ? 'flex' : 'none';
    return;
  }

  /* ================================================================
   * Crypto helpers — same AES-256-GCM format as the app
   * ================================================================ */

  function fromBase64(value) {
    var binary = atob(value);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function importRoomKey(exported) {
    var raw = fromBase64(exported.trim());
    return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
  }

  function isCiphertext(s) {
    return !!s && s.charAt(0) === '{' && s.indexOf('"iv"') !== -1 && s.indexOf('"ct"') !== -1;
  }

  function decryptText(key, stored) {
    return crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(JSON.parse(stored).iv) },
      key,
      fromBase64(JSON.parse(stored).ct)
    ).then(function (plain) {
      return new TextDecoder().decode(plain);
    }).catch(function () {
      return '[decryption failed]';
    });
  }

  function decryptBlob(key, data) {
    return data.arrayBuffer().then(function (buf) {
      var arr = new Uint8Array(buf);
      var iv = arr.slice(0, 12);
      var ct = arr.slice(12);
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
    }).then(function (plain) {
      return new Blob([plain]);
    });
  }

  /* ================================================================
   * Config detection — find everything from the page itself
   * ================================================================ */

  function findAuthSession() {
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (!key) continue;
      var match = key.match(/^sb[-.]([a-z0-9]+)[-.]auth[-.]token$/i);
      if (!match) continue;
      var value = localStorage.getItem(key);
      if (!value) continue;
      try {
        var session = JSON.parse(value);
        if (session.access_token) {
          return {
            ref: match[1],
            url: 'https://' + match[1] + '.supabase.co',
            accessToken: session.access_token,
            refreshToken: session.refresh_token || null,
            expiresAt: session.expires_at || 0,
          };
        }
      } catch (e) { /* not JSON, skip */ }
    }
    return null;
  }

  function findAnonKey(expectedUrl) {
    var i, j;

    /* 1 — check inline scripts in the page HTML */
    var html = document.documentElement.outerHTML;
    var inline = extractKeyFromText(html, expectedUrl);
    if (inline) return inline;

    /* 2 — check global variables */
    var globals = ['__supabase', 'supabase', '__lovable', 'lovable'];
    for (j = 0; j < globals.length; j++) {
      var g = window[globals[j]];
      if (g && g.supabaseUrl && g.supabaseKey) return { anonKey: g.supabaseKey, url: g.supabaseUrl };
      if (g && g.supabase && g.supabase.supabaseUrl) return { anonKey: g.supabase.supabaseKey, url: g.supabase.supabaseUrl };
    }

    /* 3 — fetch external same-origin scripts and search them */
    var scripts = Array.prototype.slice.call(document.querySelectorAll('script[src]'));
    var sameOrigin = scripts.filter(function (s) {
      try { return new URL(s.src, location.href).origin === location.origin; } catch (e) { return false; }
    });

    /* search the biggest chunks first — the app bundle is usually larger than vendor */
    return fetchAndSearch(sameOrigin.map(function (s) { return s.src; }), expectedUrl);
  }

  function fetchAndSearch(urls, expectedUrl) {
    return new Promise(function (resolve) {
      if (urls.length === 0) return resolve(null);
      var resolved = false;
      var remaining = urls.length;

      urls.forEach(function (url) {
        fetch(url).then(function (r) { return r.text(); }).then(function (text) {
          if (resolved) return;
          var found = extractKeyFromText(text, expectedUrl);
          if (found) { resolved = true; resolve(found); return; }
          remaining--;
          if (remaining === 0) resolve(null);
        }).catch(function () {
          if (resolved) return;
          remaining--;
          if (remaining === 0) resolve(null);
        });
      });
    });
  }

  function extractKeyFromText(text, expectedUrl) {
    if (!text) return null;
    var urlMatch = text.match(/https:\/\/([a-z0-9]{15,})\.supabase\.co/i);
    if (!urlMatch) return null;

    var url = urlMatch[0];
    var urlIdx = text.indexOf(url);
    if (urlIdx === -1) return null;

    /* search a window around the URL occurrence */
    var window = text.substring(Math.max(0, urlIdx - 3000), Math.min(text.length, urlIdx + 3000));

    /* JWT format: three base64url segments separated by dots */
    var keys = window.match(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g);
    if (keys && keys.length > 0) {
      keys.sort(function (a, b) { return b.length - a.length; });
      return { anonKey: keys[0], url: url };
    }

    /* fallback: just eyJ without dots */
    keys = window.match(/eyJ[A-Za-z0-9_-]{100,}/g);
    if (keys && keys.length > 0) {
      keys.sort(function (a, b) { return b.length - a.length; });
      return { anonKey: keys[0], url: url };
    }

    return null;
  }

  function normalizeRoomId(id) {
    if (!id) return '';
    return id.trim().toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '');
  }

  /* ================================================================
   * API calls — raw fetch to Supabase REST + Storage
   * ================================================================ */

  function apiHeaders(anonKey, accessToken) {
    return {
      'apikey': anonKey,
      'Authorization': 'Bearer ' + accessToken,
    };
  }

  function refreshSession(url, anonKey, refreshToken) {
    return fetch(url + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': anonKey },
      body: JSON.stringify({ refresh_token: refreshToken }),
    }).then(function (r) {
      if (!r.ok) throw new Error('Session refresh failed (' + r.status + ')');
      return r.json();
    });
  }

  function fetchMessagesPage(url, anonKey, accessToken, roomId, offset) {
    var u = url + '/rest/v1/messages'
      + '?room_id=eq.' + encodeURIComponent(roomId)
      + '&select=*'
      + '&order=created_at.asc'
      + '&limit=1000'
      + '&offset=' + offset;
    return fetch(u, { headers: apiHeaders(anonKey, accessToken) }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error('Messages fetch failed (' + r.status + '): ' + t); });
      return r.json();
    });
  }

  function downloadMedia(url, anonKey, accessToken, path) {
    return fetch(url + '/storage/v1/object/authenticated/chat-media/' + path, {
      headers: apiHeaders(anonKey, accessToken),
    }).then(function (r) {
      if (!r.ok) throw new Error('Media download failed (' + r.status + ')');
      return r.blob();
    });
  }

  /* ================================================================
   * JSZip loader (from CDN)
   * ================================================================ */

  function loadJSZip() {
    return new Promise(function (resolve, reject) {
      if (window.JSZip) return resolve(window.JSZip);
      var s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
      s.onload = function () {
        if (window.JSZip) resolve(window.JSZip);
        else reject(new Error('JSZip loaded but not available'));
      };
      s.onerror = function () { reject(new Error('Could not load JSZip from CDN')); };
      document.head.appendChild(s);
    });
  }

  /* ================================================================
   * UI
   * ================================================================ */

  var overlay = document.createElement('div');
  overlay.id = 'wc-export-panel';
  window.__wcExportPanel = overlay;
  overlay.style.cssText = [
    'position:fixed', 'top:0', 'left:0', 'right:0', 'bottom:0',
    'z-index:2147483647', 'background:rgba(0,0,0,0.6)',
    'display:flex', 'align-items:center', 'justify-content:center',
  ].join(';');

  var card = document.createElement('div');
  card.style.cssText = [
    'background:#fff', 'border-radius:12px', 'padding:24px',
    'width:92%', 'max-width:500px', 'max-height:88vh', 'overflow-y:auto',
    'font-family:system-ui,-apple-system,sans-serif', 'font-size:15px',
    'color:#222', 'box-shadow:0 8px 32px rgba(0,0,0,0.35)',
    'line-height:1.5',
  ].join(';');

  function el(tag, style, content) {
    var e = document.createElement(tag);
    if (style) e.style.cssText = style;
    if (content !== undefined) e.textContent = content;
    return e;
  }

  function input(style, value, placeholder) {
    var e = document.createElement('input');
    e.style.cssText = 'display:block;width:100%;padding:10px;border:1px solid #ccc;border-radius:6px;font-size:15px;box-sizing:border-box;margin-top:4px;' + (style || '');
    if (value) e.value = value;
    if (placeholder) e.placeholder = placeholder;
    return e;
  }

  function label(text) {
    var e = document.createElement('label');
    e.style.cssText = 'display:block;margin-bottom:14px;font-weight:600;font-size:14px';
    var span = el('span', '', text);
    e.appendChild(span);
    return e;
  }

  function btn(text, onClick, style) {
    var e = document.createElement('button');
    e.textContent = text;
    e.style.cssText = 'padding:14px 28px;font-size:17px;border:none;border-radius:8px;cursor:pointer;background:#0078d4;color:#fff;font-weight:600;width:100%;' + (style || '');
    e.addEventListener('click', onClick);
    return e;
  }

  /* Build the UI */
  var title = el('h2', 'margin:0 0 4px;font-size:22px', 'Export Room');
  var subtitle = el('p', 'margin:0 0 18px;color:#666;font-size:13px',
    'Downloads every message and media file from this room as a decrypted ZIP.');

  var statusArea = el('div', 'margin-bottom:14px');
  var progressArea = el('div', 'margin-bottom:14px');
  var errorArea = el('div', 'margin-bottom:14px');

  var detectStatus = el('div', 'padding:10px;background:#f0f4ff;border-radius:6px;font-size:13px;margin-bottom:14px', 'Detecting configuration…');

  /* Config fields (shown if auto-detect fails or for confirmation) */
  var roomIdInput = input('', '', 'room-id');
  var encKeyInput = input('font-family:monospace;font-size:12px', '', 'Paste encryption key (base64)…');

  /* Hidden fields for detected config */
  var config = {
    url: '', anonKey: '', accessToken: '', refreshToken: '',
    expiresAt: 0, roomId: '', encKey: '',
  };

  /* Export button */
  var exportBtn = btn('Export ZIP', function () { doExport(); }, 'opacity:0.5;pointer-events:none;');

  /* Close button */
  var closeBtn = el('button', 'position:absolute;top:12px;right:16px;background:none;border:none;font-size:24px;cursor:pointer;color:#999;padding:4px;line-height:1', '\u00d7');
  closeBtn.addEventListener('click', function () { overlay.style.display = 'none'; });

  card.style.position = 'relative';
  card.appendChild(closeBtn);
  card.appendChild(title);
  card.appendChild(subtitle);
  card.appendChild(detectStatus);

  var roomIdLabel = label('Room ID');
  roomIdLabel.appendChild(roomIdInput);
  card.appendChild(roomIdLabel);

  var encKeyLabel = label('Encryption Key');
  encKeyLabel.appendChild(encKeyInput);
  card.appendChild(encKeyLabel);

  card.appendChild(exportBtn);
  card.appendChild(progressArea);
  card.appendChild(statusArea);
  card.appendChild(errorArea);

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  /* ================================================================
   * Status / progress helpers
   * ================================================================ */

  function setStatus(text, color) {
    statusArea.textContent = '';
    var p = el('p', 'margin:0;font-size:14px;color:' + (color || '#333'), text);
    statusArea.appendChild(p);
  }

  function setError(text) {
    errorArea.textContent = '';
    var p = el('p', 'margin:0;color:#c00;font-size:14px;background:#fee;padding:10px;border-radius:6px', '\u2717 ' + text);
    errorArea.appendChild(p);
  }

  function clearError() { errorArea.textContent = ''; }

  function setProgress(current, max) {
    progressArea.textContent = '';
    if (max <= 0) return;
    var wrap = el('div', 'margin-top:10px');
    var bar = el('div', 'background:#eee;height:22px;border-radius:11px;overflow:hidden');
    var fill = el('div', 'background:#0078d4;height:100%;width:' + Math.min(100, (current / max) * 100) + '%;transition:width 0.3s');
    bar.appendChild(fill);
    wrap.appendChild(bar);
    wrap.appendChild(el('p', 'font-size:13px;margin:4px 0 0', current + ' / ' + max));
    progressArea.appendChild(wrap);
  }

  function enableBtn() {
    exportBtn.style.opacity = '1';
    exportBtn.style.pointerEvents = 'auto';
  }

  /* ================================================================
   * Init — detect config
   * ================================================================ */

  (function detect() {
    /* Room ID from localStorage */
    var storedRoom = localStorage.getItem('retro-chat-room') || '';
    config.roomId = normalizeRoomId(storedRoom);
    roomIdInput.value = storedRoom;

    /* Encryption key from localStorage */
    if (config.roomId) {
      var key = localStorage.getItem('encKey:' + config.roomId);
      if (key) {
        config.encKey = key;
        encKeyInput.value = key;
      }
    }

    /* Auth session from localStorage */
    var session = findAuthSession();
    if (!session) {
      detectStatus.textContent = '\u26a0 Could not find your Supabase session. Open the chat page first, then run this again.';
      detectStatus.style.background = '#fff3cd';
      detectStatus.style.color = '#856404';
      if (config.roomId && config.encKey) enableBtn();
      return;
    }

    config.url = session.url;
    config.accessToken = session.accessToken;
    config.refreshToken = session.refreshToken;
    config.expiresAt = session.expiresAt;

    detectStatus.textContent = 'Found Supabase project: ' + session.ref + '. Searching for API key…';

    /* Find the anon key from page scripts */
    findAnonKey(config.url).then(function (found) {
      if (found && found.anonKey) {
        config.anonKey = found.anonKey;
        if (found.url) config.url = found.url;
        detectStatus.textContent = '\u2713 Configuration detected. Room: ' + config.roomId + ', key: loaded.';
        detectStatus.style.background = '#d4edda';
        detectStatus.style.color = '#155724';
        enableBtn();
      } else {
        detectStatus.textContent = '\u26a0 Could not auto-detect the API key. You can still export if you paste the room ID and encryption key above. Close this, view-source the page, search for \u201csupabase\u201d to find the key.';
        detectStatus.style.background = '#fff3cd';
        detectStatus.style.color = '#856404';
        if (config.roomId && config.encKey) enableBtn();
      }
    });
  })();

  /* ================================================================
   * Export
   * ================================================================ */

  function extFor(mediaType, fileName) {
    if (fileName && fileName.indexOf('.') !== -1) {
      var ext = fileName.split('.').pop();
      if (ext) return ext.toLowerCase();
    }
    switch (mediaType) {
      case 'image': return 'jpg';
      case 'video': return 'mp4';
      case 'audio': return 'webm';
      case 'document': return 'pdf';
      default: return 'bin';
    }
  }

  function doExport() {
    clearError();
    setStatus('');
    exportBtn.style.opacity = '0.5';
    exportBtn.style.pointerEvents = 'none';

    var rid = normalizeRoomId(roomIdInput.value);
    var keyStr = encKeyInput.value.trim();

    if (!rid) { setError('Enter the room ID.'); enableBtn(); return; }
    if (!keyStr) { setError('Enter the encryption key.'); enableBtn(); return; }
    if (!config.anonKey) { setError('API key not detected. Close this panel, open the chat page, then run the bookmarklet again.'); enableBtn(); return; }
    if (!config.accessToken) { setError('No auth session found. Open the chat page first.'); enableBtn(); return; }

    Promise.resolve()
      .then(function () { return importRoomKey(keyStr); })
      .then(function (cryptoKey) {
        return ensureSession().then(function () {
          return runExport(rid, keyStr, cryptoKey);
        });
      })
      .catch(function (e) {
        setError(e.message || String(e));
        enableBtn();
      });
  }

  function ensureSession() {
    var now = Math.floor(Date.now() / 1000);
    if (config.expiresAt && config.expiresAt > now + 60) {
      return Promise.resolve(); /* still valid */
    }
    if (!config.refreshToken) {
      return Promise.resolve(); /* try anyway, might still work */
    }
    setStatus('Refreshing session…');
    return refreshSession(config.url, config.anonKey, config.refreshToken).then(function (session) {
      if (session.access_token) {
        config.accessToken = session.access_token;
        config.expiresAt = session.expires_at || 0;
      }
    }).catch(function () {
      /* refresh failed — try with the existing token anyway */
    });
  }

  function runExport(rid, keyStr, cryptoKey) {
    var JSZipInstance;
    var zip;
    var mediaFolder;

    return loadJSZip()
      .then(function (J) {
        JSZipInstance = J;
        zip = new J();
        mediaFolder = zip.folder('media');
      })
      .then(function () {
        /* room metadata */
        setStatus('Fetching room info…');
        return fetch(config.url + '/rest/v1/rooms_public?id=eq.' + encodeURIComponent(rid) + '&select=*', {
          headers: apiHeaders(config.anonKey, config.accessToken),
        }).then(function (r) { return r.json(); }).catch(function () { return []; });
      })
      .then(function (rooms) {
        var roomMeta = (rooms && rooms[0]) ? rooms[0] : { id: rid };
        zip.file('room.json', JSON.stringify(roomMeta, null, 2));
        return roomMeta;
      })
      .then(function () {
        /* fetch all messages, paginated */
        setStatus('Fetching messages…');
        var all = [];
        var offset = 0;

        function nextPage() {
          return fetchMessagesPage(config.url, config.anonKey, config.accessToken, rid, offset).then(function (rows) {
            if (!rows || rows.length === 0) return all;
            all = all.concat(rows);
            setProgress(all.length, Math.max(all.length, rows.length === 1000 ? all.length + 1000 : all.length));
            if (rows.length < 1000) return all;
            offset += 1000;
            return nextPage();
          });
        }

        return nextPage().then(function () { return all; });
      })
      .then(function (all) {
        if (!all || all.length === 0) {
          throw new Error('No messages found for room "' + rid + '". Check the room ID, or make sure you are a member of this room.');
        }

        setStatus('Decrypting ' + all.length + ' messages…');
        setProgress(0, all.length);

        var results = [];

        function processOne(i) {
          if (i >= all.length) return Promise.resolve(results);

          var msg = all[i];
          var entry = {
            id: msg.id,
            sender_name: msg.sender_name,
            sender_user_id: msg.sender_user_id,
            media_type: msg.media_type,
            file_name: msg.file_name,
            file_size: msg.file_size,
            duration_seconds: msg.duration_seconds,
            created_at: msg.created_at,
            media_encrypted: msg.media_encrypted,
            content: null,
            media_file: null,
            decryption_status: 'ok',
          };

          var textPromise = Promise.resolve();
          if (msg.content) {
            if (isCiphertext(msg.content)) {
              textPromise = decryptText(cryptoKey, msg.content).then(function (dec) {
                entry.content = dec;
                if (dec === '[decryption failed]') entry.decryption_status = 'failed';
              });
            } else {
              entry.content = msg.content;
              entry.decryption_status = 'plaintext';
            }
          }

          var mediaPromise = Promise.resolve();
          if (msg.media_path) {
            if (/^https?:\/\//.test(msg.media_path)) {
              entry.media_file = msg.media_path;
              entry.decryption_status = 'legacy_url';
            } else {
              mediaPromise = downloadMedia(config.url, config.anonKey, config.accessToken, msg.media_path)
                .then(function (blob) {
                  if (msg.media_encrypted === false) return blob;
                  return decryptBlob(cryptoKey, blob);
                })
                .then(function (finalBlob) {
                  var ext = extFor(msg.media_type, msg.file_name);
                  var fname = msg.id + '.' + ext;
                  mediaFolder.file(fname, finalBlob);
                  entry.media_file = 'media/' + fname;
                })
                .catch(function () {
                  entry.decryption_status = 'media_failed';
                });
            }
          }

          return Promise.all([textPromise, mediaPromise]).then(function () {
            results.push(entry);
            setProgress(i + 1, all.length);
            return processOne(i + 1);
          });
        }

        return processOne(0);
      })
      .then(function (results) {
        zip.file('messages.json', JSON.stringify(results, null, 2));

        var textCount = results.filter(function (m) { return m.content; }).length;
        var mediaCount = results.filter(function (m) {
          return m.media_file && !/^https?:\/\//.test(String(m.media_file));
        }).length;
        var failedCount = results.filter(function (m) {
          return String(m.decryption_status).indexOf('failed') !== -1;
        }).length;

        var roomName = rid;
        try {
          var roomJson = JSON.parse(zip.file('room.json').asText());
          if (roomJson.name) roomName = roomJson.name;
        } catch (e) {}

        zip.file('EXPORT-NOTES.txt', [
          'WindowChat Room Export',
          'Room: ' + roomName,
          'Room ID: ' + rid,
          'Exported: ' + new Date().toISOString(),
          'Total messages: ' + results.length,
          'Text messages: ' + textCount,
          'Media files: ' + mediaCount,
          'Failures: ' + failedCount,
          '',
          'This ZIP contains DECRYPTED messages and media in plaintext.',
          'Keep it private. Delete it after importing into the new site.',
          '',
          'messages.json  - all messages with decrypted content + metadata',
          'media/         - decrypted media files named by message ID',
          'room.json      - room metadata',
        ].join('\n'));

        setStatus('Building ZIP…');
        return zip.generateAsync({ type: 'blob' }).then(function (blob) {
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = 'windowchat-export-' + rid + '.zip';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(url); }, 60000);

          setStatus('Done! Exported ' + results.length + ' messages and ' + mediaCount + ' media files.', 'green');
          enableBtn();
        });
      });
  }
})();
