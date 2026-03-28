'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import styles from './HandPose.module.css';

/* ══════════════════════════════════════════════════════════════
   상수
══════════════════════════════════════════════════════════════ */
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const WASM_CDN  = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';

const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],
  [0,5],[5,6],[6,7],[7,8],
  [0,9],[9,10],[10,11],[11,12],
  [0,13],[13,14],[14,15],[15,16],
  [0,17],[17,18],[18,19],[19,20],
  [5,9],[9,13],[13,17],
];
const JOINT_COLOR = '#00AFFF';
const LINE_COLOR  = '#7B61FF';
const FINGER_PAIRS = [
  { name: '검지', tip: 8,  pip: 6  },
  { name: '중지', tip: 12, pip: 10 },
  { name: '약지', tip: 16, pip: 14 },
  { name: '새끼', tip: 20, pip: 18 },
];

const GESTURES = [
  { key: 'ok',     emoji: '👌', name: 'OK',    type: 'basic' },
  { key: 'v',      emoji: '✌️', name: 'V',     type: 'basic' },
  { key: 'thumbs', emoji: '👍', name: '엄지척', type: 'basic' },
  { key: 'fist',   emoji: '✊', name: '주먹',  type: 'basic' },
  { key: 'open',   emoji: '🖐', name: '보',    type: 'basic' },
  { key: 'free',   emoji: '✨', name: '자유',  type: 'basic' },
];
const GAME_GESTURES = GESTURES.slice(0, 5);

const GAME_TIME  = 30;
const HOLD_TIME  = 3;     // 게이지 100%까지 유지할 시간 (초)
const FPS_TARGET = 30;
const GAUGE_INC  = 100 / (HOLD_TIME * FPS_TARGET);
const GAUGE_DEC  = GAUGE_INC * 0.4;
const MAX_CUSTOM = 5;
const CONFETTI_COLORS = ['#FF1493','#FF69B4','#4ECDC4','#FFD700','#FFB347','#9D8DF1'];

/* ══════════════════════════════════════════════════════════════
   순수 함수
══════════════════════════════════════════════════════════════ */
function detectPalm(lm, handedness) {
  const x5 = lm[5].x, x17 = lm[17].x;
  return handedness === 'Right' ? (x5 > x17 ? '손바닥' : '손등') : (x5 < x17 ? '손바닥' : '손등');
}
function detectThumb(lm, handedness, palmOrBack) {
  const tipX = lm[4].x, ipX = lm[3].x;
  if (handedness === 'Right' && palmOrBack === '손바닥') return tipX > ipX;
  if (handedness === 'Right' && palmOrBack === '손등')   return tipX < ipX;
  if (handedness === 'Left'  && palmOrBack === '손바닥') return tipX < ipX;
  if (handedness === 'Left'  && palmOrBack === '손등')   return tipX > ipX;
  return false;
}
function analyzeFingers(lm, handedness) {
  const palmOrBack = detectPalm(lm, handedness);
  const thumbOpen  = detectThumb(lm, handedness, palmOrBack);
  const fingers = [
    { name: '엄지', open: thumbOpen,
      j1: `4(${lm[4].x.toFixed(3)})`, j2: `3(${lm[3].x.toFixed(3)})`,
      cmp: thumbOpen ? '>' : '≤' },
    ...FINGER_PAIRS.map(fp => {
      const open = lm[fp.tip].y < lm[fp.pip].y;
      return { name: fp.name, open,
        j1: `${fp.tip}(${lm[fp.tip].y.toFixed(3)})`,
        j2: `${fp.pip}(${lm[fp.pip].y.toFixed(3)})`,
        cmp: open ? '<' : '≥' };
    }),
  ];
  return { palmOrBack, fingers };
}
function majority(history) { return history.filter(Boolean).length >= 2; }

function dist2D(a, b) { return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2); }

function detectGesture(isExt, lm) {
  const [thumb, index, middle, ring, pinky] = isExt;
  if (dist2D(lm[4], lm[8]) <= 0.06 && middle && ring && pinky) return 'ok';
  if (!thumb && index && middle && !ring && !pinky) return 'v';
  if (thumb && !index && !middle && !ring && !pinky) return 'thumbs';
  if (!thumb && !index && !middle && !ring && !pinky) return 'fist';
  if (thumb && index && middle && ring && pinky) return 'open';
  return 'free';
}
function majorityGesture(history) {
  if (!history.length) return { key: 'free', count: 0 };
  const freq = {};
  history.forEach(k => { freq[k] = (freq[k] ?? 0) + 1; });
  let best = 'free', bestN = 0;
  Object.entries(freq).forEach(([k, n]) => { if (n > bestN) { best = k; bestN = n; } });
  return { key: best, count: bestN };
}

/* ── 나만의 제스처 유사도 ── */
function normalizeLandmarks(lm) {
  const wx = lm[0].x, wy = lm[0].y;
  const scale = Math.sqrt((lm[9].x - wx) ** 2 + (lm[9].y - wy) ** 2);
  if (scale < 0.001) return null;
  return lm.map(p => ({ x: (p.x - wx) / scale, y: (p.y - wy) / scale }));
}
function similarityCheck(current, stored) {
  const a = normalizeLandmarks(current);
  const b = normalizeLandmarks(stored);
  if (!a || !b) return false;
  let sum = 0;
  for (let i = 0; i < 21; i++) sum += dist2D(a[i], b[i]);
  return (sum / 21) <= 0.3;
}

/* ── 미션 픽커 ── */
function pickBasicMission() {
  return GAME_GESTURES[Math.floor(Math.random() * GAME_GESTURES.length)];
}
function pickCustomMission(customs) {
  const pool = [
    ...GAME_GESTURES,
    ...customs.map((cg, idx) => ({
      key: `custom_${idx}`, emoji: '🤌', name: cg.name, type: 'custom',
      landmarks: cg.landmarks, thumbnail: cg.thumbnail,
    })),
  ];
  return pool[Math.floor(Math.random() * pool.length)];
}

/* ══════════════════════════════════════════════════════════════
   컴포넌트
══════════════════════════════════════════════════════════════ */
export default function HandPose() {
  /* ── Refs ── */
  const videoRef     = useRef(null);
  const canvasRef    = useRef(null);
  const detectorRef  = useRef(null);
  const rafRef       = useRef(null);
  const lastTimeRef  = useRef(-1);
  const handHistRef  = useRef([Array.from({length:5},()=>[]), Array.from({length:5},()=>[])]);
  const gestHistRef  = useRef([[], []]);

  /* 게임 refs */
  const gameActiveRef    = useRef(false);
  const missionRef       = useRef(GAME_GESTURES[0]);
  const gaugeRef         = useRef(0);
  const scoreRef         = useRef(0);
  const successCoolRef   = useRef(false);
  const gameModeRef      = useRef('basic');
  const currentLmRef     = useRef(null); // 현재 프레임 첫 번째 손 landmarks
  const customGesturesRef = useRef([]);  // state와 동기화

  /* 캡처 refs */
  const captureNameRef   = useRef('');

  /* ── 오디오 ── */
  const audioCtxRef = useRef(null);
  const initAudio = () => {
    if (!audioCtxRef.current)
      audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
  };
  const playTone = (freq, dur, startAt = 0) => {
    if (!audioCtxRef.current) return;
    const osc = audioCtxRef.current.createOscillator();
    const gain = audioCtxRef.current.createGain();
    osc.frequency.value = freq;
    const t = audioCtxRef.current.currentTime + startAt;
    gain.gain.setValueAtTime(0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain); gain.connect(audioCtxRef.current.destination);
    osc.start(t); osc.stop(t + dur);
  };
  const soundSuccess  = () => { initAudio(); playTone(523,0.12,0); playTone(659,0.12,0.12); playTone(784,0.18,0.24); };
  const soundGameOver = () => { initAudio(); playTone(784,0.2,0); playTone(523,0.3,0.22); };

  /* ── React 상태 ── */
  const [isLoading,       setIsLoading]       = useState(true);
  const [handInfos,       setHandInfos]       = useState([]);
  const [gameState,       setGameState]       = useState('idle');
  const [score,           setScore]           = useState(0);
  const [timeLeft,        setTimeLeft]        = useState(GAME_TIME);
  const [gauge,           setGauge]           = useState(0);
  const [mission,         setMission]         = useState(GAME_GESTURES[0]);
  const [showSuccess,     setShowSuccess]     = useState(false);
  const [confettiPieces,  setConfettiPieces]  = useState([]);
  const [modeTab,         setModeTab]         = useState('basic');

  // 나만의 제스처
  const [customGestures,   setCustomGestures]   = useState([]);
  const [showModal,        setShowModal]        = useState(false);
  const [pendingName,      setPendingName]      = useState('');
  const [captureCountdown, setCaptureCountdown] = useState(null);

  // customGestures state → ref 동기화
  useEffect(() => { customGesturesRef.current = customGestures; }, [customGestures]);

  /* ── 컨페티 ── */
  const triggerConfetti = useCallback(() => {
    const pieces = Array.from({length:20}, (_,i) => ({
      id: Date.now()+i,
      left: `${Math.random()*100}%`,
      color: CONFETTI_COLORS[Math.floor(Math.random()*CONFETTI_COLORS.length)],
      delay: `${Math.random()*0.4}s`,
      size: `${Math.random()*8+6}px`,
    }));
    setConfettiPieces(pieces);
    setTimeout(() => setConfettiPieces([]), 2200);
  }, []);

  /* ── 게임 시작 ── */
  const startGame = useCallback((mode) => {
    initAudio();
    const m = mode === 'custom' && customGesturesRef.current.length > 0
      ? pickCustomMission(customGesturesRef.current)
      : pickBasicMission();
    gameModeRef.current    = mode || 'basic';
    missionRef.current     = m;
    gaugeRef.current       = 0;
    scoreRef.current       = 0;
    successCoolRef.current = false;
    setMission(m); setScore(0); setGauge(0); setTimeLeft(GAME_TIME);
    gameActiveRef.current  = true;
    setGameState('playing');

    const timerInterval = setInterval(() => {
      setTimeLeft(prev => {
        const next = prev - 1;
        if (next <= 0) {
          clearInterval(timerInterval);
          gameActiveRef.current = false;
          setGameState('ended');
          soundGameOver();
        }
        return next;
      });
    }, 1000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── 성공 처리 ── */
  const handleSuccess = useCallback(() => {
    if (successCoolRef.current) return;
    successCoolRef.current = true;
    gaugeRef.current = 0;
    setGauge(0);
    scoreRef.current += 1;
    setScore(scoreRef.current);
    setShowSuccess(true);
    soundSuccess();
    triggerConfetti();
    setTimeout(() => {
      setShowSuccess(false);
      if (gameActiveRef.current) {
        const m = gameModeRef.current === 'custom' && customGesturesRef.current.length > 0
          ? pickCustomMission(customGesturesRef.current)
          : pickBasicMission();
        missionRef.current = m;
        setMission(m);
      }
      successCoolRef.current = false;
    }, 1000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triggerConfetti]);

  /* ── 캡처 ── */
  const doCapture = useCallback(() => {
    const lm = currentLmRef.current;
    if (!lm) { console.warn('No landmarks to capture'); return; }
    try {
      const video  = videoRef.current;
      const skel   = canvasRef.current;
      const off    = document.createElement('canvas');
      off.width    = video?.videoWidth  || 640;
      off.height   = video?.videoHeight || 480;
      const octx   = off.getContext('2d');
      // 거울 반전 포함 합성
      if (video) {
        octx.save(); octx.scale(-1,1);
        octx.drawImage(video, -off.width, 0, off.width, off.height);
        octx.restore();
      }
      if (skel) {
        octx.save(); octx.scale(-1,1);
        octx.drawImage(skel, -off.width, 0, off.width, off.height);
        octx.restore();
      }
      const thumbnail = off.toDataURL('image/jpeg', 0.65);
      const landmarks = lm.map(p => ({ x: p.x, y: p.y, z: p.z ?? 0 }));
      setCustomGestures(prev => [...prev, { name: captureNameRef.current, landmarks, thumbnail }].slice(0, MAX_CUSTOM));
    } catch (e) { console.error('Capture error:', e); }
  }, []);

  const handleOpenModal = () => {
    setPendingName('');
    setShowModal(true);
  };

  const handleModalSave = () => {
    const name = pendingName.trim();
    if (!name) return;
    captureNameRef.current = name;
    setShowModal(false);
    setPendingName('');

    // 카운트다운: 3 → 2 → 1 → 📸
    const counts = ['3', '2', '1', '📸'];
    let idx = 0;
    setCaptureCountdown(counts[0]);
    const iv = setInterval(() => {
      idx++;
      if (idx < counts.length) {
        setCaptureCountdown(counts[idx]);
        if (counts[idx] === '📸') {
          doCapture();
          setTimeout(() => setCaptureCountdown(null), 700);
          clearInterval(iv);
        }
      }
    }, 1000);
  };

  const deleteCustomGesture = (idx) => {
    setCustomGestures(prev => prev.filter((_, i) => i !== idx));
  };

  /* ── MediaPipe 초기화 + RAF 루프 ── */
  useEffect(() => {
    let isActive = true;

    async function init() {
      try {
        const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
        const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
        const landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numHands: 2,
        });
        if (!isActive) { landmarker.close(); return; }
        detectorRef.current = landmarker;

        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } });
        if (!isActive) { stream.getTracks().forEach(t => t.stop()); return; }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setIsLoading(false);

        const detect = () => {
          if (!isActive || !detectorRef.current || !videoRef.current) return;
          const video  = videoRef.current;
          const canvas = canvasRef.current;
          if (!canvas || video.readyState < 2 || video.currentTime === lastTimeRef.current) {
            rafRef.current = requestAnimationFrame(detect);
            return;
          }
          lastTimeRef.current = video.currentTime;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;

          const results = detectorRef.current.detectForVideo(video, performance.now());
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          const w = canvas.width, h = canvas.height;
          const newInfos = [];

          let currentGKey = 'free';
          let currentRawLm = null;

          if (results.landmarks?.length > 0) {
            results.landmarks.forEach((lm, i) => {
              const handedness = results.handedness?.[i]?.[0]?.categoryName ?? 'Right';
              const label = handedness === 'Left' ? '왼손' : '오른손';
              const { palmOrBack, fingers } = analyzeFingers(lm, handedness);

              // 손가락 히스토리
              const hist = handHistRef.current[i] ?? Array.from({length:5},()=>[]);
              fingers.forEach((f, fi) => { hist[fi] = [...(hist[fi]||[]), f.open].slice(-3); });
              handHistRef.current[i] = hist;
              const confirmed = fingers.map((f, fi) => majority(hist[fi]||[f.open]));
              const openCount = confirmed.filter(Boolean).length;

              // 제스처 히스토리
              const rawG = detectGesture(confirmed, lm);
              const gH   = gestHistRef.current[i] ?? [];
              const newGH = [...gH, rawG].slice(-5);
              gestHistRef.current[i] = newGH;
              const { key: gKey, count: gCount } = majorityGesture(newGH);
              const gestureInfo = GESTURES.find(g => g.key === gKey) ?? GESTURES[5];

              // 첫 번째 손 데이터 저장
              if (i === 0) { currentGKey = gKey; currentRawLm = lm; }

              // 픽셀 좌표
              const pts = lm.map(p => ({ x: p.x * w, y: p.y * h }));

              // 스켈레톤
              ctx.strokeStyle = LINE_COLOR; ctx.lineWidth = 2.5;
              CONNECTIONS.forEach(([a, b]) => {
                ctx.beginPath(); ctx.moveTo(pts[a].x, pts[a].y); ctx.lineTo(pts[b].x, pts[b].y); ctx.stroke();
              });
              pts.forEach(pt => {
                ctx.beginPath(); ctx.arc(pt.x, pt.y, 5, 0, Math.PI*2); ctx.fillStyle = JOINT_COLOR; ctx.fill();
              });

              // 제스처 HUD
              const wrist = pts[0];
              ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 6;
              ctx.font = 'bold 36px sans-serif'; ctx.fillStyle = '#fff';
              ctx.fillText(gestureInfo.emoji, wrist.x - 20, wrist.y - 40);
              ctx.font = 'bold 15px sans-serif';
              ctx.fillText(gestureInfo.name, wrist.x + 20, wrist.y - 20);
              ctx.shadowBlur = 0;
              ctx.font = 'bold 13px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.7)';
              ctx.fillText(label, wrist.x + 10, wrist.y - 5);

              newInfos.push({ label, palmOrBack, handedness, fingers, confirmed, openCount, gestureInfo, gCount, totalFrames: newGH.length });
            });
          }

          // 현재 landmarks 저장 (캡처 & 게임 판정용)
          currentLmRef.current = currentRawLm;

          // ── 게임 로직 ──
          if (gameActiveRef.current && !successCoolRef.current) {
            const curMission = missionRef.current;
            let match = false;
            if (curMission.type === 'custom') {
              if (currentRawLm) match = similarityCheck(currentRawLm, curMission.landmarks);
            } else {
              match = currentGKey === curMission.key;
            }
            let newGauge = gaugeRef.current;
            newGauge = match
              ? Math.min(100, newGauge + GAUGE_INC)
              : Math.max(0, newGauge - GAUGE_DEC);
            gaugeRef.current = newGauge;
            setGauge(Math.round(newGauge));
            if (newGauge >= 100) handleSuccess();
          }

          if (!results.landmarks?.length) {
            handHistRef.current = [Array.from({length:5},()=>[]), Array.from({length:5},()=>[])];
            gestHistRef.current = [[], []];
          }

          setHandInfos(newInfos);
          rafRef.current = requestAnimationFrame(detect);
        };

        rafRef.current = requestAnimationFrame(detect);
      } catch (err) { console.error('HandPose init error:', err); }
    }

    init();
    return () => {
      isActive = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (detectorRef.current) { detectorRef.current.close(); detectorRef.current = null; }
      if (videoRef.current?.srcObject) videoRef.current.srcObject.getTracks().forEach(t => t.stop());
    };
  }, [handleSuccess]);

  /* ── 파생 값 ── */
  const isDanger  = timeLeft <= 10 && gameState === 'playing';
  const timerPct  = (timeLeft / GAME_TIME) * 100;
  const isGlowing = gauge >= 75;

  /* ══════════════════════ JSX ══════════════════════ */
  return (
    <div className={styles.container}>
      <h2 className={styles.title}>✋ 핸드포즈 챌린지</h2>

      <div className={styles.mainLayout}>
        {/* ── 웹캠 카드 (65%) ── */}
        <div className={styles.webcamCard}>
          <div className={styles.videoWrapper}>
            <video ref={videoRef} className={styles.webcam} autoPlay muted playsInline />
            <canvas ref={canvasRef} className={styles.overlayCanvas} />

            {isLoading && (
              <div className={styles.loadingOverlay}>
                <div className={styles.spinner} />
                <span>🔄 손 인식 모델 로딩 중...</span>
              </div>
            )}

            {/* 캡처 카운트다운 */}
            {captureCountdown && (
              <div className={styles.captureOverlay}>
                <span className={styles.captureNumber} key={captureCountdown}>{captureCountdown}</span>
              </div>
            )}

            {showSuccess && <div className={styles.successToast}>🎉 성공!</div>}

            {gameState === 'ended' && (
              <div className={styles.gameOverOverlay}>
                <div className={styles.gameOverText}>⏰ 게임 종료!</div>
                <div className={styles.gameOverScore}>{score}점</div>
                <button
                  className={styles.btnPrimary}
                  style={{ width: 'auto', padding: '0.7rem 2rem', marginTop: 0 }}
                  onClick={() => startGame(gameModeRef.current)}
                >🔄 다시 하기</button>
              </div>
            )}

            {confettiPieces.length > 0 && (
              <div className={styles.confettiContainer}>
                {confettiPieces.map(p => (
                  <div key={p.id} className={styles.confettiPiece}
                    style={{ left: p.left, background: p.color, animationDelay: p.delay, width: p.size, height: p.size }} />
                ))}
              </div>
            )}
          </div>

          {/* 손 배지 */}
          {!isLoading && (
            <div className={styles.handBadges}>
              {handInfos.length === 0
                ? <p className={styles.hint}>카메라 앞에 손을 보여주세요 ✋</p>
                : handInfos.map((info, i) => (
                  <div key={i} className={`${styles.handBadge} ${info.label === '왼손' ? styles.badgeLeft : styles.badgeRight}`}>
                    <span className={styles.dot} />
                    {info.label === '왼손' ? '🫱' : '🫲'} {info.label} · {info.palmOrBack}
                  </div>
                ))
              }
            </div>
          )}

          {/* 디버깅 테이블 */}
          {handInfos.map((info, hi) => (
            <div key={hi} className={styles.debugBlock}>
              <table className={styles.debugTable}>
                <thead>
                  <tr>
                    <th colSpan={5} className={styles.debugTitle}>
                      [{info.label} / {info.handedness} / {info.palmOrBack}]
                      &nbsp;펴진: {info.openCount}/5
                      &nbsp;|&nbsp;
                      확정: {info.gestureInfo.emoji} {info.gestureInfo.name} ({info.gCount}/{info.totalFrames}f)
                    </th>
                  </tr>
                  <tr><th>손가락</th><th>관절1</th><th>비교</th><th>관절2</th><th>결과</th></tr>
                </thead>
                <tbody>
                  {info.fingers.map((f, fi) => (
                    <tr key={fi} className={info.confirmed[fi] ? styles.rowOpen : styles.rowClosed}>
                      <td>{f.name}</td><td>{f.j1}</td><td>{f.cmp}</td><td>{f.j2}</td>
                      <td>{info.confirmed[fi] ? '✅' : '✊'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>

        {/* ── 게임 패널 (35%) ── */}
        <div className={styles.gamePanel}>
          {/* 모드 탭 */}
          <div className={styles.modeTabs}>
            <button className={`${styles.modeTab} ${modeTab === 'basic' ? styles.active : ''}`} onClick={() => setModeTab('basic')}>
              🎯 기본 제스처
            </button>
            <button className={`${styles.modeTab} ${modeTab === 'custom' ? styles.active : ''}`} onClick={() => setModeTab('custom')}>
              ✨ 나만의 제스처
            </button>
          </div>

          {/* ── 나만의 제스처 탭 ── */}
          {modeTab === 'custom' && gameState === 'idle' && (
            <div className={styles.customPanel}>
              <button className={styles.btnSecondary} onClick={handleOpenModal} disabled={customGestures.length >= MAX_CUSTOM || isLoading}>
                📸 제스처 캡처 {customGestures.length >= MAX_CUSTOM ? '(최대 5개)' : ''}
              </button>

              {customGestures.length === 0 ? (
                <p className={styles.customEmpty}>아직 저장된 제스처가 없어요.<br />📸 버튼을 눌러 나만의 제스처를 만들어보세요!</p>
              ) : (
                <div className={styles.customList}>
                  {customGestures.map((cg, idx) => (
                    <div key={idx} className={styles.customItem}>
                      <img src={cg.thumbnail} alt={cg.name} className={styles.customThumb} />
                      <span className={styles.customName}>🤌 {cg.name}</span>
                      <button className={styles.customDeleteBtn} onClick={() => deleteCustomGesture(idx)}>🗑️</button>
                    </div>
                  ))}
                </div>
              )}
              <div className={styles.customCount}>{customGestures.length} / {MAX_CUSTOM}개 저장됨</div>

              <button
                className={styles.btnPrimary}
                disabled={customGestures.length === 0 || isLoading}
                onClick={() => startGame('custom')}
              >
                🎮 내 제스처로 도전!
              </button>
            </div>
          )}

          {/* ── 게임 공통 UI (basic idle / playing / ended) ── */}
          {(modeTab === 'basic' || gameState !== 'idle') && (
            <>
              <div className={styles.missionBox}>
                {mission.thumbnail ? (
                  <img src={mission.thumbnail} alt={mission.name} className={styles.missionThumb} />
                ) : (
                  <div className={styles.missionEmoji}>{mission.emoji}</div>
                )}
                <div className={styles.missionText}>
                  {gameState === 'idle' ? '게임을 시작해보세요!' : `"${mission.name}"을(를) 해보세요!`}
                </div>
                <div className={styles.missionSub}>
                  {gameState === 'playing' ? '3초 유지하면 성공 🎉' : ''}
                </div>
              </div>

              <div className={styles.gaugeWrap}>
                <div className={styles.gaugeLabel}><span>⏳ 유지 게이지</span><span>{gauge}%</span></div>
                <div className={styles.gaugeTrack}>
                  <div className={`${styles.gaugeFill} ${isGlowing ? styles.gaugeFillGlow : ''}`} style={{ width: `${gauge}%` }} />
                </div>
              </div>

              <div className={styles.scoreRow}>
                <span className={styles.scoreLabel}>⭐ 점수</span>
                <span className={styles.scoreValue}>{score}</span>
              </div>

              {gameState === 'playing' && (
                <div className={styles.timerWrap}>
                  <div className={styles.timerLabel}>
                    <span>⏱️ 남은 시간</span>
                    <span style={{ color: isDanger ? '#f44336' : '#888' }}>{timeLeft}초</span>
                  </div>
                  <div className={styles.timerTrack}>
                    <div className={`${styles.timerFill} ${isDanger ? styles.timerDanger : styles.timerNormal}`} style={{ width: `${timerPct}%` }} />
                  </div>
                </div>
              )}

              {gameState === 'idle' && !isLoading && modeTab === 'basic' && (
                <button className={styles.btnPrimary} onClick={() => startGame('basic')}>🎮 게임 시작</button>
              )}
            </>
          )}
        </div>
      </div>

      {/* ── 이름 입력 모달 ── */}
      {showModal && (
        <div className={styles.modalBackdrop} onClick={() => setShowModal(false)}>
          <div className={styles.modal} onClick={e => e.stopPropagation()}>
            <div className={styles.modalTitle}>📸 제스처 캡처</div>
            <div className={styles.modalSub}>이름 입력 후 저장하면 3초 카운트다운이 시작됩니다!</div>
            <input
              className={styles.modalInput}
              placeholder="제스처 이름을 지어주세요!"
              value={pendingName}
              onChange={e => setPendingName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleModalSave()}
              autoFocus
            />
            <div className={styles.modalBtns}>
              <button className={styles.modalBtnCancel} onClick={() => setShowModal(false)}>취소</button>
              <button className={styles.modalBtnPrimary} onClick={handleModalSave} disabled={!pendingName.trim()}>
                저장 &amp; 카운트다운 시작
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
