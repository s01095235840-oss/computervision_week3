'use client';

import React, { useState, useEffect, useRef } from 'react';
import * as tmImage from '@teachablemachine/image';
import * as tf from '@tensorflow/tfjs';
import styles from './RPSGame.module.css';

// Ensure tfjs is ready and use 'webgl' or 'cpu' backend
if (typeof window !== 'undefined') {
    tf.ready().then(() => {
        console.log("TensorFlow.js ready");
    });
}

const URL = "https://teachablemachine.withgoogle.com/models/tFmlcHLib/";
const emojis = {
    "가위": "✌️",
    "바위": "✊",
    "보": "🖐",
    "기본": "❓"
};

export default function RPSGame() {
    const [isLoading, setIsLoading] = useState(true);
    const [prediction, setPrediction] = useState([]);
    const [currentMatchLabel, setCurrentMatchLabel] = useState("분석 중...");
    const [userScore, setUserScore] = useState(0);
    const [compScore, setCompScore] = useState(0);
    const [gameMsg, setGameMsg] = useState("전투 준비!");
    const [gameMsgClass, setGameMsgClass] = useState("");
    const [userEmoji, setUserEmoji] = useState("❓");
    const [compEmoji, setCompEmoji] = useState("❓");
    const [history, setHistory] = useState([]);
    const [isMuted, setIsMuted] = useState(false);
    const [countdown, setCountdown] = useState(null);
    const [isPlaying, setIsPlaying] = useState(false);

    const webcamRef = useRef(null);
    const modelRef = useRef(null);
    const audioCtxRef = useRef(null);
    const canvasContainerRef = useRef(null);
    const requestRef = useRef(null);
    const currentPredictionRef = useRef("");
    const currentProbRef = useRef(0);

    // Callback ref: canvas를 DOM에 즉시 붙이기 위해 사용
    const setCanvasContainer = (node) => {
        canvasContainerRef.current = node;
        if (node && webcamRef.current && node.children.length === 0) {
            node.appendChild(webcamRef.current.canvas);
        }
    };

    // Audio functions
    const initAudio = () => {
        if (!audioCtxRef.current) {
            audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
        }
    };

    const playTone = (freq, duration, type = "sine", volume = 0.2) => {
        if (isMuted || !audioCtxRef.current) return;
        const osc = audioCtxRef.current.createOscillator();
        const gain = audioCtxRef.current.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, audioCtxRef.current.currentTime);
        gain.gain.setValueAtTime(volume, audioCtxRef.current.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, audioCtxRef.current.currentTime + duration);
        osc.connect(gain);
        gain.connect(audioCtxRef.current.destination);
        osc.start();
        osc.stop(audioCtxRef.current.currentTime + duration);
    };

    const sounds = {
        countdown: () => playTone(800, 0.1),
        click: () => playTone(1200, 0.05, "square"),
        button: () => playTone(600, 0.05),
        win: async () => {
            playTone(523.25, 0.15); 
            await new Promise(r => setTimeout(r, 150));
            playTone(659.25, 0.15);
            await new Promise(r => setTimeout(r, 150));
            playTone(783.99, 0.15);
        },
        lose: async () => {
            playTone(783.99, 0.15);
            await new Promise(r => setTimeout(r, 150));
            playTone(659.25, 0.15);
            await new Promise(r => setTimeout(r, 150));
            playTone(523.25, 0.15);
        },
        draw: async () => {
            playTone(440, 0.1);
            await new Promise(r => setTimeout(r, 150));
            playTone(440, 0.1);
        }
    };

    useEffect(() => {
        let isActive = true;
        async function setup() {
            try {
                console.log("Starting Model/Webcam Setup...");
                const modelURL = URL + "model.json";
                const metadataURL = URL + "metadata.json";
                
                // Load model only if not loaded
                if (!modelRef.current) {
                    modelRef.current = await tmImage.load(modelURL, metadataURL);
                }
                
                // Setup webcam only if not loaded
                if (!webcamRef.current) {
                    const webcam = new tmImage.Webcam(400, 400, true);
                    await webcam.setup();
                    await webcam.play();
                    
                    if (!isActive) {
                        webcam.stop();
                        return;
                    }
                    webcamRef.current = webcam;
                }

                setIsLoading(false);
                // canvasContainerRef가 이미 DOM에 있으면 즉시 붙임
                // (callback ref가 먼저 실행됐을 경우 대비)
                if (canvasContainerRef.current && canvasContainerRef.current.children.length === 0) {
                    canvasContainerRef.current.appendChild(webcamRef.current.canvas);
                }

                // Start prediction loop
                const predictLoop = async () => {
                    if (!isActive || !webcamRef.current) return;
                    
                    try {
                        webcamRef.current.update();
                        const prediction = await modelRef.current.predict(webcamRef.current.canvas);
                        setPrediction(prediction);

                        let highestProb = 0;
                        let bestMatch = "";
                        prediction.forEach(p => {
                            if (p.probability > highestProb) {
                                highestProb = p.probability;
                                bestMatch = p.className;
                            }
                        });

                        currentPredictionRef.current = bestMatch;
                        currentProbRef.current = highestProb;

                        if (highestProb > 0.5) setCurrentMatchLabel(bestMatch);
                        else setCurrentMatchLabel("분석 중...");

                        requestRef.current = window.requestAnimationFrame(predictLoop);
                    } catch (e) {
                        console.error("Prediction loop error:", e);
                    }
                };
                
                requestRef.current = window.requestAnimationFrame(predictLoop);

            } catch (err) {
                console.error("Setup failed:", err);
                setGameMsg("카메라 연결 실패. 권한을 확인해주세요.");
            }
        }
        setup();

        return () => {
            isActive = false;
            if (requestRef.current) window.cancelAnimationFrame(requestRef.current);
            if (webcamRef.current) {
              webcamRef.current.stop();
              webcamRef.current = null;
            }
        };
    }, []);

    const startGame = async () => {
        if (isPlaying) return;
        initAudio();
        setIsPlaying(true);
        sounds.button();

        setUserEmoji("❓");
        setCompEmoji("❓");
        setGameMsgClass("");
        setGameMsg("대결 중...");

        const countValues = ["3", "2", "1", "GO!"];
        for (let i = 0; i < countValues.length; i++) {
            setCountdown(countValues[i]);
            if (i < 3) sounds.countdown();
            else sounds.click();
            await new Promise(r => setTimeout(r, 1000));
        }
        setCountdown(null);

        // Game Logic
        const userProb = currentProbRef.current;
        const userPred = currentPredictionRef.current;

        if (userProb < 0.4) {
            setGameMsg("인식 실패! 다시 시도해주세요");
            setGameMsgClass(styles.lose);
            sounds.lose();
            setIsPlaying(false);
            return;
        }

        // 클래스명에서 가위/바위/보 추출 (한글 + 영문 모두 대응)
        const predLower = userPred.trim().toLowerCase();
        console.log("[Game] userPred:", userPred, "| prob:", userProb);
        let userChoice = "";
        if (predLower.includes("가위") || predLower.includes("scissors")) userChoice = "가위";
        else if (predLower.includes("바위") || predLower.includes("rock")) userChoice = "바위";
        else if (predLower.includes("보") || predLower.includes("paper")) userChoice = "보";

        if (!userChoice) {
            setGameMsg(`인식 실패! ("${userPred}") 손 모양을 다시 해주세요`);
            setGameMsgClass(styles.lose);
            sounds.lose();
            setIsPlaying(false);
            return;
        }

        const choices = ["가위", "바위", "보"];
        const compChoice = choices[Math.floor(Math.random() * 3)];

        setUserEmoji(emojis[userChoice] ?? "❓");
        setCompEmoji(emojis[compChoice] ?? "❓");

        // 승부 판정
        // 가위 vs 보 → 가위 승
        // 바위 vs 가위 → 바위 승
        // 보 vs 바위 → 보 승
        const winsAgainst = { "가위": "보", "바위": "가위", "보": "바위" };

        if (userChoice === compChoice) {
            setGameMsg("무승부! 다시 한 번?");
            setGameMsgClass("");
            sounds.draw();
            addHistory("draw");
        } else if (winsAgainst[userChoice] === compChoice) {
            setGameMsg("승리! 축하합니다 🎉");
            setGameMsgClass(styles.win);
            setUserScore(prev => prev + 1);
            sounds.win();
            addHistory("win");
        } else {
            setGameMsg("패배... 다시 도전하세요 😢");
            setGameMsgClass(styles.lose);
            setCompScore(prev => prev + 1);
            sounds.lose();
            addHistory("lose");
        }

        setTimeout(() => {
            setIsPlaying(false);
        }, 2000);
    };

    const addHistory = (result) => {
        const symbol = result === "win" ? "⭕" : result === "lose" ? "❌" : "➖";
        setHistory(prev => [symbol, ...prev].slice(0, 5));
    };

    const resetGame = () => {
        initAudio();
        sounds.button();
        setUserScore(0);
        setCompScore(0);
        setHistory([]);
        setUserEmoji("❓");
        setCompEmoji("❓");
        setGameMsg("전투 준비!");
    };

    return (
        <div className={styles.container}>
            <div className={styles.gameLayout}>
                {/* Left: Webcam Area */}
                <div className={styles.card}>
                    <div className={styles.webcamArea} ref={setCanvasContainer} style={{ display: isLoading ? 'none' : 'block' }}></div>
                    
                    {isLoading ? (
                        <div className={styles.loadingOverlay}>
                            <div className={styles.spinner}></div>
                            <p>모델 불러오는 중...</p>
                        </div>
                    ) : (
                        <div className={styles.predictionArea}>
                            <h3 className={styles.predictionTitle}>{currentMatchLabel}</h3>
                            {prediction.map((p, idx) => (
                                <div key={idx} className={styles.probItem}>
                                    <span className={styles.labelName}>{p.className}</span>
                                    <div className={styles.barContainer}>
                                        <div 
                                            className={`${styles.barFill} ${idx === 0 ? styles.scissors : idx === 1 ? styles.rock : styles.paper} ${p.probability >= 0.8 ? styles.activeGlow : ''}`}
                                            style={{ width: `${Math.round(p.probability * 100)}%` }}
                                        ></div>
                                    </div>
                                    <span className={styles.probValue}>{Math.round(p.probability * 100)}%</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Right: Game Control */}
                <div className={styles.card}>
                    <button className={styles.muteBtn} onClick={() => { initAudio(); setIsMuted(!isMuted); }}>
                        {isMuted ? "🔇" : "🔊"}
                    </button>
                    
                    <div className={styles.scoreboard}>
                        <div className={styles.scoreBlock}>
                            <span className={styles.scoreLabel}>나</span>
                            <span className={styles.scoreValue}>{userScore}</span>
                        </div>
                        <div className={styles.vsText}>VS</div>
                        <div className={styles.scoreBlock}>
                            <span className={styles.scoreLabel}>컴퓨터</span>
                            <span className={styles.scoreValue}>{compScore}</span>
                        </div>
                    </div>

                    <div className={styles.matchArea}>
                        <div className={styles.emojis}>
                            <span>{userEmoji}</span>
                            <span style={{ fontSize: '2rem', opacity: 0.5 }}>⚡</span>
                            <span>{compEmoji}</span>
                        </div>
                        <p className={`${styles.gameMessage} ${gameMsgClass}`}>{gameMsg}</p>
                    </div>

                    <div style={{ width: '100%' }}>
                        <button className={styles.btnPrimary} onClick={startGame} disabled={isPlaying || isLoading}>
                            🎮 게임 시작
                        </button>
                        <button className={styles.btnText} onClick={resetGame}>
                            🔄 점수 초기화
                        </button>

                        <div className={styles.history}>
                            <span style={{ fontSize: '0.8rem', color: '#999' }}>최근 5회 기록</span>
                            <div className={styles.historyList}>
                                {history.map((h, i) => <span key={i}>{h}</span>)}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Countdown Overlay */}
            {countdown && (
                <div className={styles.overlay}>
                    <span className={styles.countdownNumber} key={countdown}>{countdown}</span>
                </div>
            )}
        </div>
    );
}
