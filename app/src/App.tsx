import {WebView} from '@amazon-devices/webview';
import * as React from 'react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {BackHandler, StyleSheet, View} from 'react-native';
import {
  useHideSplashScreenCallback,
  usePreventHideSplashScreen,
  useTVEventHandler,
} from '@amazon-devices/react-native-kepler';
import {SockServer} from '@amazon-devices/sockserver';
import {UPLOAD_PAGE} from './uploadPage';
import {YOUTUBE_SCRIPT} from './youtubeScript';
import {ServerNotice} from './ServerNotice';
import qrcode from '../assets/qrcode.js';
import {extrasFor, isCompanion} from './extras';
import {NativePlayer, PlayerHandle} from './NativePlayer';
import {PLAY_MODES, PlayMode, nextVideo, usePlayMode} from './playMode';
import {
  WebViewErrorEvent,
  WebViewMessageEvent,
} from '@amazon-devices/webview/dist/types/WebViewTypes';

const YOUTUBE_URL = 'https://www.youtube.com/tv';
// The on-stick video server (upload page + My Videos playback).
const PORT = 8080;
const LOCAL = `http://127.0.0.1:${PORT}`;
const videosUrl = (host: string, offline = false) =>
  `file:///pkg/assets/videos.html?port=${PORT}&host=${encodeURIComponent(host || '127.0.0.1')}${offline ? '&offline=1' : ''}`;
// YouTube only serves its TV (leanback) interface to TV browsers.
const TV_USER_AGENT =
  'Mozilla/5.0 (Linux armeabi-v7a; Android) Cobalt/25.lts.30.1034943-gold ' +
  '(unlike Gecko) v8/8.8.278.17-jit gles Starboard/15, ' +
  'Amazon_ATV_mt8696_2025/0 (Amazon, AFTKRT, Wireless) com.amazon.firetv.youtube/25';

type Mode = 'youtube' | 'videos';

// Home-ish YouTube screens where the "add videos" panel is shown.
const isHomeRoute = (r: string) =>
  !/watch|search|settings|account|channel|playlist|player|signin|sign_in/i.test(r);

export const App = () => {
  const webRef = useRef<any>(null);
  const [mode, setMode] = useState<Mode>('youtube');
  const [offline, setOffline] = useState(false);
  const [route, setRoute] = useState('');
  const [ip, setIp] = useState('');
  const [serverError, setServerError] = useState('');
  const [playing, setPlaying] = useState<string | null>(null); // file name
  const [live, setLive] = useState(''); // set while the playing video stays on a phone
  const [key, setKey] = useState(''); // the code in the phone page's address
  const [playMode, setPlayMode] = usePlayMode();
  const [opened, setOpened] = useState(0); // times My Videos had to be opened again
  const pageUp = useRef(false); // the My Videos page is running
  const filesRef = useRef<string[]>([]); // My Videos, in the order shown
  const allFilesRef = useRef<string[]>([]); // the same, with thumbnails, subtitles and added audio
  const playedRef = useRef<string[]>([]); // played in this shuffle round
  const failedRef = useRef(0); // videos in a row that could not be played
  const playerRef = useRef<PlayerHandle | null>(null);
  usePreventHideSplashScreen();
  const hideSplashScreenCallback = useHideSplashScreenCallback();
  useEffect(() => {
    const t = setTimeout(() => hideSplashScreenCallback(), 12000);
    return () => clearTimeout(t);
  }, [hideSplashScreenCallback]);

  // The private code of the phone page. POST makes a new one, which locks out every phone that has the old one.
  const readKey = useCallback((method: 'GET' | 'POST') => {
    fetch(`${LOCAL}/api/link`, {method})
      .then(r => r.json())
      .then((l: {key: string}) => setKey(l.key))
      .catch(() => {});
  }, []);

  // Start the video server while the app is open, and keep the link current
  // (the IP changes when the Fire Stick joins another network).
  useEffect(() => {
    try {
      const res = SockServer.start(PORT, UPLOAD_PAGE);
      if (res !== 'ok') { setServerError(res); }
    } catch (e) {
      setServerError(String(e));
    }
    const readIp = () => {
      try { setIp(SockServer.getIpAddress()); } catch (e) { setIp(''); }
    };
    readIp();
    readKey('GET');
    const t = setInterval(readIp, 4000);
    return () => clearInterval(t);
  }, [readKey]);

  const link = ip && key ? `http://${ip}:${PORT}/${key}` : '';
  const videosUrlRef = useRef(videosUrl(ip));
  if (mode === 'youtube' || offline) { videosUrlRef.current = videosUrl(ip, offline); }
  useEffect(() => {
    if (mode === 'videos' && ip) {
      webRef.current?.injectJavaScript(`window.__setHost && window.__setHost(${JSON.stringify(ip)});true;`);
    }
  }, [ip, mode]);

  // Show the phone page's address and QR code beside the clock.
  const pushLink = useCallback(() => {
    let bits = '';
    if (link) {
      const qr = qrcode(0, 'L');
      qr.addData(link);
      qr.make();
      const n = qr.getModuleCount();
      for (let i = 0; i < n * n; i++) { bits += qr.isDark(Math.floor(i / n), i % n) ? '1' : '0'; }
    }
    webRef.current?.injectJavaScript(`window.__tubenestLink && window.__tubenestLink(${JSON.stringify(link)}, '${bits}');true;`);
  }, [link]);
  useEffect(() => { if (mode === 'youtube') { pushLink(); } }, [mode, pushLink]);

  // Text typed on the phone page. A finished search always opens; while still typing it only
  // follows along when nothing is playing.
  const youtubeUrl = useRef(YOUTUBE_URL);
  const busyRef = useRef(false);
  busyRef.current = !!playing || mode === 'videos' || /watch\?/.test(route);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const keyRef = useRef(key);
  keyRef.current = key;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const showSearch = useCallback((q: string, done: boolean) => {
    if (!done && busyRef.current) { return; }
    if (modeRef.current === 'youtube' && !playingRef.current) {
      webRef.current?.injectJavaScript(`window.__tubenestSearch && window.__tubenestSearch(${JSON.stringify(q)});true;`);
      return;
    }
    youtubeUrl.current = `${YOUTUBE_URL}#/search?q=${encodeURIComponent(q)}`;
    setPlaying(null);
    setOffline(false);
    setMode('youtube');
  }, []);
  useEffect(() => { if (mode === 'videos') { youtubeUrl.current = YOUTUBE_URL; } }, [mode]);

  // What phones ask for, collected from the server.
  const watchedAt = useRef(0); // a phone was looking at the playback controls
  const onPhone = useRef((_type: string, _v: string) => {});
  onPhone.current = (type, v) => {
    if (type === 'watch') { watchedAt.current = Date.now(); report.current(); return; }
    if (type === 'typing' || type === 'search') { if (v) { showSearch(v, type === 'search'); } return; }
    if (type === 'stream') {
      playedRef.current = [];
      failedRef.current = 0;
      setLive(v.slice(0, v.indexOf('/')));
      setPlaying(v.slice(v.indexOf('/') + 1));
      return;
    }
    if (type === 'play') { // a video saved on the stick
      loadList().then(() => {
        if (!filesRef.current.includes(v)) { return; }
        playedRef.current = [];
        failedRef.current = 0;
        if (live) { stopLive(); }
        setPlaying(v);
      }).catch(() => {});
      return;
    }
    const n = Number(v) || 0;
    if (playing) {
      const p = playerRef.current;
      if (type === 'toggle') { p?.togglePause(); }
      else if (type === 'seekby') { p?.seekBy(n); }
      else if (type === 'seekto') { p?.seekTo(n); }
      else if (type === 'next') { playNext(true); }
    } else if (mode === 'youtube') {
      webRef.current?.injectJavaScript(`window.__tubenestControl && window.__tubenestControl('${type}', ${n});true;`);
    }
    setTimeout(() => report.current(), 250);
  };
  useEffect(() => {
    let alive = true;
    let seq = -1; // the first answer only tells where to start
    const next = () => {
      if (!alive) { return; }
      fetch(`${LOCAL}/api/events?after=${seq}`)
        .then(r => r.json())
        .then((l: {seq: number; events: {type: string; v: string}[]}) => {
          if (alive && seq >= 0) { l.events.forEach(e => onPhone.current(e.type, e.v)); }
          seq = l.seq;
          next();
        })
        .catch(() => { setTimeout(next, 3000); });
    };
    next();
    return () => { alive = false; };
  }, []);

  // Tell the phone page what is playing, but only while a phone is looking.
  const sendState = useCallback((state: string) => {
    fetch(`${LOCAL}/api/state?s=${encodeURIComponent(state)}`, {method: 'POST'}).catch(() => {});
  }, []);
  const report = useRef(() => {});
  report.current = () => {
    if (Date.now() - watchedAt.current > 12000) { return; }
    if (playing) {
      const st = playerRef.current?.state();
      sendState(st ? JSON.stringify({...st, title: playing.replace(/\.[^.]+$/, ''), next: !live}) : 'null');
    } else if (mode === 'youtube') {
      webRef.current?.injectJavaScript('window.__tubenestState && window.__tubenestState();true;');
    } else {
      sendState('null');
    }
  };
  useEffect(() => {
    const t = setInterval(() => report.current(), 1000);
    return () => clearInterval(t);
  }, []);

  // The video from the phone was closed: the phone can stop sending.
  const stopLive = useCallback(() => {
    setLive('');
    fetch(`${LOCAL}/api/live?size=0`, {method: 'POST'}).catch(() => {});
  }, []);
  useEffect(() => { if (live && !playing) { stopLive(); } }, [live, playing, stopLive]);

  const loadList = useCallback(() => fetch(`${LOCAL}/api/list`)
    .then(r => r.text())
    .then(txt => {
      allFilesRef.current = (JSON.parse(txt).files as {name: string}[]).map(f => f.name);
      filesRef.current = allFilesRef.current.filter(n => !isCompanion(n));
      return txt;
    }), []);
  const pushList = useCallback(() => {
    loadList()
      .then(txt => {
        webRef.current?.injectJavaScript(`window.__setData && window.__setData(${txt}, ${JSON.stringify(keyRef.current)});true;`);
      })
      .catch(() => {});
  }, [loadList]);

  useEffect(() => {
    if (mode !== 'videos') { return; }
    const push = pushList;
    const first = setTimeout(push, 800);
    const t = setInterval(push, 3000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [mode, pushList]);

  // Keep the shuffle/repeat button in My Videos in step.
  const pushMode = useCallback(() => {
    webRef.current?.injectJavaScript(`window.__setMode && window.__setMode(${JSON.stringify(playMode)});true;`);
  }, [playMode]);
  useEffect(() => { if (mode === 'videos' && !playing) { pushMode(); } }, [mode, playing, pushMode]);

  const cycleMode = useCallback(() => {
    const ids = Object.keys(PLAY_MODES) as PlayMode[];
    setPlayMode(ids[(ids.indexOf(playMode) + 1) % ids.length]);
  }, [playMode, setPlayMode]);

  // Move on from the current video: by itself at the end, or with the Down key.
  const playNext = useCallback((byUser: boolean) => {
    if (live) { if (!byUser) { setPlaying(null); } return; } // a single video from a phone
    if (playing) { setPlaying(nextVideo(filesRef.current, playing, playMode, playedRef.current, byUser)); }
  }, [playMode, playing, live]);

  // SponsorBlock: YouTube's page is not allowed to contact it, so ask from here.
  const sendSegments = useCallback((id: string) => {
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) { return; }
    const cats = '["sponsor","selfpromo","interaction","intro","outro","preview","music_offtopic","filler"]';
    fetch(`https://sponsor.ajay.app/api/skipSegments?videoID=${id}&categories=${encodeURIComponent(cats)}`)
      .then(r => (r.ok ? r.json() : [])) // 404 = nothing marked for this video
      .then(list => webRef.current?.injectJavaScript(
        `window.__tubenestSegments && window.__tubenestSegments(${JSON.stringify(id)}, ${JSON.stringify(list)});true;`))
      .catch(() => {});
  }, []);

  // Manage in My Videos: delete a video, or only its subtitles / added audio.
  const removeFiles = useCallback(async (names: string[]) => {
    try {
      for (const name of names) {
        if (!allFilesRef.current.includes(name)) { continue; }
        const r = await fetch(`${LOCAL}/api/delete?name=${encodeURIComponent(name)}`, {method: 'POST'});
        if (!r.ok) { throw new Error(String(r.status)); }
      }
    } catch (e) {
      webRef.current?.injectJavaScript('window.__removeFailed && window.__removeFailed();true;');
    }
    pushList();
  }, [pushList]);

  const onMessage = useCallback((e: WebViewMessageEvent) => {
    const data = e.nativeEvent.data;
    if (data === 'exit-library') { setOffline(false); setMode('youtube'); return; }
    if (data === 'need-data') { pageUp.current = true; pushList(); pushMode(); return; }
    if (data === 'need-link') { pushLink(); return; }
    if (data === 'new-link') { readKey('POST'); return; }
    if (data.startsWith('state:')) { sendState(data.slice(6)); return; }
    if (data.startsWith('remove:')) { removeFiles(JSON.parse(data.slice(7))); return; }
    if (data === 'cycle-mode') { cycleMode(); return; }
    if (data.startsWith('segments:')) { sendSegments(data.slice(9)); return; }
    if (data.startsWith('route:')) { setRoute(data.slice(6)); }
    if (data.startsWith('play:')) {
      playedRef.current = [];
      failedRef.current = 0;
      setPlaying(data.slice(5));
    }
  }, [pushList, pushMode, cycleMode, sendSegments, removeFiles, pushLink, readKey, sendState]);

  // When ☰ is pressed while YouTube is still starting, the WebView sometimes never loads
  // My Videos. The page reports within a second, so open it again if it stays silent.
  useEffect(() => {
    if (mode !== 'videos' || playing) { return; }
    pageUp.current = false;
    const t = setTimeout(() => { if (!pageUp.current) { setOpened(n => n + 1); } }, 3000);
    return () => clearTimeout(t);
  }, [mode, playing, opened]);

  // Remote: ☰ opens/closes My Videos (or the player options during a YouTube video); in My Videos, Back and Play/Pause go to the page.
  useTVEventHandler((evt: any) => {
    if (!evt || evt.eventKeyAction !== 0) { return; }
    const web = webRef.current;
    if (playing) {
      const p = playerRef.current;
      if (evt.eventType === 'select' || evt.eventType === 'playpause') { p?.togglePause(); }
      else if (evt.eventType === 'right' || evt.eventType === 'skip_forward' || evt.eventType === 'forward') { p?.seekBy(10); }
      else if (evt.eventType === 'left' || evt.eventType === 'skip_backward' || evt.eventType === 'rewind') { p?.seekBy(-10); }
      else if (evt.eventType === 'up') { cycleMode(); p?.showInfo(); }
      else if (evt.eventType === 'down') { playNext(true); }
      else if (evt.eventType === 'menu' && p?.toggleSubtitles()) { /* done */ }
      else if (evt.eventType === 'back' || evt.eventType === 'menu') { setPlaying(null); }
      return;
    }
    if (evt.eventType === 'menu' || evt.eventType === 'context_menu') {
      if (mode === 'youtube' && /watch\?/.test(route)) { // during a video: player options
        web?.injectJavaScript('window.__tubenestPanel && window.__tubenestPanel();true;');
        return;
      }
      setOffline(false);
      setMode(m => (m === 'youtube' ? 'videos' : 'youtube'));
    } else if (mode === 'videos' && evt.eventType === 'back') {
      web?.injectJavaScript('window.__libBack && window.__libBack();true;');
    } else if (mode === 'videos' && evt.eventType === 'playpause') {
      web?.injectJavaScript('window.__libPlayPause && window.__libPlayPause();true;');
    }
  });

  // Back inside My Videos returns to YouTube instead of closing the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => mode === 'videos' || !!playing);
    return () => sub.remove();
  }, [mode, playing]);

  // Addresses of a stored file: on the stick itself, then through its network address.
  const fileUrls = (name: string) =>
    ['127.0.0.1', ip].filter(Boolean).map(h => `http://${h}:${PORT}/v/${encodeURIComponent(name)}`);
  const extras = playing && !live ? extrasFor(playing, allFilesRef.current) : {};

  const showPanel = mode === 'youtube' && isHomeRoute(route);

  return (
    <View style={[styles.container, playing ? styles.clear : null]}>
      {playing ? null : (
      <WebView
        key={mode === 'videos' ? `videos${opened}` : mode}
        ref={webRef}
        style={styles.webview}
        allowSystemKeyEvents
        allowsDefaultMediaControl
        domStorageEnabled
        hasTVPreferredFocus
        javaScriptEnabled
        thirdPartyCookiesEnabled
        allowFileAccess
        mediaPlaybackRequiresUserAction={false}
        mixedContentMode="always"
        userAgent={mode === 'youtube' ? TV_USER_AGENT : undefined}
        injectedJavaScriptBeforeContentLoaded={mode === 'youtube' ? YOUTUBE_SCRIPT : 'true;'}
        source={{uri: mode === 'youtube' ? youtubeUrl.current : videosUrlRef.current}}
        onMessage={onMessage}
        onLoad={() => {
          hideSplashScreenCallback();
          if (mode === 'youtube') { webRef.current?.injectJavaScript(YOUTUBE_SCRIPT); } else { pushList(); pushMode(); }
        }}
        onError={({nativeEvent: {code, url, description}}: WebViewErrorEvent) => {
          console.error(`[TubeNest onError]: (${code}: ${url}) ${description}`);
          hideSplashScreenCallback();
          // YouTube itself could not load (no internet): open My Videos instead,
          // which works offline. Errors from YouTube's own sub-requests are ignored.
          const u = String(url || '');
          if (mode === 'youtube' && (u === '' || u.startsWith(YOUTUBE_URL))) {
            setOffline(true);
            setMode('videos');
          }
        }}
      />
      )}
      {playing ? (
        <NativePlayer
          key={live + playing}
          ref={playerRef}
          mode={playMode}
          fromPhone={!!live}
          title={playing.replace(/\.[^.]+$/, '')}
          urls={live ? [`${LOCAL}/live/${live}`] : fileUrls(playing)}
          subtitles={extras.subtitles && fileUrls(extras.subtitles)[0]}
          audioUrls={extras.audio ? fileUrls(extras.audio) : undefined}
          onPlaying={() => { failedRef.current = 0; }}
          onEnded={() => {
            if (playMode === 'one' && !live) { return true; } // the player starts it again
            playNext(false);
            return false;
          }}
          onFailed={() => {
            // Skip a file that can't be played, unless nothing can.
            failedRef.current += 1;
            if (live) { setPlaying(null); return; }
            if (playMode === 'loop' || playMode === 'shuffle') {
              if (failedRef.current < filesRef.current.length) { playNext(false); }
            }
          }}
        />
      ) : null}
      {showPanel && !playing && (!link || serverError) ? <ServerNotice error={serverError} /> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: '#000000'},
  clear: {backgroundColor: 'transparent'},
  webview: {flex: 1, backgroundColor: '#000000'},
});
