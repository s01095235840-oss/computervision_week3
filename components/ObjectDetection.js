'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import styles from './ObjectDetection.module.css';

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/float16/1/efficientdet_lite2.tflite';
const WASM_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';

const ALLOWED_CATEGORIES = new Set(['cell phone', 'cup', 'mouse']);
const CATEGORY_COLORS = {
  'cell phone': '#FF1493',
  'cup': '#4ECDC4',
  'mouse': '#FFB347',
};
const EMOJI_MAP = { 'cell phone': '📱', 'cup': '☕', 'mouse': '🖱️' };
const MISSIONS = ['cell phone', 'cup', 'mouse'];
const GAME_TIME = 30;
const ZONE_SIZE = 150; // canvas 좌표 기준 (px)
const ZONE_MARGIN = 60;

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickMission() {
  return MISSIONS[Math.floor(Math.random() * MISSIONS.length)];
}

export default function ObjectDetection() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const detectorRef = useRef(null);
  const rafRef = useRef(null);
  const lastVideoTimeRef = useRef(-1);

  // 게임 상태 (ref로 관리 → 감지 루프에서 최신값 참조)
  const gameActiveRef = useRef(false);
  const timeLeftRef = useRef(GAME_TIME);
  const scoreRef = useRef(0);
  const missionRef = useRef('');
  const zoneRef = useRef({ x: 100, y: 100 }); // canvas 원본 좌표
  const successCooldownRef = useRef(false);

  // ── 사운드 ──
  const audioCtxRef = useRef(null);
  const isMutedRef = useRef(false);
  const [isMuted, setIsMuted] = useState(false);

  const initAudio = () => {
    if (!audioCtxRef.current)
      audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
  };

  const playTone = (freq, dur, startAt = 0) => {
    if (isMutedRef.current || !audioCtxRef.current) return;
    const osc = audioCtxRef.current.createOscillator();
    const gain = audioCtxRef.current.createGain();
    osc.frequency.value = freq;
    const t = audioCtxRef.current.currentTime + startAt;
    gain.gain.setValueAtTime(0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(audioCtxRef.current.destination);
    osc.start(t);
    osc.stop(t + dur);
  };

  const soundSuccess = () => {
    initAudio();
    playTone(523, 0.12, 0);
    playTone(659, 0.12, 0.12);
    playTone(784, 0.18, 0.24);
  };

  const soundGameOver = () => {
    initAudio();
    playTone(784, 0.2, 0);
    playTone(523, 0.3, 0.22);
  };

  // ── 컨페티 ──
  const [confettiPieces, setConfettiPieces] = useState([]);
  const CONFETTI_COLORS = ['#FF1493','#FF69B4','#4ECDC4','#FFD700','#FFB347','#9D8DF1','#87CEEB'];

  const triggerConfetti = () => {
    const pieces = Array.from({ length: 20 }, (_, i) => ({
      id: Date.now() + i,
      left: `${Math.random() * 100}%`,
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      delay: `${Math.random() * 0.4}s`,
      size: `${Math.random() * 8 + 6}px`,
    }));
    setConfettiPieces(pieces);
    setTimeout(() => setConfettiPieces([]), 2200);
  };

  const toggleMute = () => {
    initAudio();
    isMutedRef.current = !isMutedRef.current;
    setIsMuted(isMutedRef.current);
  };

  // React 상태 (화면 업데이트용)
  const [isLoading, setIsLoading] = useState(true);
  const [gameState, setGameState] = useState('idle'); // 'idle' | 'playing' | 'ended'
  const [timeLeft, setTimeLeft] = useState(GAME_TIME);
  const [score, setScore] = useState(0);
  const [mission, setMission] = useState('');
  const [showSuccess, setShowSuccess] = useState(false);

  // 새 목표 위치 생성 (canvas 해상도 기반)
  const newZone = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !canvas.width) return;
    const maxX = canvas.width - ZONE_SIZE - ZONE_MARGIN;
    const maxY = canvas.height - ZONE_SIZE - ZONE_MARGIN;
    zoneRef.current = {
      x: randInt(ZONE_MARGIN, maxX),
      y: randInt(ZONE_MARGIN, maxY),
    };
  }, []);

  // 게임 시작
  const startGame = useCallback(() => {
    const m = pickMission();
    missionRef.current = m;
    setMission(m);

    timeLeftRef.current = GAME_TIME;
    setTimeLeft(GAME_TIME);

    scoreRef.current = 0;
    setScore(0);

    newZone();
    gameActiveRef.current = true;
    setGameState('playing');

    // 1초 인터벌 타이머
    const timer = setInterval(() => {
      timeLeftRef.current -= 1;
      setTimeLeft(prev => {
        const next = prev - 1;
        if (next <= 0) {
          clearInterval(timer);
          gameActiveRef.current = false;
          setGameState('ended');
          soundGameOver(); // 🔊 하강음
        }
        return next;
      });
    }, 1000);
  }, [newZone]);

  // 성공 처리
  const handleSuccess = useCallback(() => {
    if (successCooldownRef.current) return;
    successCooldownRef.current = true;

    scoreRef.current += 1;
    setScore(scoreRef.current);
    setShowSuccess(true);
    soundSuccess();   // 🔊 상승음
    triggerConfetti(); // 🎊 컨페티

    setTimeout(() => {
      setShowSuccess(false);
      if (gameActiveRef.current) {
        const m = pickMission();
        missionRef.current = m;
        setMission(m);
        newZone();
      }
      successCooldownRef.current = false;
    }, 1000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newZone]);

  // MediaPipe 초기화 + 감지 루프
  useEffect(() => {
    let isActive = true;

    async function init() {
      try {
        const { FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision');
        const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
        const detector = await ObjectDetector.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          scoreThreshold: 0.3,
          runningMode: 'VIDEO',
        });
        if (!isActive) { detector.close(); return; }
        detectorRef.current = detector;

        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: 640, height: 480, facingMode: 'user' },
        });
        if (!isActive) { stream.getTracks().forEach(t => t.stop()); return; }

        const video = videoRef.current;
        video.srcObject = stream;
        await video.play();
        setIsLoading(false);

        // ── 감지 루프 ──
        const detect = () => {
          if (!isActive || !detectorRef.current || !videoRef.current) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!canvas || video.readyState < 2 || video.currentTime === lastVideoTimeRef.current) {
            rafRef.current = requestAnimationFrame(detect);
            return;
          }
          lastVideoTimeRef.current = video.currentTime;

          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;

          const results = detectorRef.current.detectForVideo(video, performance.now());
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, canvas.width, canvas.height);

          // ── 목표 영역 그리기 (게임 중일 때) ──
          if (gameActiveRef.current) {
            const z = zoneRef.current;
            const time = Date.now() / 600;
            const pulse = Math.sin(time) * 0.15 + 0.7;

            ctx.strokeStyle = `rgba(100, 180, 255, ${pulse})`;
            ctx.lineWidth = 3;
            ctx.setLineDash([10, 6]);
            ctx.strokeRect(z.x, z.y, ZONE_SIZE, ZONE_SIZE);
            ctx.setLineDash([]);

            // 영역 채우기
            ctx.fillStyle = `rgba(100, 180, 255, ${pulse * 0.15})`;
            ctx.fillRect(z.x, z.y, ZONE_SIZE, ZONE_SIZE);

            // 이모지 라벨
            ctx.font = 'bold 14px sans-serif';
            ctx.fillStyle = `rgba(255,255,255,${pulse})`;
            const emoji = EMOJI_MAP[missionRef.current] ?? '?';
            ctx.fillText(`${emoji} 여기로!`, z.x + 8, z.y + 22);
          }

          // ── 바운딩 박스 + 판정 ──
          const filtered = (results.detections || []).filter(d =>
            d.categories.some(c => ALLOWED_CATEGORIES.has(c.categoryName))
          );

          filtered.forEach(detection => {
            const cat = detection.categories[0];
            const { originX, originY, width, height } = detection.boundingBox;
            const color = CATEGORY_COLORS[cat.categoryName] || '#4ECDC4';
            const label = `${cat.categoryName} ${Math.round(cat.score * 100)}%`;

            // 바운딩 박스
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.5;
            ctx.strokeRect(originX, originY, width, height);

            // 라벨 배경
            ctx.font = 'bold 14px sans-serif';
            const textW = ctx.measureText(label).width;
            ctx.fillStyle = color;
            ctx.fillRect(originX, originY - 24, textW + 12, 24);
            ctx.fillStyle = '#fff';
            ctx.fillText(label, originX + 6, originY - 6);

            // 중심점 (디버깅용 빨간 점)
            const cx = originX + width / 2;
            const cy = originY + height / 2;
            ctx.beginPath();
            ctx.arc(cx, cy, 8, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 50, 50, 0.85)';
            ctx.fill();

            // ── 성공 판정 ──
            if (
              gameActiveRef.current &&
              !successCooldownRef.current &&
              cat.categoryName === missionRef.current
            ) {
              const z = zoneRef.current;
              if (
                cx >= z.x && cx <= z.x + ZONE_SIZE &&
                cy >= z.y && cy <= z.y + ZONE_SIZE
              ) {
                handleSuccess();
              }
            }
          });

          rafRef.current = requestAnimationFrame(detect);
        };

        rafRef.current = requestAnimationFrame(detect);

      } catch (err) {
        console.error('ObjectDetection init error:', err);
      }
    }

    init();

    return () => {
      isActive = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (detectorRef.current) { detectorRef.current.close(); detectorRef.current = null; }
      if (videoRef.current?.srcObject) {
        videoRef.current.srcObject.getTracks().forEach(t => t.stop());
      }
    };
  }, [handleSuccess]);

  const timerPct = (timeLeft / GAME_TIME) * 100;
  const isDanger = timeLeft <= 10;

  return (
    <div className={styles.container}>
      <h2 className={styles.title}>📦 물건 이동 게임</h2>

      <div className={styles.card}>
        {/* 타이머 바 (게임 중) */}
        {gameState === 'playing' && (
          <div className={styles.timerBarWrap}>
            <div
              className={`${styles.timerBar} ${isDanger ? styles.timerBarDanger : styles.timerBarNormal}`}
              style={{ width: `${timerPct}%` }}
            />
          </div>
        )}

        <div className={styles.videoWrapper}>
          {/* HUD */}
          {gameState === 'playing' && (
            <div className={styles.hud}>
              <div className={styles.mission}>
                {EMOJI_MAP[mission]} {mission}을(를)<br />파란 영역으로!
              </div>
              <div className={styles.score}>⭐ {score}</div>
            </div>
          )}

          {/* 뮤트 버튼 */}
          <button className={styles.muteBtn} onClick={toggleMute}>
            {isMuted ? '🔇' : '🔊'}
          </button>

          {/* 웹캠 */}
          <video ref={videoRef} className={styles.webcam} autoPlay muted playsInline />
          {/* 오버레이 캔버스 */}
          <canvas ref={canvasRef} className={styles.overlayCanvas} />

          {/* 컨페티 */}
          {confettiPieces.length > 0 && (
            <div className={styles.confettiContainer}>
              {confettiPieces.map(p => (
                <div
                  key={p.id}
                  className={styles.confettiPiece}
                  style={{
                    left: p.left,
                    background: p.color,
                    animationDelay: p.delay,
                    width: p.size,
                    height: p.size,
                  }}
                />
              ))}
            </div>
          )}

          {/* 로딩 */}
          {isLoading && (
            <div className={styles.loadingOverlay}>
              <div className={styles.spinner} />
              <span>🔄 AI 모델 로딩 중...</span>
            </div>
          )}

          {/* 성공 토스트 */}
          {showSuccess && (
            <div className={styles.successToast}>🎉 성공!</div>
          )}

          {/* 게임 종료 */}
          {gameState === 'ended' && (
            <div className={styles.gameOverOverlay}>
              <div className={styles.gameOverText}>⏰ 게임 종료!</div>
              <div className={styles.finalScore}>{score}점</div>
              <button className={styles.btnPrimary} onClick={startGame}>
                🔄 다시 하기
              </button>
            </div>
          )}
        </div>

        {/* 시작 버튼 (idle) */}
        {gameState === 'idle' && !isLoading && (
          <button className={styles.btnPrimary} onClick={startGame}>
            🎮 게임 시작
          </button>
        )}

        <p className={styles.hint}>
          🎯 인식 가능: <strong>📱 스마트폰</strong> · <strong>☕ 컵</strong> · <strong>🖱️ 마우스</strong>
        </p>
      </div>
    </div>
  );
}
