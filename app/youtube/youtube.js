/* Runs inside youtube.com/tv before YouTube's own code.
 * - edits YouTube's data as it arrives (menu, settings page, ads, Shorts)
 * - skips SponsorBlock segments and leftover video ads
 * - adds the "Player options" panel (gear button or the remote's menu key)
 * Built into src/youtubeScript.ts by embed.js. */
(function () {
  if (window.__tubenest) { return; }
  window.__tubenest = true;

  /* Vega lists a microphone but gives web pages no access to it. Without one in the list, YouTube
     leaves out its voice search button and opens Search with the keyboard. */
  var media = navigator.mediaDevices;
  if (media && media.enumerateDevices) {
    var listDevices = media.enumerateDevices.bind(media);
    media.enumerateDevices = function () {
      return listDevices().then(function (all) { return all.filter(function (d) { return d.kind !== 'audioinput'; }); });
    };
  }

  /* ---------- options ---------- */
  var DEFAULTS = {
    ads: true, sponsor: true, selfpromo: true, interaction: true, intro: true, outro: true,
    preview: false, music_offtopic: false, filler: false, endcards: true, marks: true, toast: true,
    mode: 'next', quality: 'auto', audio: '', subs: null, speed: 1,
    menu: {} /* left menu items switched on or off by the user: key -> true / false */
  };
  var KEY = 'tubenest.options';
  var realParse = JSON.parse;
  var opts = {};
  function loadOpts() {
    var saved = {};
    try { saved = realParse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) {}
    for (var k in DEFAULTS) { opts[k] = saved[k] === undefined ? DEFAULTS[k] : saved[k]; }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(opts)); } catch (e) {} }
  loadOpts();
  opts.speed = 1; /* speed is only kept until the app closes */

  var MODES = [
    ['next', 'Play next', 'YouTube picks the next video'],
    ['shuffle', 'Shuffle', 'Random video from the playlist or suggestions'],
    ['loop', 'Loop playlist', 'Start again when the playlist ends'],
    ['one', 'Repeat this video', ''],
    ['stop', 'Stop at the end', '']
  ];
  var SKIPS = [
    ['ads', 'YouTube ads'],
    ['sponsor', 'Sponsor messages in the video'],
    ['selfpromo', 'Self-promotion and merch'],
    ['interaction', '"Like and subscribe" reminders'],
    ['intro', 'Intros'],
    ['outro', 'End screens and credits'],
    ['preview', 'Previews and recaps'],
    ['music_offtopic', 'Non-music parts of music videos'],
    ['filler', 'Off-topic filler and jokes'],
    ['endcards', 'Hide end-screen video cards'],
    ['marks', 'Show skipped parts on the timeline'],
    ['toast', 'Show a "Skipped" message']
  ];
  /* SponsorBlock's usual colours (end screens a little lighter, to show up on a dark bar). */
  var COLORS = { sponsor: '#00d400', selfpromo: '#ffff00', interaction: '#cc00ff', intro: '#00ffff', outro: '#4f5dff',
    preview: '#008fd6', music_offtopic: '#ff9900', filler: '#7300ff' };
  function nameOf(list, id) {
    for (var i = 0; i < list.length; i++) { if (list[i][0] === id) { return list[i][1]; } }
    return '';
  }

  /* ---------- YouTube data ---------- */
  var HIDDEN_PAGES = /^FE(topics_(live|movies|gaming|podcasts|sports|news)|storefront|sports|shorts|podcasts|gaming|collection_podcasts)/;
  var MOVED_PAGES = { FEhistory: 1, FEmy_youtube: 1 };
  var HIDDEN_SETTINGS = {
    PREMIUM_LANDING_PAGE_PREPURCHASE: 1, MANAGE_PURCHASES_AND_MEMBERSHIPS: 1, PARENT_CODE: 1,
    VOICE_AND_AUDIO_ACTIVITY: 1, ABOUT_HELP: 1, ABOUT_GOOGLE_PRIVACY_POLICY: 1, ABOUT_OPEN_SOURCE_LICENSES: 1,
    MIC: 1, FEEDBACK: 1
  };
  var SKIP_TITLE = 'Skip settings', MENU_TITLE = 'Left menu';
  var OPEN_SKIP = 'Open skip settings', OPEN_MENU = 'Choose menu items';
  var ABOUT_TITLE = 'About TubeNest', OPEN_ABOUT = 'Show app details';
  var VERSION = '__VERSION__', BUILD = '__BUILD__', APP_ID = '__APP_ID__'; /* filled in by embed.js */
  var watch = { list: [], playlist: false, loopTo: null };

  function browseId(ep) { return (ep && ep.browseEndpoint && ep.browseEndpoint.browseId) || ''; }

  /* YouTube opens a menu entry as soon as it is highlighted, and these two pages take
   * the focus away, so one could not scroll past them. They get a dummy command here
   * and are opened from onKey() when OK is pressed. */
  /* YouTube shows these two as separate full screens. Under a "topic" name they open beside the menu
     as soon as they are highlighted, like Music or News; the request then asks for the real page. */
  var MENU = {
    'Watch later': ['SCHEDULE', 'FEtopics_tubenest_later', 'FEmy_youtube'],
    'History': ['WATCH_HISTORY', 'FEtopics_tubenest_history', 'FEhistory']
  };
  var REAL_PAGES = {
    FEtopics_tubenest_later: { browseId: 'FEmy_youtube', params: 'cAc%3D' },
    FEtopics_tubenest_history: { browseId: 'FEhistory' }
  };
  var realStringify = JSON.stringify;
  JSON.stringify = function (o) {
    var page = o && typeof o === 'object' && o.context && REAL_PAGES[o.browseId], args = arguments;
    if (page) { args = Array.prototype.slice.call(args); args[0] = Object.assign({}, o, page); }
    return realStringify.apply(this, args);
  };
  function guideEntry(title) {
    return { guideEntryRenderer: {
      navigationEndpoint: { browseEndpoint: { browseId: MENU[title][1] } },
      icon: { iconType: MENU[title][0] }, formattedTitle: { simpleText: title }
    } };
  }

  /* Pages that work although YouTube may leave them out of its menu. Off unless switched on. */
  var EXTRAS = [['FEtopics_news', 'News', 'NEWS'], ['FEtopics_sports', 'Sports', 'TROPHY']];
  function guideKey(e) {
    var ep = e.navigationEndpoint || {};
    return ep.reelWatchEndpoint ? 'shorts' : ep.searchEndpoint ? 'search' : browseId(ep);
  }
  function shown(key) {
    if (opts.menu[key] !== undefined) { return opts.menu[key]; }
    return key !== 'shorts' && !HIDDEN_PAGES.test(key);
  }
  /* Every item YouTube offers, kept so the settings can list the hidden ones: [key, title]. */
  var ITEMS_KEY = 'tubenest.menuItems';
  function menuItems() {
    try { return realParse(localStorage.getItem(ITEMS_KEY) || '[]'); } catch (e) { return []; }
  }
  function cleanGuide(r) {
    var found = [];
    (r.items || []).forEach(function (s) {
      var sec = s.guideSectionRenderer;
      if (!sec || !sec.items || found.length) { return; }
      var all = sec.items.filter(function (i) { return i.guideEntryRenderer && !MOVED_PAGES[guideKey(i.guideEntryRenderer)]; });
      if (!all.some(function (i) { return guideKey(i.guideEntryRenderer) === 'FEtopics'; })) { return; }
      EXTRAS.forEach(function (x) {
        if (all.some(function (i) { return guideKey(i.guideEntryRenderer) === x[0]; })) { return; }
        all.push({ guideEntryRenderer: {
          navigationEndpoint: { browseEndpoint: { browseId: x[0] } }, icon: { iconType: x[2] }, formattedTitle: { simpleText: x[1] }
        } });
      });
      all.forEach(function (i) {
        var e = i.guideEntryRenderer, t = e.formattedTitle || {};
        found.push([guideKey(e), t.simpleText || (t.runs || []).map(function (x) { return x.text; }).join('')]);
      });
      sec.items = all.filter(function (i) { return shown(guideKey(i.guideEntryRenderer)); });
      for (var t in MENU) {
        found.push([MENU[t][2], t]);
        if (shown(MENU[t][2])) { sec.items.push(guideEntry(t)); }
      }
    });
    if (found.length) { try { localStorage.setItem(ITEMS_KEY, JSON.stringify(found)); } catch (e) {} }
  }

  function settingId(v) {
    if (v.itemId) { return v.itemId; }
    var s = JSON.stringify([v.enableServiceEndpoint, v.serviceEndpoint]);
    if (s.indexOf('ENABLE_MICROPHONE_ACCESS') >= 0) { return 'MIC'; }
    if (s.indexOf('CLIENT_OVERLAY_TYPE_SEND_FEEDBACK') >= 0) { return 'FEEDBACK'; }
    return '';
  }
  /* YouTube's sections that become one entry each, with their options in our panel. */
  var GROUPS = {
    SETTING_CAT_TVHTML5_DEVICE: { open: 'Open playback options', title: 'Playback' },
    SETTING_CAT_TVHTML5_LINK_PHONE: { open: 'Open link options' },
    SETTING_CAT_I18N_TV: { open: 'Open language options' },
    SETTING_CAT_TVHTML5_HISTORY: { open: 'Open history options' }
  };
  var youtubeVersion = '';
  var single = null; /* {group, at}: the page shows only this one of YouTube's options */
  function textOf(t) { return !t ? '' : t.simpleText || (t.runs || []).map(function (x) { return x.text; }).join(''); }
  function cleanSettings(r) {
    r.items = r.items.filter(function (c) {
      var cat = c.settingCategoryCollectionRenderer;
      if (!cat || !cat.items) { return true; }
      cat.items = cat.items.filter(function (i) {
        var v = i[Object.keys(i)[0]] || {}, id = settingId(v);
        /* Keep Parent code visible while one is set, or it could never be removed. */
        if (id === 'PARENT_CODE' && v.enabled) { return true; }
        return !HIDDEN_SETTINGS[id];
      });
      return cat.items.length > 0;
    });
    var rows = [settingRow(SKIP_TITLE, '', OPEN_SKIP), settingRow(MENU_TITLE, '', OPEN_MENU)];
    r.items = r.items.filter(function (c) {
      var cat = c.settingCategoryCollectionRenderer, g = cat && GROUPS[cat.categoryId];
      if (g) {
        g.title = textOf(cat.title) || g.title; g.items = cat.items;
        rows.push(settingRow(g.title, '', g.open));
      } else if (cat && cat.items) {
        /* YouTube's version is shown with ours */
        cat.items = cat.items.filter(function (i) {
          var v = i.settingReadOnlyItemRenderer;
          if (!v || v.itemId !== 'ABOUT_APP_VERSION') { return true; }
          youtubeVersion = textOf(v.settingStatusText);
        });
        return cat.items.length > 0;
      }
      return !g;
    });
    rows.push(settingRow(ABOUT_TITLE, '', OPEN_ABOUT));
    if (single) {
      rows = [single.group.items[single.at]]; r.items = [];
    }
    r.items.unshift({ settingCategoryCollectionRenderer: { categoryId: 'TUBENEST', items: rows,
      title: single ? { runs: [{ text: single.group.title }] } : undefined } });
  }
  function settingRow(title, summary, button) {
    return { settingActionRenderer: {
      title: { runs: [{ text: title }] }, summary: { runs: [{ text: summary }] },
      serviceEndpoint: { signalAction: { signal: 'TUBENEST_OPTIONS' } }, /* handled in onKey() */
      actionLabel: { runs: [{ text: button }] }, itemId: 'TUBENEST_' + button
    } };
  }

  function isShortsShelf(sh) {
    if (/SHORTS/.test(sh.tvhtml5ShelfRendererType || '')) { return true; }
    var l = sh.content && sh.content.horizontalListRenderer, items = l && l.items;
    return !!(items && items.length && items.every(function (i) {
      return i.tileRenderer && i.tileRenderer.onSelectCommand && i.tileRenderer.onSelectCommand.reelWatchEndpoint;
    }));
  }
  /* Library's top row: leave out what is in the left menu already, or was switched off there. */
  function hiddenInLibrary(id) {
    if (MOVED_PAGES[id]) { return shown(id); }
    if (id === 'FEcollection_podcasts') { return !shown('FEtopics_podcasts'); }
    if (id === 'FEstorefront') { return !shown('FEtopics_movies'); }
    return false;
  }
  function unwanted(x) {
    if (!x || typeof x !== 'object') { return false; }
    if (x.adSlotRenderer) { return opts.ads; }
    if (x.shelfRenderer) { return !shown('shorts') && isShortsShelf(x.shelfRenderer); }
    var t = x.tileRenderer;
    if (t) {
      if (t.onSelectCommand && t.onSelectCommand.reelWatchEndpoint) { return !shown('shorts'); }
      var id = browseId(t.onSelectCommand);
      if (/WORMHOLE/.test(t.style || '') && hiddenInLibrary(id)) { return true; }
    }
    return false;
  }
  function walk(o, depth) {
    if (!o || typeof o !== 'object' || depth > 26) { return; }
    if (Array.isArray(o)) {
      for (var i = o.length - 1; i >= 0; i--) { if (unwanted(o[i])) { o.splice(i, 1); } else { walk(o[i], depth + 1); } }
      return;
    }
    for (var k in o) { if (k !== 'responseContext' && k !== 'frameworkUpdates') { walk(o[k], depth + 1); } }
  }

  function playerData(r) {
    if (opts.ads) { delete r.adPlacements; delete r.adSlots; delete r.playerAds; }
    if (opts.endcards) { delete r.endscreen; }
  }

  function collect(o, out, depth) {
    if (!o || typeof o !== 'object' || depth > 26) { return; }
    if (Array.isArray(o)) { o.forEach(function (x) { collect(x, out, depth + 1); }); return; }
    if (o.tileRenderer) {
      var w = o.tileRenderer.onSelectCommand && o.tileRenderer.onSelectCommand.watchEndpoint;
      if (w && w.videoId) { out.push({ v: w.videoId, list: w.playlistId }); }
      return;
    }
    for (var k in o) { collect(o[k], out, depth + 1); }
  }
  function watchData(r) {
    var res = r.contents.singleColumnWatchNextResults;
    var pl = res.playlist && res.playlist.playlist, list = [], loopTo = null;
    collect(res.pivot || res.results, list, 0);
    if (pl) {
      list = list.filter(function (x) { return x.list === pl.playlistId; });
      /* YouTube sends the video to play next for each of its own modes. */
      ((res.autoplay && res.autoplay.autoplay && res.autoplay.autoplay.sets) || []).forEach(function (set) {
        var e = set.autoplayVideoRenderer && set.autoplayVideoRenderer.autoplayEndpointRenderer;
        var w = e && e.endpoint && e.endpoint.watchEndpoint;
        if (set.mode === 'LOOP' && w) { loopTo = { v: w.videoId, list: pl.playlistId }; }
      });
    } else {
      list = list.map(function (x) { return { v: x.v }; });
    }
    watch = { list: list, playlist: !!pl, loopTo: loopTo };
    var tc = r.transportControls && r.transportControls.transportControlsRenderer;
    if (tc) {
      (tc.settingActions || []).forEach(function (a) {
        if (/PLAYBACK_SETTINGS/.test(a.type) && a.button.buttonRenderer) { a.button.buttonRenderer.text = { runs: [{ text: 'Player options' }] }; }
      });
      /* The "Ask" (AI) button's place is used for shuffle / repeat. */
      var acts = tc.engagementActions = (tc.engagementActions || []).filter(function (a) { return !/YOUCHAT/.test(a.type); });
      acts.push({ type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_YOUCHAT_BUTTON', button: { buttonRenderer: {
        isDisabled: false, text: { runs: [{ text: 'Shuffle / repeat' }] },
        icon: { iconType: opts.mode === 'one' || opts.mode === 'loop' ? 'REPEAT' : 'SHUFFLE' },
        command: { signalAction: { signal: 'TUBENEST_MODE' } }
      } } });
    }
  }

  function edit(r) {
    if (r.playabilityStatus && (r.streamingData || r.videoDetails)) { playerData(r); return; }
    if (r.items && r.items[0] && r.items[0].guideSectionRenderer) { cleanGuide(r); return; }
    if (r.items && r.items[0] && r.items[0].settingCategoryCollectionRenderer) { cleanSettings(r); return; }
    if (r.contents && r.contents.singleColumnWatchNextResults) { walk(r.contents, 0); watchData(r); return; }
    if (r.contents || r.continuationContents || r.onResponseReceivedActions) { walk(r, 0); }
  }
  JSON.parse = function () {
    var r = realParse.apply(this, arguments);
    if (r && typeof r === 'object' && r.responseContext) { try { edit(r); } catch (e) {} }
    return r;
  };

  /* ---------- styles ---------- */
  /* Smaller video rows, so more fit: scaled down, with a list area that is larger by the same amount. */
  var SCALE = 0.76;
  var rowsWide = 'width:' + 80 / SCALE + 'rem !important', rowsHigh = 'height:' + 45 / SCALE + 'rem !important';
  /* One rule for the rows on the browsing pages and in the search results (not those under a video). */
  function rows(inner, body) {
    return ['ytlr-tv-surface-content-renderer', 'ytlr-search-results'].map(function (page) {
      return inner.map(function (x) { return page + ' ytlr-section-list-renderer' + x; }).join(',');
    }).join(',') + '{' + body + '}';
  }
  var css = 'ytlr-ad-slot-renderer,ytlr-promoted-sparkles-text-search-renderer,ytlr-display-ad-renderer,' +
    'ytlr-banner-promo-renderer,ytlr-masthead-renderer,ytlr-masthead-ad-renderer,ytlr-statement-banner-renderer,' +
    '.ytp-ad-overlay-container{display:none !important}' +
    rows([''], 'transform:scale(' + SCALE + ');transform-origin:6.5rem 0;' + rowsWide + ';' + rowsHigh) +
    rows(['>yt-virtual-list'], rowsWide + ';' + rowsHigh) +
    rows([' ytlr-shelf-renderer', ' ytlr-horizontal-list-renderer', ' ytlr-horizontal-list-renderer>yt-virtual-list'], rowsWide) +
    /* home screen: larger search bar, clock in place of the YouTube logo; app name above the profile */
    'ytlr-tv-browse-renderer ytlr-search-bar{transform-origin:0 50%}' +
    '.tubenest-wide ytlr-tv-browse-renderer ytlr-search-bar{transform:scale(1.15)}' +
    '.tubenest-main ytlr-logo-entity{visibility:hidden}' +
    '#tubenest-name,#tubenest-clock,#tubenest-phone{position:fixed;z-index:100;color:#fff;font-family:Roboto,Arial,sans-serif;white-space:nowrap;pointer-events:none}' +
    '#tubenest-name{top:.6vw;left:2.65vw;display:flex;align-items:center;font-size:1.75vw;font-weight:700}#tubenest-name svg{width:2.4vw;height:2.4vw;margin-right:.7vw}' +
    '#tubenest-clock{top:3vw;text-align:right;font-variant-numeric:tabular-nums}' +
    '#tubenest-clock .h{font-size:2.9vw;line-height:3vw;font-weight:700}#tubenest-clock .h span{font-size:1.4vw;margin-left:.4vw}' +
    '#tubenest-clock .d{font-size:1.4vw;line-height:1.6vw;color:#d6d6de}' +
    /* beside the clock: the phone page's QR code and address */
    '#tubenest-phone{top:2.75vw;display:flex;align-items:center;font-size:1.4vw;line-height:2vw;color:#d6d6de}' +
    '#tubenest-phone svg{width:5.4vw;height:5.4vw;margin-right:.8vw;border-radius:.4vw;background:#fff}#tubenest-phone b{color:#fff;font-weight:700}' +
    '#tubenest-panel{position:fixed;top:0;right:0;bottom:0;width:36vw;min-width:360px;z-index:2147483000;background:rgba(15,15,15,.96);' +
    'color:#f1f1f1;font-family:Roboto,Arial,sans-serif;padding:3vw 2.2vw;box-sizing:border-box;display:flex;flex-direction:column}' +
    /* the same panel as part of the settings page */
    '#tubenest-panel.in{width:auto;background:#0f0f0f;padding-left:1vw}#tubenest-panel.in .l{max-width:46vw}' +
    '#tubenest-panel h2{margin:0 0 1.4vw;font-size:1.9vw;font-weight:700}' +
    '#tubenest-panel .b{display:flex;align-items:center;font-size:2.6vw}#tubenest-panel .b svg{width:4vw;height:4vw;margin-right:1.1vw}' +
    '#tubenest-panel .p{max-width:46vw;margin-bottom:1.6vw;font-size:1.45vw;line-height:1.45;color:#c8c8d0}' +
    '#tubenest-panel .l{flex:1;min-height:0;overflow:hidden}' +
    '#tubenest-panel .i{display:flex;align-items:center;min-height:3.8vw;padding:.4vw 1.3vw;margin-bottom:.45vw;border-radius:.8vw;background:#272727;font-size:1.45vw;box-sizing:border-box}' +
    '#tubenest-panel .i.f{background:#f1f1f1;color:#0f0f0f}' +
    '#tubenest-panel .t{flex:1}#tubenest-panel .s{font-size:1.05vw;opacity:.65;margin-top:.15vw}' +
    '#tubenest-panel .v{opacity:.75;margin-left:1vw;white-space:nowrap}' +
    '#tubenest-panel .c{width:1vw;height:1vw;margin-right:1vw;border-radius:50%}' +
    '#tubenest-marks{position:absolute;top:0;right:0;bottom:0;left:0}#tubenest-marks div{position:absolute;top:0;bottom:0;min-width:3px}' +
    '#tubenest-lost{position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483002;display:flex;align-items:center;justify-content:center;background:rgba(12,6,18,.66);font-family:Roboto,Arial,sans-serif;color:#fff}' +
    '#tubenest-lost .x{width:35vw;padding:2.2vw;border-radius:1.4vw;background:rgba(30,22,40,.86)}#tubenest-lost h2{margin:0 0 .5vw;font-size:2.1vw}#tubenest-lost .p{margin-bottom:1.5vw;font-size:1.3vw;line-height:1.4;color:#cfc6d8}' +
    '#tubenest-lost .o{padding:.95vw 1.4vw;margin-top:.6vw;border-radius:.8vw;background:rgba(255,255,255,.09);font-size:1.5vw}#tubenest-lost .o.f{background:#fff;color:#0f0f12}' +
    '#tubenest-toast{position:fixed;top:3vw;left:50%;transform:translateX(-50%);z-index:2147483001;background:rgba(15,15,15,.9);color:#fff;font:500 1.4vw Roboto,Arial,sans-serif;padding:.9vw 1.6vw;border-radius:3vw}';
  function addStyle() {
    /* YouTube's security policy blocks <style> tags; constructed sheets are allowed. */
    try {
      var sheet = new CSSStyleSheet(); sheet.replaceSync(css);
      document.adoptedStyleSheets = [].concat(Array.prototype.slice.call(document.adoptedStyleSheets || []), sheet);
    } catch (e) {
      var s = document.createElement('style'); s.textContent = css;
      if (window.csp_nonce) { s.setAttribute('nonce', window.csp_nonce); }
      (document.head || document.documentElement).appendChild(s);
    }
  }
  addStyle();

  var toastTimer = null;
  function toast(text) {
    var t = document.getElementById('tubenest-toast');
    if (!t) { t = document.createElement('div'); t.id = 'tubenest-toast'; document.body.appendChild(t); }
    t.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (t.parentNode) { t.parentNode.removeChild(t); } }, 2500);
  }

  /* ---------- player ---------- */
  function player() { return document.querySelector('.html5-video-player'); }
  function videoId() {
    var m = String(location.href).match(/[?&]v=([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  }
  function openVideo(it) { location.hash = '#/watch?v=' + it.v + (it.list ? '&list=' + it.list : ''); }
  /* Text typed on the phone page. */
  window.__tubenestSearch = function (q) { closeAll(); location.hash = '#/search?q=' + encodeURIComponent(q); };
  /* Playback controls on the phone page. */
  window.__tubenestState = function () {
    var id = videoId(), p = id && player(), v = p && p.querySelector('video'), out = 'null';
    if (v && v.duration > 0 && !adPlaying()) {
      var live = p.getVideoData && p.getVideoData().isLive, about = navigator.mediaSession && navigator.mediaSession.metadata;
      out = JSON.stringify({ t: v.currentTime, d: live || !isFinite(v.duration) ? 0 : v.duration, paused: v.paused,
        title: about && about.title || 'YouTube', next: true });
    }
    window.ReactNativeWebView.postMessage('state:' + out);
  };
  /* Without internet: has the video used up what was loaded? Reports the second it stopped at. */
  var lastTime = -1, stillFor = 0;
  setInterval(function () {
    var p = videoId() && player(), v = p && p.querySelector('video'), t = v ? v.currentTime : -1;
    stillFor = v && !v.paused && t === lastTime ? stillFor + 1 : 0;
    lastTime = t;
  }, 1000);
  /* The app calls this again and again while there is no internet, and once when it is back. A popup
     covers the page, which stays as it is; a video first plays what it has loaded. */
  var lost = null, lostClosed = false, offlineNow = false;
  window.__tubenestOffline = function (on) {
    offlineNow = on;
    if (on) {
      if (!lost && !lostClosed && (!videoId() || stillFor >= 4)) { lost = { f: 0 }; drawLost(); }
      return;
    }
    lost = null; lostClosed = false; drawLost();
    if (stillFor >= 4) { var p = player(); p.seekTo(Math.max(0, lastTime), true); p.playVideo(); }
  };
  /* Vega blocks apps from opening without internet, so leaving needs a second thought. */
  var HOME_HINT = 'Don\u2019t press Home on the remote: Vega OS can\u2019t open TubeNest again without internet.';
  var LEAVE_ITEMS = [
    ['Stay', function () { lost = null; drawLost(); }],
    ['Leave', function () { window.ReactNativeWebView.postMessage('leave-app'); }]
  ];
  function askLeave() { lost = { f: 0, leave: true }; drawLost(); }
  function lostItems() { return lost.leave ? LEAVE_ITEMS : LOST_ITEMS; }
  var LOST_ITEMS = [
    ['Play Snake', function () { window.ReactNativeWebView.postMessage('open-game:' + (videoId() ? Math.floor(Math.max(0, lastTime)) : '')); }],
    ['My Videos', function () { window.ReactNativeWebView.postMessage('open-videos'); }],
    ['Close', function () { lost = null; lostClosed = true; drawLost(); }]
  ];
  function drawLost() {
    var old = document.getElementById('tubenest-lost');
    if (!old !== !lost) { window.ReactNativeWebView.postMessage('popup:' + (lost ? 1 : 0)); }
    if (old) { old.parentNode.removeChild(old); }
    if (!lost) { return; }
    var el = node('', '', document.body), box = node('x', '', el); el.id = 'tubenest-lost';
    node('', lost.leave ? 'Leave TubeNest?' : 'No internet', box, 'h2');
    node('p', lost.leave ? 'There is no internet. Vega OS won\u2019t let you open TubeNest again until it is back.'
      : 'This goes away by itself when the connection is back. ' + HOME_HINT, box);
    lostItems().forEach(function (i, n) { node('o' + (n === lost.f ? ' f' : ''), i[0], box); });
  }
  function lostKey(k, repeat) {
    if (k === 38) { lost.f = Math.max(0, lost.f - 1); drawLost(); }
    else if (k === 40) { lost.f = Math.min(lostItems().length - 1, lost.f + 1); drawLost(); }
    else if (k === 13) { if (!repeat) { lostItems()[lost.f][1](); } }
    else if (k === 27 || k === 8) { (lost.leave ? LEAVE_ITEMS[0] : LOST_ITEMS[2])[1](); }
  }
  window.__tubenestControl = function (type, n) {
    var p = videoId() && player(), v = p && p.querySelector('video');
    if (!v || adPlaying()) { return; }
    if (type === 'toggle') { if (v.paused) { p.playVideo(); } else { p.pauseVideo(); } }
    else if (type === 'seekby') { p.seekTo(Math.max(0, v.currentTime + n), true); }
    else if (type === 'seekto') { p.seekTo(n, true); }
    else if (type === 'next') { if (opts.mode !== 'shuffle' || !playRandom()) { p.nextVideo(); } }
  };
  function playRandom() {
    var cur = videoId(), c = watch.list.filter(function (x) { return x.v !== cur; });
    if (!c.length) { return false; }
    openVideo(c[Math.floor(Math.random() * c.length)]);
    return true;
  }

  var RANK = ['tiny', 'small', 'medium', 'large', 'hd720', 'hd1080', 'hd1440', 'hd2160', 'highres'];
  var QNAME = { tiny: '144p', small: '240p', medium: '360p', large: '480p', hd720: '720p', hd1080: '1080p', hd1440: '1440p', hd2160: '4K', highres: '8K' };
  function levels(p) { return (p.getAvailableQualityLevels() || []).filter(function (q) { return q !== 'auto'; }); }
  function applyQuality(p) {
    if (opts.quality === 'auto') { p.setPlaybackQualityRange('auto', 'auto'); return; }
    var want = RANK.indexOf(opts.quality), best = null;
    levels(p).forEach(function (q) {
      var r = RANK.indexOf(q);
      if (r <= want && (best === null || r > RANK.indexOf(best))) { best = q; }
    });
    best = best || levels(p).pop();
    if (best) { p.setPlaybackQualityRange(best, best); }
  }
  function trackInfo(t) {
    /* Field names inside a track are minified, so look for the {name, id} object. */
    if (t && t.getLanguageInfo) { var g = t.getLanguageInfo(); return { id: g.id || g.getId && g.getId(), name: g.name || g.getName && g.getName(), def: g.isDefault }; }
    for (var k in t) {
      var o = t[k];
      if (o && typeof o === 'object' && o.name && o.id !== undefined && o.isDefault !== undefined) { return { id: o.id, name: o.name, def: o.isDefault }; }
    }
    return null;
  }
  function lang(id) { return String(id || '').split(/[-.]/)[0]; }
  function audioTracks(p) {
    var a = [];
    try { a = p.getAvailableAudioTracks() || []; } catch (e) {}
    return a.map(function (t) { return { t: t, i: trackInfo(t) }; }).filter(function (x) { return x.i; });
  }
  function applyAudio(p) {
    if (!opts.audio) { return; }
    var cur = trackInfo(p.getAudioTrack());
    if (cur && lang(cur.id) === opts.audio) { return; }
    var m = audioTracks(p).filter(function (x) { return lang(x.i.id) === opts.audio; })[0];
    if (m) { p.setAudioTrack(m.t); }
  }
  function subTracks(p) {
    try { p.loadModule('captions'); return p.getOption('captions', 'tracklist', { includeAsr: true }) || []; } catch (e) { return []; }
  }
  function currentSub(p) {
    try { var t = p.getOption('captions', 'track'); return p.isSubtitlesOn() && t && t.languageCode ? t : null; } catch (e) { return null; }
  }
  function applySubs(p) {
    if (opts.subs === null) { return; }
    if (opts.subs === '') { if (currentSub(p)) { p.setOption('captions', 'track', {}); } return; }
    var m = subTracks(p).filter(function (t) { return t.languageCode === opts.subs; });
    if (m.length) { p.setOption('captions', 'track', m[0]); }
  }

  var applied = null, sbVideo = null, segments = [], endedFor = null;
  function applyPrefs(p, id) {
    applied = id;
    [applyQuality, applyAudio].forEach(function (f) { try { f(p); } catch (e) {} });
    try { p.setPlaybackRate(opts.speed); } catch (e) {}
    try { subTracks(p); } catch (e) {}
    setTimeout(function () { try { if (videoId() === id) { applySubs(p); } } catch (e) {} }, 2500);
  }

  function loadSegments(id) {
    sbVideo = id; segments = [];
    /* YouTube's security policy blocks this request inside the page, so the app makes it. */
    if (window.ReactNativeWebView) { window.ReactNativeWebView.postMessage('segments:' + id); }
  }
  window.__tubenestSegments = function (id, list) {
    if (sbVideo === id) { segments = list.filter(function (s) { return !s.actionType || s.actionType === 'skip'; }); }
  };

  function adPlaying() {
    return !!document.querySelector('.ad-showing, .ad-interrupting, ytlr-ad-preview-renderer, ytlr-player-ad-overlay-renderer');
  }
  var AD_BUTTONS = ['.ytp-ad-skip-button', '.ytp-ad-skip-button-modern', '.ytp-skip-ad-button',
    'ytlr-skip-button-renderer', '.ytlr-skip-ad-button', '[class*="skip-ad"]'];
  var adWasOn = false;

  /* Coloured marks on the player's timeline for the parts that will be skipped. They sit inside
     YouTube's own bar, so they move, grow and fade with it. */
  function findTrack(bar) {
    /* The bar is built differently with and without chapters, and class names are minified. In both,
       the top layer is the last thin element that is as wide as the whole bar. */
    var all = bar.querySelectorAll('div'), found = null;
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.id !== 'tubenest-marks' && e.offsetHeight > 0 && e.offsetHeight < bar.offsetHeight / 4 &&
        e.offsetWidth >= bar.offsetWidth - 2 && getComputedStyle(e).position === 'absolute') { found = e; }
    }
    return found;
  }
  function drawMarks() {
    var bar = document.querySelector('ytlr-progress-bar');
    if (!bar || !bar.offsetWidth) { return; }
    var p = player(), video = p && p.querySelector('video'), d = video ? video.duration : 0;
    var on = opts.marks && videoId() && videoId() === sbVideo && isFinite(d) && d > 0 && !adPlaying() ? segments.filter(function (s) {
      return opts[s.category] && COLORS[s.category] && s.segment[0] < d;
    }) : [];
    var key = on.length ? [sbVideo, Math.round(d)].concat(on.map(function (s) { return s.category + s.segment; })).join() : '';
    var el = document.getElementById('tubenest-marks');
    if (el && el.offsetWidth && bar.contains(el) && el.getAttribute('data-key') === key) { return; }
    if (el) { el.parentNode.removeChild(el); }
    var track = key && findTrack(bar);
    if (!track) { return; }
    el = document.createElement('div'); el.id = 'tubenest-marks'; el.setAttribute('data-key', key);
    on.forEach(function (s) {
      var from = Math.max(0, s.segment[0]) / d * 100, m = node('', '', el);
      m.style.left = from + '%'; m.style.width = Math.min(100, s.segment[1] / d * 100) - from + '%';
      m.style.background = COLORS[s.category];
    });
    track.appendChild(el);
  }
  setInterval(function () { try { drawMarks(); } catch (e) {} }, 400);

  setInterval(function () {
    try {
      var id = videoId();
      if (!id) { applied = null; return; }
      var p = player(), video = p && p.querySelector('video');
      if (!video) { return; }
      if (adPlaying()) {
        if (!opts.ads) { return; }
        adWasOn = true;
        video.muted = true;
        if (isFinite(video.duration) && video.duration > 0) { video.currentTime = video.duration; }
        AD_BUTTONS.forEach(function (sel) { var b = document.querySelector(sel); if (b) { b.click(); } });
        return;
      }
      if (adWasOn) { adWasOn = false; video.muted = false; }
      if (id !== sbVideo) { loadSegments(id); endedFor = null; }
      if (p.getVideoData && p.getVideoData().video_id !== id) { return; }
      if (applied !== id && p.getPlayerState() === 1) { applyPrefs(p, id); }
      var t = video.currentTime, d = video.duration;
      for (var i = 0; i < segments.length; i++) {
        var s = segments[i].segment, c = segments[i].category;
        if (opts[c] && t >= s[0] && t < s[1] - 0.5) {
          p.seekTo(isFinite(d) ? Math.min(s[1], d - 0.2) : s[1], true);
          if (opts.toast) { toast('Skipped: ' + nameOf(SKIPS, c)); }
          return;
        }
      }
      /* What happens at the end of the video. */
      if (isFinite(d) && d > 5 && opts.mode !== 'next' && !p.getVideoData().isLive) {
        if (t < d - 2) { endedFor = null; }
        if (t >= d - 0.6 && endedFor !== id) {
          endedFor = id;
          if (opts.mode === 'one') { p.seekTo(0, true); p.playVideo(); }
          else if (opts.mode === 'stop') { p.pauseVideo(); }
          else if (opts.mode === 'shuffle') { playRandom(); }
          else if (opts.mode === 'loop' && watch.loopTo) { openVideo(watch.loopTo); }
        }
      }
    } catch (e) {}
  }, 300);

  /* ---------- panel ---------- */
  var stack = [];
  var preview = null; /* our options on the settings page, while the highlight is still in its list */
  /* YouTube blocks innerHTML (Trusted Types), so nodes are built by hand. */
  function node(cls, text, parent, tag) {
    var n = document.createElement(tag || 'div');
    if (cls) { n.className = cls; }
    if (text) { n.textContent = text; }
    if (parent) { parent.appendChild(n); }
    return n;
  }
  function draw() {
    var old = document.getElementById('tubenest-panel');
    if (old) { old.parentNode.removeChild(old); }
    var m = stack[stack.length - 1] || preview;
    if (!m || away) { return; }
    var items = m.items();
    m.f = Math.max(0, Math.min(m.f || 0, items.length - 1));
    var el = node('', '', null); el.id = 'tubenest-panel';
    if (m.left) { el.className = 'in'; el.style.left = m.left + 'px'; }
    var top = node('', m.logo ? '' : m.title, el, 'h2');
    if (m.logo) { top.className = 'b'; appLogo(top, 'tubenest-g2'); node('', m.title, top); }
    if (m.text) { node('p', m.text, el); }
    var box = node('l', '', el), l = node('', '', box);
    items.forEach(function (it, i) {
      var row = node('i' + (i === m.f && stack.length ? ' f' : ''), '', l);
      if (it.c) { node('c', '', row).style.background = it.c; }
      var t = node('t', it.t, row);
      if (it.s) { node('s', it.s, t); }
      if (it.v) { node('v', it.v, row); }
    });
    document.body.appendChild(el);
    /* scrollTop has no effect on YouTube's page, so the list is shifted instead. */
    var cur = l.children[m.f], over = l.offsetHeight - box.clientHeight;
    if (cur && over > 0) {
      var y = cur.getBoundingClientRect().top - l.getBoundingClientRect().top + cur.offsetHeight / 2 - box.clientHeight / 2;
      l.style.transform = 'translateY(' + -Math.max(0, Math.min(over, y)) + 'px)';
    }
  }
  function open(m) { stack.push(m); draw(); }
  function back() { var m = stack.pop(); draw(); if (m && m.closed) { m.closed(); } }
  function closeAll() { var all = stack; stack = []; draw(); all.forEach(function (m) { if (m.closed) { m.closed(); } }); }
  function choice(title, get) {
    /* get() -> [{t, s, on, go}] ; opens with the current choice focused. */
    var menu = { title: title, items: function () {
      return get().map(function (x) { return { t: x.t, s: x.s, v: x.on ? '✓' : '', go: function () { x.go(); save(); back(); } }; });
    } };
    get().forEach(function (x, i) { if (x.on) { menu.f = i; } });
    return menu;
  }

  function modeMenu() {
    return choice('Shuffle / repeat', function () {
      return MODES.filter(function (m) { return m[0] !== 'loop' || watch.playlist || opts.mode === 'loop'; }).map(function (m) {
        return { t: m[1], s: m[2], on: opts.mode === m[0], go: function () { opts.mode = m[0]; toast(m[1]); } };
      });
    });
  }
  function skipMenu() {
    return { title: SKIP_TITLE, items: function () {
      return SKIPS.map(function (s) {
        return { t: s[1], c: COLORS[s[0]], v: opts[s[0]] ? 'On' : 'Off', go: function () { opts[s[0]] = !opts[s[0]]; save(); draw(); } };
      });
    } };
  }
  function aboutMenu() {
    return { title: 'TubeNest', logo: true,
      text: 'A lightweight YouTube TV experience for Fire TV Vega OS, with SponsorBlock, automatic ad skipping and local video playback.',
      items: function () {
        return [
          { t: 'Version', v: VERSION + ' (build ' + BUILD + ')' },
          { t: 'YouTube version', v: youtubeVersion },
          { t: 'Made for', v: 'Amazon Fire TV with Vega OS' },
          { t: 'App ID', v: APP_ID },
          { t: 'Project', v: 'github.com/abhaykpatel4/tubenest' },
          phoneLinkRow(),
          { t: 'Skip times', s: 'Shared by the SponsorBlock community', v: 'sponsor.ajay.app' },
          { t: 'Independent app', s: 'Not made or endorsed by Google, YouTube or Amazon' }
        ].map(function (i) { i.go = i.go || function () {}; return i; });
      } };
  }
  function leftMenu() {
    var before = JSON.stringify(opts.menu);
    return { title: MENU_TITLE, items: function () {
      return menuItems().map(function (i) {
        return { t: i[1], v: shown(i[0]) ? 'On' : 'Off', go: function () { opts.menu[i[0]] = !shown(i[0]); save(); draw(); } };
      });
    }, closed: function () {
      /* YouTube builds its menu once, so start it again to show the change. */
      if (JSON.stringify(opts.menu) !== before) { location.hash = '#/'; setTimeout(function () { location.reload(); }, 300); }
    } };
  }
  function qualityMenu(p) {
    return choice('Quality', function () {
      return [{ t: 'Auto', s: 'Adjusts to your connection', on: opts.quality === 'auto', go: function () { opts.quality = 'auto'; applyQuality(p); } }]
        .concat(levels(p).map(function (q) {
          return { t: QNAME[q] || q, on: opts.quality === q, go: function () { opts.quality = q; applyQuality(p); } };
        }));
    });
  }
  function audioMenu(p) {
    return choice('Audio language', function () {
      var cur = trackInfo(p.getAudioTrack()), tr = audioTracks(p);
      if (tr.length < 2) { return [{ t: 'Only one audio track', s: 'This video has no other languages', on: true, go: function () {} }]; }
      return tr.map(function (x) {
        return { t: x.i.name, on: !!cur && cur.id === x.i.id, go: function () { opts.audio = lang(x.i.id); p.setAudioTrack(x.t); } };
      });
    });
  }
  function subMenu(p) {
    return choice('Subtitles', function () {
      var cur = currentSub(p);
      return [{ t: 'Off', on: !cur, go: function () { opts.subs = ''; p.setOption('captions', 'track', {}); } }]
        .concat(subTracks(p).map(function (t) {
          return { t: t.displayName || t.languageName, on: !!cur && cur.vss_id === t.vss_id,
            go: function () { opts.subs = t.languageCode; p.setOption('captions', 'track', t); } };
        }));
    });
  }
  function speedMenu(p) {
    return choice('Speed', function () {
      return [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(function (r) {
        return { t: r === 1 ? 'Normal' : r + '×', on: opts.speed === r, go: function () { opts.speed = r; p.setPlaybackRate(r); } };
      });
    });
  }
  function playerMenu() {
    var p = player();
    return { title: 'Player options', items: function () {
      var a = trackInfo(p.getAudioTrack()), s = currentSub(p);
      var q = QNAME[p.getPlaybackQuality()] || '';
      return [
        { t: 'Quality', v: opts.quality === 'auto' ? 'Auto' + (q ? ' (' + q + ')' : '') : QNAME[opts.quality], go: function () { open(qualityMenu(p)); } },
        { t: 'Shuffle / repeat', v: nameOf(MODES, opts.mode), go: function () { open(modeMenu()); } },
        { t: 'Audio language', v: a && a.name || '', go: function () { open(audioMenu(p)); } },
        { t: 'Subtitles', v: s ? s.languageName : 'Off', go: function () { open(subMenu(p)); } },
        { t: 'Speed', v: opts.speed === 1 ? 'Normal' : opts.speed + '×', go: function () { open(speedMenu(p)); } },
        { t: SKIP_TITLE, v: '›', go: function () { open(skipMenu()); } }
      ];
    } };
  }
  /* Called by the app when the remote's menu key is pressed during a video. */
  window.__tubenestPanel = function () {
    if (stack.length) { closeAll(); } else if (videoId() && player()) { open(playerMenu()); }
  };

  function focusedLabel() {
    var f = document.querySelectorAll('.zylon-focus'), out = '';
    for (var i = 0; i < f.length; i++) { out = f[i].getAttribute('aria-label') || out; }
    return out;
  }
  /* ---------- YouTube's own options in our panel ---------- */
  var away = 0, awaySeen = 0; /* one of YouTube's dialogs is open: our panel waits for it */
  function command(c) {
    for (var k in window._yttv) {
      var i = window._yttv[k] && window._yttv[k].instance;
      if (i && i.resolveCommand) { return i.resolveCommand(c); }
    }
    return false;
  }
  function dialog(c) { away = Date.now(); awaySeen = 0; draw(); command(c); }
  function lastFocus() { var f = document.querySelectorAll('.zylon-focus'); return f[f.length - 1] || null; }
  var paneLeft = 0;
  function showSingle(g, at) {
    paneLeft = stack[0].left;
    single = { group: g, at: at }; preview = null; stack = []; draw();
    command({ signalAction: { signal: 'SOFT_RELOAD_PAGE' } });
  }
  /* Back from one option to the full page: our panel is up at once, and the page behind it catches up. */
  var returning = 0;
  function leaveSingle(left) {
    var g = single.group, m = groupMenu(g), tries = 0;
    m.left = left; m.f = single.at; m.entry = g.title;
    single = null; returning = Date.now(); preview = m; open(m);
    command({ signalAction: { signal: 'SOFT_RELOAD_PAGE' } });
    var t = setInterval(function () {
      var f = lastFocus(), on = f && f.closest('ytlr-tab-renderer') ? f.textContent : '';
      if (on === g.title || ++tries > 60) { clearInterval(t); returning = 0; return; }
      if (on) {
        ['keydown', 'keyup'].forEach(function (type) {
          document.body.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowDown', keyCode: 40, which: 40, bubbles: true, cancelable: true }));
        });
      }
    }, 80);
  }
  function groupMenu(g) {
    return { title: g.title, items: function () {
      var list = g.items.map(function (i, at) {
        var kind = Object.keys(i)[0], v = i[kind], t = textOf(v.title);
        if (kind === 'settingBooleanRenderer' && typeof v.enabled === 'boolean' && v.enableServiceEndpoint && v.enableServiceEndpoint.setSettingEndpoint) {
          return { t: t, s: textOf(v.summary), v: v.enabled ? 'On' : 'Off', go: function () {
            if (command(v.enabled ? v.disableServiceEndpoint : v.enableServiceEndpoint)) { v.enabled = !v.enabled; draw(); }
          } };
        }
        if (kind === 'settingSingleOptionMenuRenderer') {
          var b = v.button.buttonRenderer; /* "Location: India" */
          return { t: t, v: textOf(b.text).replace(/^[^:]*:\s*/, ''), go: function () { dialog(b.command); } };
        }
        if (kind === 'settingActionRenderer' && v.serviceEndpoint) {
          return { t: t, s: textOf(v.summary), go: function () { dialog(v.serviceEndpoint); } };
        }
        return { t: t, s: textOf(v.summary), v: '\u203a', go: function () { showSingle(g, at); } };
      });
      return g === GROUPS.SETTING_CAT_TVHTML5_LINK_PHONE ? list.concat(phoneLinkRow()) : list;
    } };
  }
  function phoneLinkRow() {
    return { t: 'Phone link', s: 'TubeNest\u2019s phone page. Press OK for a new link; phones with the old one lose access',
      v: phone ? phone.link : '', go: function () { window.ReactNativeWebView.postMessage('new-link'); toast('New phone link made'); } };
  }

  /* Our entries on YouTube's settings page: [text of the entry's button, title in the list, menu]. */
  function ourEntries() {
    return [[OPEN_SKIP, SKIP_TITLE, skipMenu], [OPEN_MENU, MENU_TITLE, leftMenu], [OPEN_ABOUT, ABOUT_TITLE, aboutMenu]].concat(
      Object.keys(GROUPS).map(function (k) { var g = GROUPS[k]; return [g.open, g.title, function () { return groupMenu(g); }]; }));
  }
  /* The page shows one of our entries: its options are drawn over that part of the page. */
  function settingPane() {
    var all = document.querySelectorAll('ytlr-setting-action-renderer');
    for (var i = 0; i < all.length; i++) {
      var l = all[i].textContent, r = all[i].getBoundingClientRect();
      var e = r.width && ourEntries().filter(function (x) { return l.indexOf(x[0]) >= 0; })[0];
      if (e) { return { title: e[1], menu: e[2], left: Math.round(r.left) }; }
    }
    return null;
  }
  function syncPreview() {
    if (away) {
      var f = lastFocus(), inDialog = !!f && !!f.closest('yt-unified-overlay-stage');
      if (inDialog && !awaySeen) { awaySeen = Date.now(); }
      /* Some dialogs take YouTube several seconds, with an empty page meanwhile. */
      var waited = Date.now() - away;
      if (inDialog || (!awaySeen && (waited < 2500 || (waited < 20000 && !settingPane())))) { return; }
      away = 0; draw();
    }
    if (returning && Date.now() - returning < 6000) { return; }
    var pane = settingPane();
    if (stack.length) {
      if (stack[0].left && !pane) { preview = null; closeAll(); }
      return;
    }
    if (pane ? preview && preview.entry === pane.title && preview.left === pane.left : !preview) { return; }
    preview = pane && pane.menu();
    if (preview) { preview.left = pane.left; preview.entry = pane.title; }
    draw();
  }
  setInterval(function () { try { syncPreview(); } catch (e) {} }, 100);
  /* Is the highlight on our entry in the settings list, or on its button? */
  function onOurSetting() {
    var f = lastFocus(), l = f ? f.textContent || '' : '';
    return !!preview && (l === preview.entry || ourEntries().some(function (x) { return l.indexOf(x[0]) === 0; }));
  }
  var swallowUp = {};
  function onKey(e) {
    var k = e.keyCode, down = e.type === 'keydown';
    if (!down) { if (returning && !e.isTrusted) { return; } if (swallowUp[k] || (stack.length && !away)) { swallowUp[k] = false; stop(e); } return; }
    if (lost) { stop(e); swallowUp[k] = true; lostKey(k, e.repeat); return; }
    /* The left menu and the account page are where Back ends. */
    if (offlineNow && (k === 27 || k === 8) && !e.repeat && !stack.length &&
      document.querySelector('ytlr-guide-entry-renderer.zylon-focus, ytlr-account-selector')) { stop(e); swallowUp[k] = true; askLeave(); return; }
    if (returning && !e.isTrusted) { return; } /* our own steps to the entry, see leaveSingle() */
    /* YouTube's "Clear history?" and "Reset app?" start on the confirming button, so an OK pressed
       before the question could be read doesn't count. */
    if (away) { if (k === 13 && (!awaySeen || Date.now() - awaySeen < 700)) { stop(e); swallowUp[k] = true; } return; }
    if (single && (k === 27 || k === 8 || k === 37)) {
      var at = lastFocus(), tab = at && at.closest('ytlr-tab-renderer');
      if (tab) { stop(e); swallowUp[k] = true; leaveSingle(paneLeft); return; }
    }
    if (stack.length) {
      stop(e); swallowUp[k] = true;
      var m = stack[stack.length - 1], n = m.items().length;
      if (k === 38) { m.f = (m.f + n - 1) % n; draw(); }
      else if (k === 40) { m.f = (m.f + 1) % n; draw(); }
      else if (k === 13 || (k === 39 && !m.left)) { if (!e.repeat) { m.items()[m.f].go(); } }
      else if (k === 27 || k === 8 || k === 37) { back(); }
      return;
    }
    if ((k === 13 || k === 39) && !videoId() && onOurSetting()) {
      stop(e); swallowUp[k] = true; preview.f = 0; open(preview);
      return;
    }
    if (k !== 13 || e.repeat) { return; }
    var menu = null;
    if (videoId()) {
      var label = focusedLabel();
      if (label === 'Player options') { menu = playerMenu(); }
      else if (label === 'Shuffle / repeat') { menu = modeMenu(); }
      else if (label === 'Next' && opts.mode === 'shuffle' && playRandom()) { stop(e); swallowUp[k] = true; return; }
    }
    if (menu) { stop(e); swallowUp[k] = true; open(menu); }
  }
  function stop(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);

  /* ---------- app name and clock on the home screen ---------- */
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var head = null;
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function text(el, v) { if (el.textContent !== v) { el.textContent = v; } }
  function svg(tag, attrs, parent) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var k in attrs) { n.setAttribute(k, attrs[k]); }
    return parent ? parent.appendChild(n) : n;
  }
  /* The app's own icon: a pink-purple ring around a play triangle. */
  function appLogo(parent, id) {
    var s = svg('svg', { viewBox: '0 0 100 100' }, parent);
    var g = svg('linearGradient', { id: id, x1: 0, y1: 0, x2: 1, y2: 1 }, s);
    svg('stop', { offset: 0, 'stop-color': '#ff3355' }, g); svg('stop', { offset: 1, 'stop-color': '#d926e8' }, g);
    svg('circle', { cx: 50, cy: 50, r: 44, fill: '#1e1e24', stroke: 'url(#' + id + ')', 'stroke-width': 11 }, s);
    svg('path', { d: 'M42 32v36l31-18z', fill: '#fff', stroke: '#fff', 'stroke-width': 4, 'stroke-linejoin': 'round' }, s);
  }
  /* The first match that is really showing; YouTube keeps hidden copies of some parts. */
  function seen(q) {
    return Array.prototype.filter.call(document.querySelectorAll(q), function (e) { return e.getBoundingClientRect().width; })[0] || null;
  }
  /* The app sends the phone page's address and its QR code (rows of 0 and 1, joined). */
  var phone = null, askedLink = 0;
  window.__tubenestLink = function (link, bits) {
    if (phone) { phone.el.parentNode.removeChild(phone.el); phone = null; }
    if (!link || !document.body) { return; }
    var n = Math.sqrt(bits.length), d = '', el = node('', '', document.body);
    for (var i = 0; i < bits.length; i++) { if (bits[i] === '1') { d += 'M' + (i % n) + ' ' + Math.floor(i / n) + 'h1v1h-1z'; } }
    el.id = 'tubenest-phone'; el.style.display = 'none';
    svg('path', { d: d, fill: '#000', 'shape-rendering': 'crispEdges' }, svg('svg', { viewBox: '-2 -2 ' + (n + 4) + ' ' + (n + 4) }, el));
    var t = node('', '', el); node('', 'Control from your phone', t); node('', link.replace('http://', ''), t, 'b');
    phone = { el: el, text: t, link: link.replace('http://', '') };
    if (stack.length) { draw(); }
  };
  function drawHead() {
    if (!head) {
      if (!document.body) { return; }
      head = { name: node('', '', document.body), clock: node('', '', document.body) };
      head.name.id = 'tubenest-name'; head.clock.id = 'tubenest-clock';
      appLogo(head.name, 'tubenest-g'); node('', 'TubeNest', head.name);
      var h = node('h', '', head.clock);
      head.time = h.appendChild(document.createTextNode('')); head.half = h.appendChild(document.createElement('span'));
      head.date = node('d', '', head.clock);
    }
    var menu = seen('ytlr-guide-response ytlr-guide-entry-renderer');
    head.name.style.display = menu ? '' : 'none';
    /* The clock takes the place of YouTube's logo at the top right. The account chooser and
       sign-in pages have the logo in the middle: they keep it, and get no clock. YouTube fades
       its logo out on every page but Home; the clock goes with it. */
    var logo = seen('ytlr-logo-entity'), at = logo && logo.getBoundingClientRect();
    var main = !!menu && !!at && at.left > innerWidth * 0.6 && !seen('ytlr-account-selector');
    document.body.classList.toggle('tubenest-main', main);
    var on = main && +getComputedStyle(logo).opacity > 0.5;
    head.clock.style.display = on ? '' : 'none';
    if (phone) { phone.el.style.display = on ? '' : 'none'; }
    if (!on) { return; }
    var d = new Date(), bar = seen('ytlr-tv-browse-renderer ytlr-search-bar');
    text(head.time, (d.getHours() % 12 || 12) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()));
    text(head.half, d.getHours() < 12 ? 'AM' : 'PM');
    text(head.date, DAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear());
    head.clock.style.right = innerWidth - at.right + 'px';
    if (!phone && window.ReactNativeWebView && Date.now() - askedLink > 3000) {
      askedLink = Date.now(); window.ReactNativeWebView.postMessage('need-link');
    }
    if (phone) {
      /* With the left menu open there is only room for the QR code, or for nothing. */
      var left = head.clock.getBoundingClientRect().left, box = seen('ytlr-search-bar') || seen('ytlr-search-text-box');
      var room = left - (box ? box.getBoundingClientRect().right : 0) - innerWidth * 0.028;
      phone.text.style.display = '';
      if (phone.el.offsetWidth > room) { phone.text.style.display = 'none'; }
      if (phone.el.offsetWidth > room) { phone.el.style.display = 'none'; }
      phone.el.style.right = innerWidth - left + innerWidth * 0.018 + 'px';
    }
    /* With the left menu open the row is shorter, so the search bar keeps its own size. */
    document.body.classList.toggle('tubenest-wide', !!bar && bar.getBoundingClientRect().left < innerWidth * 0.15);
  }
  setInterval(function () { try { drawHead(); } catch (e) {} }, 250);

  /* ---------- tell the app which screen is showing ---------- */
  var lastRoute = null;
  /* Something of YouTube is on the screen: the app's loading screen can go. */
  var shownTimer = setInterval(function () {
    var f = document.querySelectorAll('.zylon-focus'), last = f[f.length - 1], app = document.querySelector('ytlr-app');
    /* YouTube lays its page out before it draws anything: wait for words, and a moment more. */
    var ready = last && last.getBoundingClientRect().width && app && app.textContent.trim().length > 20;
    if (!ready && videoId()) { /* opened straight on a video, which shows no controls by itself */
      var v = player() && player().querySelector('video');
      ready = v && v.readyState > 2 && v.currentTime > 0;
    }
    if (ready && window.ReactNativeWebView) {
      clearInterval(shownTimer);
      setTimeout(function () { window.ReactNativeWebView.postMessage('shown'); }, 700);
    }
  }, 200);
  setInterval(function () {
    var signin = !!document.querySelector('ytlr-welcome, ytlr-url-sign-in-renderer, ytlr-qr-code-renderer, ytlr-sign-in-renderer, ytlr-account-selector');
    var r = String(location.hash || '') + (signin ? '|signin' : '');
    if (stack.length && !videoId() && !/settings/i.test(r) && r !== lastRoute) { closeAll(); }
    if (r !== lastRoute && window.ReactNativeWebView) { lastRoute = r; window.ReactNativeWebView.postMessage('route:' + r); }
  }, 700);
})();
